import { Injectable, NgZone, OnDestroy, computed, inject, signal } from '@angular/core';
import { BoardActor, BoardNoteView, BoardView } from '@lemon/boards-sdk';
import { resolveBoardAccent, resolveBoardLogoIcon, resolveHeroThumbUrl } from './board-logo.utils';
import {
  BoardDeltaEntry,
  ResumeUpdateBanner,
  UpdateNotificationItem,
  UpdateSyncReason,
  UpdateSyncStatus,
} from './chat-types';
import { EnvironmentService } from './environment.service';
import { MobileBridgeService, NativeNotificationPermissionState } from './mobile-bridge.service';
import { stripMarkdownForPreview } from './quick-markdown.pipe';
import { perfMarkAction, perfMeasure } from './quick-perf-monitor.service';

const SNAPSHOTS_KEY = 'lemon_quick_sync_snapshots_v1';
const DELTAS_STATE_KEY = 'lemon_quick_deltas_state_v1';
const PREFS_KEY = 'lemon_quick_updates_prefs_v1';
const ASKED_NATIVE_PERM_KEY = 'lemon_quick_asked_native_notif_v1';

const MAX_KNOWN_IDS_PER_BOARD = 200;
const MAX_NOTIFICATIONS = 80;
const RESUME_DEBOUNCE_MS = 2_000;

export interface BoardSyncSnapshot {
  notesCount: number;
  updatedAt: string;
  knownNoteIds: string[];
  maxCreatedAt: string | null;
  initializedKnownIds: boolean;
}

interface PersistedSnapshotsPayload {
  initialized: boolean;
  boards: Record<string, BoardSyncSnapshot>;
}

interface PersistedDeltasPayload {
  boardDeltas: Record<string, BoardDeltaEntry>;
  notifications: UpdateNotificationItem[];
  activeNewNoteIdsByBoard: Record<string, string[]>;
  lastCheckedAt: string | null;
}

interface UpdatesPrefsPayload {
  checkOnResume: boolean;
  nativeNotifications: boolean;
}

function summarizeNoteContent(note: BoardNoteView): string {
  const clean = stripMarkdownForPreview(note.content || '');
  if (clean) return clean.length > 140 ? `${clean.slice(0, 139)}…` : clean;
  if (note.todoItems?.length) return `☑️ Чек-лист (${note.todoItems.length})`;
  if (note.media?.length) {
    const first = note.media[0];
    if (first.kind === 'IMAGE') return note.media.length > 1 ? `📷 Фото (${note.media.length})` : '📷 Фото';
    if (first.kind === 'VIDEO') return '🎬 Видео';
    if (first.kind === 'AUDIO') return '🎵 Аудио';
    return first.filename || '📎 Вложение';
  }
  if (note.linkTitle || note.linkUrl) return `🔗 ${note.linkTitle || note.linkUrl}`;
  return 'Новая запись';
}

function maxIsoTimestamp(items: ReadonlyArray<{ createdAt?: string | null }>, fallback: string | null): string | null {
  let bestMs = fallback ? Date.parse(fallback) : Number.NaN;
  let bestIso = fallback;
  for (const item of items) {
    if (!item.createdAt) continue;
    const ms = Date.parse(item.createdAt);
    if (!Number.isFinite(ms)) continue;
    if (!Number.isFinite(bestMs) || ms > bestMs) {
      bestMs = ms;
      bestIso = item.createdAt;
    }
  }
  return bestIso;
}

function mergeKnownIds(existing: readonly string[], incoming: readonly BoardNoteView[]): string[] {
  const ordered = [...incoming]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((n) => n.id);
  const seen = new Set<string>(ordered);
  for (const id of existing) {
    if (!seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
    if (ordered.length >= MAX_KNOWN_IDS_PER_BOARD) break;
  }
  return ordered.slice(0, MAX_KNOWN_IDS_PER_BOARD);
}

@Injectable({ providedIn: 'root' })
export class UpdatesDeltaService implements OnDestroy {
  private readonly ngZone = inject(NgZone);
  private readonly env = inject(EnvironmentService);
  private readonly mobile = inject(MobileBridgeService);

  private snapshots: PersistedSnapshotsPayload = this.loadSnapshots();
  private readonly selfAuthoredNoteIds = new Set<string>();
  private readonly unsubs: Array<() => void> = [];
  private snapshotSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private deltasSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingDeltasLastCheckedAt: string | null = null;

  private active = typeof document !== 'undefined' ? !document.hidden : true;
  private minimizedAt: number | null = null;
  private lastResumeTriggeredAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  private onSyncRequested: ((reason: UpdateSyncReason, awayMs: number | null) => void) | null = null;
  private onOpenBoardRequested: ((slug: string) => void) | null = null;

  readonly isAppActive = signal(this.active);
  readonly boardDeltas = signal<Record<string, BoardDeltaEntry>>({});
  readonly notifications = signal<UpdateNotificationItem[]>([]);
  readonly activeNewNoteIdsByBoard = signal<Record<string, string[]>>({});
  readonly resumeBanner = signal<ResumeUpdateBanner | null>(null);
  readonly modalOpen = signal(false);
  readonly deltasOnlyFilter = signal(false);
  readonly highlightedNoteId = signal<string | null>(null);

  readonly checkOnResume = signal(true);
  readonly nativeNotifications = signal(true);
  readonly nativePermission = signal<NativeNotificationPermissionState>('prompt');

  readonly syncStatus = signal<UpdateSyncStatus>({
    checking: false,
    lastCheckedAt: null,
    lastReason: null,
    lastNewCount: 0,
    lastBoardsChecked: 0,
    lastError: null,
    awayDurationMs: null,
  });

  readonly totalDeltaCount = computed(() =>
    Object.values(this.boardDeltas()).reduce((sum, entry) => sum + entry.newNotesCount, 0),
  );

  readonly boardsWithDeltaCount = computed(() => Object.keys(this.boardDeltas()).length);

  readonly deltaBoardList = computed<BoardDeltaEntry[]>(() =>
    Object.values(this.boardDeltas()).sort(
      (a, b) => Date.parse(b.latestNoteAt) - Date.parse(a.latestNoteAt),
    ),
  );

  readonly unreadNotificationsCount = computed(
    () => this.notifications().filter((item) => !item.read).length,
  );

  readonly badgeCount = computed(() =>
    Math.max(this.totalDeltaCount(), this.unreadNotificationsCount()),
  );

  constructor() {
    this.restorePrefs();
    this.restoreDeltas();
    void this.refreshNativePermission();
    this.attachListeners();
  }

  registerHandlers(handlers: {
    onSyncRequested: (reason: UpdateSyncReason, awayMs: number | null) => void;
    onOpenBoardRequested: (slug: string) => void;
  }): void {
    this.onSyncRequested = handlers.onSyncRequested;
    this.onOpenBoardRequested = handlers.onOpenBoardRequested;
  }

  openModal(): void {
    this.modalOpen.set(true);
    this.resumeBanner.set(null);
    perfMarkAction('modal.open', 'notifications');
    void this.mobile.tapHaptic('light');
    void this.refreshNativePermission();
  }

  closeModal(): void {
    this.modalOpen.set(false);
  }

  toggleDeltasOnlyFilter(): void {
    this.deltasOnlyFilter.update((v) => !v);
    void this.mobile.tapHaptic('light');
  }

  dismissResumeBanner(): void {
    this.resumeBanner.set(null);
  }

  setCheckOnResume(enabled: boolean): void {
    this.checkOnResume.set(enabled);
    this.savePrefs();
  }

  async setNativeNotifications(enabled: boolean): Promise<void> {
    this.nativeNotifications.set(enabled);
    this.savePrefs();
    if (enabled) {
      const perm = await this.mobile.requestNotificationPermission();
      this.nativePermission.set(perm);
    }
  }

  async refreshNativePermission(): Promise<NativeNotificationPermissionState> {
    const state = await this.mobile.checkNotificationPermission();
    this.nativePermission.set(state);
    return state;
  }

  async requestNativePermission(): Promise<NativeNotificationPermissionState> {
    const state = await this.mobile.requestNotificationPermission();
    this.nativePermission.set(state);
    return state;
  }

  async ensureInitialNativePermissionPrompt(): Promise<void> {
    if (!this.mobile.isNative || !this.nativeNotifications()) return;
    try {
      if (localStorage.getItem(ASKED_NATIVE_PERM_KEY) === '1') return;
    } catch {
      return;
    }
    const current = await this.refreshNativePermission();
    if (current === 'prompt') {
      try {
        localStorage.setItem(ASKED_NATIVE_PERM_KEY, '1');
      } catch {
        // ignore
      }
      await this.requestNativePermission();
    }
  }

  getBoardDelta(slug: string): BoardDeltaEntry | null {
    return this.boardDeltas()[slug] ?? null;
  }

  getActiveBoardNewNoteIdSet(slug: string | null): ReadonlySet<string> {
    if (!slug) return new Set();
    return new Set(this.activeNewNoteIdsByBoard()[slug] ?? []);
  }

  markChecking(reason: UpdateSyncReason, awayDurationMs: number | null = null): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.syncStatus.update((prev) => ({
      ...prev,
      checking: true,
      lastReason: reason,
      lastError: null,
      awayDurationMs: awayDurationMs ?? prev.awayDurationMs,
    }));
  }

  recordSyncError(reason: UpdateSyncReason, errorMessage: string): void {
    this.syncStatus.update((prev) => ({
      ...prev,
      checking: false,
      lastReason: reason,
      lastError: errorMessage,
    }));
    if (reason === 'resume' && this.active && !this.retryTimer) {
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (this.active) {
          this.onSyncRequested?.('resume', this.syncStatus().awayDurationMs);
        }
      }, 2_600);
    }
  }

  /**
   * Registers a locally created note so our own sent messages never trigger unread deltas.
   */
  recordBoardNotesSeen(
    slug: string,
    notes: readonly BoardNoteView[],
    board?: BoardView | null,
  ): void {
    if (!slug || !notes.length) return;
    const prev = this.snapshots.boards[slug];
    this.snapshots.boards[slug] = {
      notesCount: Math.max(board?.notesCount ?? 0, prev?.notesCount ?? 0, notes.length),
      updatedAt: board?.updatedAt || maxIsoTimestamp(notes, prev?.updatedAt ?? null) || new Date().toISOString(),
      knownNoteIds: mergeKnownIds(prev?.knownNoteIds ?? [], notes),
      maxCreatedAt: maxIsoTimestamp(notes, prev?.maxCreatedAt ?? null),
      initializedKnownIds: true,
    };
    this.snapshots.initialized = true;
    this.saveSnapshots();
  }

  recordLocalNoteCreated(boardSlug: string, note: BoardNoteView, nextNotesCount?: number): void {
    this.selfAuthoredNoteIds.add(note.id);
    const prev = this.snapshots.boards[boardSlug];
    const known = mergeKnownIds(prev?.knownNoteIds ?? [], [note]);
    this.snapshots.boards[boardSlug] = {
      notesCount: nextNotesCount ?? (prev ? prev.notesCount + 1 : 1),
      updatedAt: note.createdAt || new Date().toISOString(),
      knownNoteIds: known,
      maxCreatedAt: maxIsoTimestamp([note], prev?.maxCreatedAt ?? null),
      initializedKnownIds: true,
    };
    this.snapshots.initialized = true;
    this.saveSnapshots();
  }

  recordLocalNoteDeleted(boardSlug: string, noteId: string, nextNotesCount: number): void {
    const prev = this.snapshots.boards[boardSlug];
    if (prev) {
      this.snapshots.boards[boardSlug] = {
        ...prev,
        notesCount: Math.max(0, nextNotesCount),
        knownNoteIds: prev.knownNoteIds.filter((id) => id !== noteId),
      };
      this.saveSnapshots();
    }
    this.removeNoteFromDeltas(boardSlug, noteId);
  }

  /**
   * Determines which boards need recent notes fetched in order to compute exact note deltas.
   */
  findBoardsToInspect(boards: readonly BoardView[], activeSlug: string | null): BoardView[] {
    if (!this.snapshots.initialized) {
      return boards.filter((b) => b.slug === activeSlug);
    }

    const candidates: BoardView[] = [];
    for (const board of boards) {
      if (board.slug === activeSlug) {
        candidates.push(board);
        continue;
      }
      const prev = this.snapshots.boards[board.slug];
      if (!prev) {
        if (board.notesCount > 0) candidates.push(board);
        continue;
      }
      const prevUpdatedMs = Date.parse(prev.updatedAt);
      const nextUpdatedMs = Date.parse(board.updatedAt);
      const countGrew = board.notesCount > prev.notesCount;
      const updatedNewer =
        Number.isFinite(nextUpdatedMs) &&
        (!Number.isFinite(prevUpdatedMs) || nextUpdatedMs > prevUpdatedMs);
      if (countGrew || updatedNewer) {
        candidates.push(board);
      }
    }

    // Prioritize active board + highest delta / most recently updated boards (cap at 10 per sync)
    return candidates
      .sort((a, b) => {
        if (a.slug === activeSlug) return -1;
        if (b.slug === activeSlug) return 1;
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      })
      .slice(0, 10);
  }

  /**
   * Compares fresh boards and fetched notes against persisted snapshots, computing deltas and notifications.
   */
  applyRemoteSnapshot(params: {
    reason: UpdateSyncReason;
    boards: readonly BoardView[];
    activeSlug: string | null;
    notesBySlug: ReadonlyMap<string, readonly BoardNoteView[]>;
    actors: readonly BoardActor[];
    awayDurationMs?: number | null;
  }): { newCount: number; boardsAffected: number } {
    const { reason, boards, activeSlug, notesBySlug, actors, awayDurationMs } = params;
    const nowIso = new Date().toISOString();
    const isInitialBaseline = !this.snapshots.initialized;
    const actorLookup = new Map(actors.map((a) => [a.id, a]));
    const heroesBase = this.env.current().heroesAssetsBase;

    const nextBoardSnapshots: Record<string, BoardSyncSnapshot> = { ...this.snapshots.boards };
    const nextDeltas: Record<string, BoardDeltaEntry> = { ...this.boardDeltas() };
    const nextActiveNewByBoard: Record<string, string[]> = { ...this.activeNewNoteIdsByBoard() };
    const freshNotifications: UpdateNotificationItem[] = [];
    const existingNotifNoteIds = new Set(this.notifications().map((n) => n.noteId));

    let totalNewCount = 0;
    const affectedSlugs = new Set<string>();

    for (const board of boards) {
      const prev = this.snapshots.boards[board.slug];
      const fetched = notesBySlug.get(board.slug);

      if (isInitialBaseline) {
        nextBoardSnapshots[board.slug] = {
          notesCount: board.notesCount,
          updatedAt: board.updatedAt,
          knownNoteIds: fetched ? mergeKnownIds([], fetched) : [],
          maxCreatedAt: fetched ? maxIsoTimestamp(fetched, board.updatedAt) : board.updatedAt,
          initializedKnownIds: Boolean(fetched),
        };
        continue;
      }

      if (!fetched) {
        if (!prev) {
          nextBoardSnapshots[board.slug] = {
            notesCount: board.notesCount,
            updatedAt: board.updatedAt,
            knownNoteIds: [],
            maxCreatedAt: board.updatedAt,
            initializedKnownIds: false,
          };
        }
        continue;
      }

      const newNotes = this.extractNewNotesForBoard(board, prev, fetched);
      if (newNotes.length > 0) {
        totalNewCount += newNotes.length;
        affectedSlugs.add(board.slug);

        const sortedNew = [...newNotes].sort(
          (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
        );
        const latest = sortedNew[0];
        const boardIcon = resolveBoardLogoIcon(board);
        const boardAccent = resolveBoardAccent(board);

        const existingDelta = nextDeltas[board.slug];
        const mergedIds = Array.from(
          new Set([...(existingDelta?.newNoteIds ?? []), ...sortedNew.map((n) => n.id)]),
        );
        nextDeltas[board.slug] = {
          boardSlug: board.slug,
          boardTitle: board.title,
          boardIcon,
          boardAccent,
          prevNotesCount: existingDelta?.prevNotesCount ?? prev?.notesCount ?? 0,
          currentNotesCount: board.notesCount,
          newNotesCount: mergedIds.length,
          newNoteIds: mergedIds,
          latestNoteAt: latest.createdAt,
          latestPreview: summarizeNoteContent(latest),
          latestActorName: latest.actorName,
        };

        nextActiveNewByBoard[board.slug] = Array.from(
          new Set([...(nextActiveNewByBoard[board.slug] ?? []), ...sortedNew.map((n) => n.id)]),
        );

        for (const note of sortedNew) {
          if (existingNotifNoteIds.has(note.id)) continue;
          existingNotifNoteIds.add(note.id);
          const matchedActor = note.actorId ? actorLookup.get(note.actorId) : undefined;
          freshNotifications.push({
            id: `notif-${note.id}`,
            noteId: note.id,
            boardSlug: board.slug,
            boardTitle: board.title,
            boardIcon,
            boardAccent,
            actorId: note.actorId,
            actorName: note.actorName,
            actorAvatar: note.actorAvatar || matchedActor?.avatarIcon || null,
            actorImageUrl: resolveHeroThumbUrl(matchedActor?.avatarImageUrl, heroesBase),
            actorAccent: note.actorAccent || matchedActor?.accentColor || boardAccent,
            preview: summarizeNoteContent(note),
            style: note.style,
            tags: note.tags ?? [],
            mediaCount: note.media?.length ?? 0,
            todoCount: note.todoItems?.length ?? 0,
            createdAt: note.createdAt,
            detectedAt: nowIso,
            reason,
            read: false,
          });
        }
      }

      nextBoardSnapshots[board.slug] = {
        notesCount: board.notesCount,
        updatedAt: board.updatedAt,
        knownNoteIds: mergeKnownIds(prev?.knownNoteIds ?? [], fetched),
        maxCreatedAt: maxIsoTimestamp(fetched, prev?.maxCreatedAt ?? board.updatedAt),
        initializedKnownIds: true,
      };
    }

    // Prune snapshots for archived/deleted boards
    const activeBoardSet = new Set(boards.map((b) => b.slug));
    for (const slug of Object.keys(nextBoardSnapshots)) {
      if (!activeBoardSet.has(slug)) {
        delete nextBoardSnapshots[slug];
      }
    }

    this.snapshots = {
      initialized: true,
      boards: nextBoardSnapshots,
    };
    this.saveSnapshots();

    if (freshNotifications.length > 0) {
      freshNotifications.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      this.notifications.update((prev) =>
        [...freshNotifications, ...prev].slice(0, MAX_NOTIFICATIONS),
      );
    }

    if (totalNewCount > 0) {
      this.boardDeltas.set(nextDeltas);
      this.activeNewNoteIdsByBoard.set(nextActiveNewByBoard);
      this.saveDeltas(nowIso);

      const primary = freshNotifications[0];
      const showBanner =
        reason === 'resume' ||
        reason === 'reconnect' ||
        reason === 'init' ||
        reason === 'manual' ||
        (reason === 'poll' && primary?.boardSlug !== activeSlug);

      if (showBanner && primary) {
        this.resumeBanner.set({
          id: `banner-${Date.now()}`,
          newCount: totalNewCount,
          boardsCount: affectedSlugs.size,
          primaryBoardSlug: affectedSlugs.size === 1 ? primary.boardSlug : null,
          primaryBoardTitle: affectedSlugs.size === 1 ? primary.boardTitle : null,
          preview: `${primary.actorName}: ${primary.preview}`,
          checkedAt: nowIso,
        });
      }

      if (reason === 'resume' || reason === 'reconnect' || reason === 'init') {
        void this.mobile.notifyHaptic('success');
        if (this.nativeNotifications()) {
          void this.dispatchNativeNotification(freshNotifications, affectedSlugs.size);
        }
      }
    } else {
      this.saveDeltas(nowIso);
    }

    this.syncStatus.set({
      checking: false,
      lastCheckedAt: nowIso,
      lastReason: reason,
      lastNewCount: totalNewCount,
      lastBoardsChecked: notesBySlug.size || boards.length,
      lastError: null,
      awayDurationMs: awayDurationMs ?? this.syncStatus().awayDurationMs,
    });

    return { newCount: totalNewCount, boardsAffected: affectedSlugs.size };
  }

  markBoardSeen(slug: string): void {
    const hasDelta = Boolean(this.boardDeltas()[slug]);
    const hasNewIds = Boolean(this.activeNewNoteIdsByBoard()[slug]?.length);
    let touchedNotif = false;

    this.notifications.update((list) =>
      list.map((item) => {
        if (item.boardSlug === slug && !item.read) {
          touchedNotif = true;
          return { ...item, read: true };
        }
        return item;
      }),
    );

    if (hasDelta) {
      this.boardDeltas.update((prev) => {
        const next = { ...prev };
        delete next[slug];
        return next;
      });
    }

    if (hasNewIds) {
      this.activeNewNoteIdsByBoard.update((prev) => {
        const next = { ...prev };
        delete next[slug];
        return next;
      });
    }

    if (this.resumeBanner()?.primaryBoardSlug === slug || this.totalDeltaCount() === 0) {
      this.resumeBanner.set(null);
    }

    if (hasDelta || hasNewIds || touchedNotif) {
      this.saveDeltas(this.syncStatus().lastCheckedAt);
      if (this.badgeCount() === 0) {
        void this.mobile.clearNativeNotifications();
      }
    }
  }

  markNotificationRead(notificationId: string): void {
    const target = this.notifications().find((n) => n.id === notificationId);
    if (!target) return;

    this.notifications.update((list) =>
      list.map((item) => (item.id === notificationId ? { ...item, read: true } : item)),
    );

    const remainingUnreadForBoard = this.notifications().filter(
      (n) => n.boardSlug === target.boardSlug && !n.read,
    );
    if (remainingUnreadForBoard.length === 0) {
      this.boardDeltas.update((prev) => {
        const next = { ...prev };
        delete next[target.boardSlug];
        return next;
      });
    }

    if (this.badgeCount() === 0) {
      this.resumeBanner.set(null);
      void this.mobile.clearNativeNotifications();
    }
    this.saveDeltas(this.syncStatus().lastCheckedAt);
  }

  markAllRead(): void {
    this.boardDeltas.set({});
    this.activeNewNoteIdsByBoard.set({});
    this.resumeBanner.set(null);
    this.deltasOnlyFilter.set(false);
    this.notifications.update((list) => list.map((item) => ({ ...item, read: true })));
    this.saveDeltas(this.syncStatus().lastCheckedAt);
    void this.mobile.clearNativeNotifications();
    void this.mobile.tapHaptic('light');
  }

  clearNotificationsHistory(): void {
    this.boardDeltas.set({});
    this.activeNewNoteIdsByBoard.set({});
    this.resumeBanner.set(null);
    this.deltasOnlyFilter.set(false);
    this.notifications.set([]);
    this.saveDeltas(this.syncStatus().lastCheckedAt);
    void this.mobile.clearNativeNotifications();
  }

  focusNote(noteId: string): void {
    this.highlightedNoteId.set(noteId);
    setTimeout(() => {
      if (this.highlightedNoteId() === noteId) {
        this.highlightedNoteId.set(null);
      }
    }, 3_500);
  }

  triggerManualCheck(): void {
    this.onSyncRequested?.('manual', null);
  }

  private extractNewNotesForBoard(
    board: BoardView,
    prev: BoardSyncSnapshot | undefined,
    fetched: readonly BoardNoteView[],
  ): BoardNoteView[] {
    if (!fetched.length) return [];

    // Brand new board created while away
    if (!prev) {
      return fetched.filter((n) => !this.selfAuthoredNoteIds.has(n.id));
    }

    if (prev.initializedKnownIds) {
      const knownSet = new Set(prev.knownNoteIds);
      const maxCreatedMs = prev.maxCreatedAt ? Date.parse(prev.maxCreatedAt) : Number.NaN;
      const mayHaveEvictedOld = prev.knownNoteIds.length >= MAX_KNOWN_IDS_PER_BOARD - 10;

      return fetched.filter((note) => {
        if (this.selfAuthoredNoteIds.has(note.id)) return false;
        if (knownSet.has(note.id)) return false;
        if (mayHaveEvictedOld && Number.isFinite(maxCreatedMs)) {
          const noteCreatedMs = Date.parse(note.createdAt);
          if (Number.isFinite(noteCreatedMs) && noteCreatedMs <= maxCreatedMs) {
            return false;
          }
        }
        return true;
      });
    }

    // Previously unvisited board: compare createdAt against previous board.updatedAt,
    // falling back to count difference if notesCount increased.
    const prevUpdatedMs = Date.parse(prev.updatedAt);
    const byTime = Number.isFinite(prevUpdatedMs)
      ? fetched.filter((note) => {
          if (this.selfAuthoredNoteIds.has(note.id)) return false;
          const createdMs = Date.parse(note.createdAt);
          return Number.isFinite(createdMs) && createdMs > prevUpdatedMs - 1_500;
        })
      : [];

    if (byTime.length > 0) return byTime;

    const countDiff = Math.max(0, board.notesCount - prev.notesCount);
    if (countDiff > 0) {
      return [...fetched]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .filter((n) => !this.selfAuthoredNoteIds.has(n.id))
        .slice(0, countDiff);
    }

    return [];
  }

  private removeNoteFromDeltas(boardSlug: string, noteId: string): void {
    this.notifications.update((list) => list.filter((n) => n.noteId !== noteId));
    this.activeNewNoteIdsByBoard.update((prev) => {
      const ids = prev[boardSlug];
      if (!ids) return prev;
      const filtered = ids.filter((id) => id !== noteId);
      const next = { ...prev };
      if (filtered.length) next[boardSlug] = filtered;
      else delete next[boardSlug];
      return next;
    });
    this.boardDeltas.update((prev) => {
      const entry = prev[boardSlug];
      if (!entry) return prev;
      const nextIds = entry.newNoteIds.filter((id) => id !== noteId);
      const next = { ...prev };
      if (nextIds.length) {
        next[boardSlug] = { ...entry, newNoteIds: nextIds, newNotesCount: nextIds.length };
      } else {
        delete next[boardSlug];
      }
      return next;
    });
    this.saveDeltas(this.syncStatus().lastCheckedAt);
  }

  private async dispatchNativeNotification(
    items: readonly UpdateNotificationItem[],
    boardsCount: number,
  ): Promise<void> {
    if (!items.length) return;
    const latest = items[0];
    const count = items.length;
    const title =
      count === 1
        ? `${latest.boardIcon} ${latest.boardTitle}`
        : `🍋 Lemon Quick: +${count} новых (${boardsCount} досок)`;
    const body =
      count === 1
        ? `${latest.actorName}: ${latest.preview}`
        : `${latest.boardTitle} · ${latest.actorName}: ${latest.preview}`;
    const lines = items
      .slice(0, 6)
      .map((item) => `[${item.boardTitle}] ${item.actorName}: ${item.preview}`);

    await this.mobile.postNativeUpdateNotification({
      title,
      body,
      count,
      boardSlug: boardsCount === 1 ? latest.boardSlug : undefined,
      lines,
    });
  }

  private attachListeners(): void {
    this.unsubs.push(
      this.mobile.subscribeAppLifecycle((nextActive) => {
        if (!nextActive) {
          if (this.active) {
            this.active = false;
            this.isAppActive.set(false);
            this.minimizedAt = Date.now();
          }
          return;
        }

        const wasMinimized = !this.active || this.minimizedAt !== null;
        this.active = true;
        this.isAppActive.set(true);

        if (!this.checkOnResume() || !this.syncStatus().lastCheckedAt) return;
        const now = Date.now();
        if (now - this.lastResumeTriggeredAt < RESUME_DEBOUNCE_MS) return;

        const awayMs = this.minimizedAt ? now - this.minimizedAt : null;
        const lastCheckMs = this.syncStatus().lastCheckedAt
          ? Date.parse(this.syncStatus().lastCheckedAt!)
          : 0;

        if (wasMinimized || now - lastCheckMs > 5_000) {
          this.minimizedAt = null;
          this.lastResumeTriggeredAt = now;
          this.onSyncRequested?.('resume', awayMs);
        }
      }),
    );

    this.unsubs.push(
      this.mobile.subscribeNetworkReconnect(() => {
        if (this.active && this.checkOnResume()) {
          this.onSyncRequested?.('reconnect', null);
        }
      }),
    );

    this.unsubs.push(
      this.mobile.subscribeNotificationOpen((slug) => {
        this.onOpenBoardRequested?.(slug);
      }),
    );
  }

  private loadSnapshots(): PersistedSnapshotsPayload {
    try {
      const raw = localStorage.getItem(SNAPSHOTS_KEY);
      if (!raw) return { initialized: false, boards: {} };
      const parsed = JSON.parse(raw) as PersistedSnapshotsPayload;
      if (!parsed || typeof parsed !== 'object' || !parsed.boards) {
        return { initialized: false, boards: {} };
      }
      return {
        initialized: Boolean(parsed.initialized),
        boards: parsed.boards,
      };
    } catch {
      return { initialized: false, boards: {} };
    }
  }

  private saveSnapshots(): void {
    if (this.snapshotSaveTimer) clearTimeout(this.snapshotSaveTimer);
    this.ngZone.runOutsideAngular(() => {
      this.snapshotSaveTimer = setTimeout(() => {
        this.snapshotSaveTimer = null;
        this.flushSnapshotsNow();
      }, 600);
    });
  }

  private flushSnapshotsNow(): void {
    perfMeasure('storage.saveSnapshots', () => {
      try {
        localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(this.snapshots));
      } catch {
        // ignore quota errors
      }
    });
  }

  private restoreDeltas(): void {
    try {
      const raw = localStorage.getItem(DELTAS_STATE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedDeltasPayload>;
      if (parsed.boardDeltas && typeof parsed.boardDeltas === 'object') {
        const cleanedDeltas: Record<string, BoardDeltaEntry> = {};
        for (const [slug, entry] of Object.entries(parsed.boardDeltas)) {
          if (!entry) continue;
          cleanedDeltas[slug] = {
            ...entry,
            latestPreview: stripMarkdownForPreview(entry.latestPreview),
          };
        }
        this.boardDeltas.set(cleanedDeltas);
      }
      if (Array.isArray(parsed.notifications)) {
        this.notifications.set(
          parsed.notifications.slice(0, MAX_NOTIFICATIONS).map((n) => ({
            ...n,
            preview: stripMarkdownForPreview(n.preview),
          })),
        );
      }
      if (parsed.activeNewNoteIdsByBoard && typeof parsed.activeNewNoteIdsByBoard === 'object') {
        this.activeNewNoteIdsByBoard.set(parsed.activeNewNoteIdsByBoard);
      }
      if (typeof parsed.lastCheckedAt === 'string') {
        this.syncStatus.update((prev) => ({ ...prev, lastCheckedAt: parsed.lastCheckedAt ?? null }));
      }
    } catch {
      // ignore storage errors
    }
  }

  private saveDeltas(lastCheckedAt: string | null): void {
    this.pendingDeltasLastCheckedAt = lastCheckedAt;
    if (this.deltasSaveTimer) clearTimeout(this.deltasSaveTimer);
    this.ngZone.runOutsideAngular(() => {
      this.deltasSaveTimer = setTimeout(() => {
        this.deltasSaveTimer = null;
        this.flushDeltasNow();
      }, 600);
    });
  }

  private flushDeltasNow(): void {
    perfMeasure('storage.saveDeltas', () => {
      const payload: PersistedDeltasPayload = {
        boardDeltas: this.boardDeltas(),
        notifications: this.notifications().slice(0, MAX_NOTIFICATIONS),
        activeNewNoteIdsByBoard: this.activeNewNoteIdsByBoard(),
        lastCheckedAt: this.pendingDeltasLastCheckedAt,
      };
      try {
        localStorage.setItem(DELTAS_STATE_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    });
  }

  private restorePrefs(): void {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<UpdatesPrefsPayload>;
      if (typeof parsed.checkOnResume === 'boolean') {
        this.checkOnResume.set(parsed.checkOnResume);
      }
      if (typeof parsed.nativeNotifications === 'boolean') {
        this.nativeNotifications.set(parsed.nativeNotifications);
      }
    } catch {
      // ignore
    }
  }

  private savePrefs(): void {
    const payload: UpdatesPrefsPayload = {
      checkOnResume: this.checkOnResume(),
      nativeNotifications: this.nativeNotifications(),
    };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
    } catch {
      // ignore
    }
  }

  ngOnDestroy(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.snapshotSaveTimer) {
      clearTimeout(this.snapshotSaveTimer);
      this.flushSnapshotsNow();
    }
    if (this.deltasSaveTimer) {
      clearTimeout(this.deltasSaveTimer);
      this.flushDeltasNow();
    }
    for (const unsub of this.unsubs) unsub();
  }
}
