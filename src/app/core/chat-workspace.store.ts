import { Injectable, NgZone, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  BoardActor,
  BoardFolderView,
  BoardNoteMedia,
  BoardNoteView,
  BoardView,
  CreateBoardFolderInput,
  CreateBoardInput,
  CreateTodoItemInput,
  NoteGeoLocation,
  SimpleBoardTab,
  UpdateBoardFolderInput,
  UpdateBoardInput,
  normalizeNoteGeo,
  normalizeSimpleBoards,
} from '@lemon/boards-sdk';
import { ChatAttachment, ChatComposerActor, ChatMessage, ChatSendEvent } from '@lemon/universe-ui';
import { BoardsChatApiService } from './boards-chat-api.service';
import { isQuestsCapableBoard, resolveBoardAssetUrl, resolveHeroThumbUrl } from './board-logo.utils';
import {
  BoardFolderFilter,
  LightboxImage,
  PendingGeoLocation,
  QuickMediaItem,
  QuickNoteEditPayload,
  QuickNoteSimpleBoardRef,
  QuickNoteView,
  UpdateSyncReason,
} from './chat-types';
import { buildGeoFallbackContent, formatGeoShortLabel } from './geo-location.utils';
import { EnvironmentService } from './environment.service';
import { IdentityService } from './identity.service';
import { MobileBridgeService, NativeSharePayload } from './mobile-bridge.service';
import {
  QuickLinksService,
  extractFirstUrl,
  extractLinkFromShare,
  formatUrlLabel,
} from './quick-links.service';
import {
  isQuickPerfEnabled,
  perfCount,
  perfMarkAction,
  perfMeasure,
  perfRecordDuration,
} from './quick-perf-monitor.service';
import { UpdatesDeltaService } from './updates-delta.service';

const LAST_BOARD_KEY = 'lemon_timelines_chat_last_board';
const LAST_ACTOR_KEY = 'lemon_timelines_chat_last_actor';
const LAST_FOLDER_KEY = 'lemon_timelines_chat_last_folder';
const INITIAL_NOTES_PAGE_SIZE = 60;
const OLDER_NOTES_PAGE_SIZE = 50;
const NOTES_STALE_MS = 8_000;

interface CachedBoardNotes {
  notes: BoardNoteView[];
  total: number;
  hasMore: boolean;
  fetchedAt: number;
}

function computeNotesSignature(notes: readonly BoardNoteView[]): string {
  if (!notes.length) return '0';
  const parts: string[] = [String(notes.length)];
  for (const n of notes) {
    const todoDone = n.todoItems ? n.todoItems.filter((t) => t.completed).length : 0;
    parts.push(
      `${n.id}:${n.updatedAt || n.createdAt}:${n.isPinned ? 1 : 0}:${n.likesCount ?? 0}:${n.commentsCount ?? 0}:${todoDone}`,
    );
  }
  return parts.join('|');
}

function computeBoardsSignature(boards: readonly BoardView[]): string {
  if (!boards.length) return '0';
  const parts: string[] = [String(boards.length)];
  for (const b of boards) {
    parts.push(
      `${b.slug}:${b.notesCount}:${b.pinnedCount}:${b.updatedAt}:${b.isFavorite ? 1 : 0}:${getBoardFolderIds(b).join(',')}`,
    );
  }
  return parts.join('|');
}

function mergeNotePages(
  freshRecent: readonly BoardNoteView[],
  existing: readonly BoardNoteView[],
): BoardNoteView[] {
  const seen = new Set<string>();
  const merged: BoardNoteView[] = [];
  for (const n of freshRecent) {
    if (!seen.has(n.id)) {
      seen.add(n.id);
      merged.push(n);
    }
  }
  for (const n of existing) {
    if (!seen.has(n.id)) {
      seen.add(n.id);
      merged.push(n);
    }
  }
  return merged;
}

function resolveMediaUrl(
  rawUrl: string | null | undefined,
  boardsApiBase: string,
  mediaApiBase: string,
): string | null {
  return resolveBoardAssetUrl(rawUrl, boardsApiBase, mediaApiBase);
}

export function boardNoteToChatMessage(
  note: BoardNoteView,
  actorLookup: ReadonlyMap<string, BoardActor>,
  heroesBase: string,
  mediaBase: string,
  boardsApiBase = '/api',
): ChatMessage {
  const attachments: ChatAttachment[] = (note.media ?? []).map((media, index) => ({
    id: media.id || `${note.id}-media-${index}`,
    kind:
      media.kind === 'IMAGE'
        ? 'image'
        : media.kind === 'AUDIO'
          ? 'audio'
          : media.kind === 'VIDEO'
            ? 'video'
            : 'document',
    url: resolveMediaUrl(media.url, boardsApiBase, mediaBase) ?? media.url,
    title: media.caption || media.filename,
    thumbnailUrl: resolveMediaUrl(media.thumbnailUrl, boardsApiBase, mediaBase) ?? media.thumbnailUrl,
  }));
  if (note.linkUrl) {
    attachments.push({
      id: `${note.id}-link`,
      kind: 'link',
      url: note.linkUrl,
      title: note.linkTitle || note.linkUrl,
    });
  }

  const matchedActor = note.actorId ? actorLookup.get(note.actorId) : undefined;
  const avatarIcon = note.actorAvatar || matchedActor?.avatarIcon || null;
  void heroesBase;

  return {
    id: note.id,
    author: {
      id: note.actorId,
      name: note.actorName,
      avatar: avatarIcon,
      accent: note.actorAccent || matchedActor?.accentColor || '#7c3aed',
    },
    title: note.style === 'MESSAGE' ? null : note.style,
    text: note.content,
    createdAt: note.createdAt,
    tags: note.tags,
    attachments,
    pinned: note.isPinned,
    meta: note.workstationUser || note.actorTitle,
    badge: note.timelinesNoteId ? 'TimeLines' : note.seasonsNoteId ? 'Seasons' : null,
  };
}

export function getBoardFolderIds(board: BoardView): string[] {
  if (Array.isArray(board.folderIds) && board.folderIds.length > 0) {
    return board.folderIds;
  }
  return board.folderId ? [board.folderId] : [];
}

export function boardActorToComposerActor(actor: BoardActor): ChatComposerActor {
  return {
    id: actor.id,
    name: actor.name,
    avatar: actor.avatarIcon,
    avatarUrl: actor.avatarImageUrl,
    accent: actor.accentColor,
    subtitle: actor.title || null,
  };
}

function formatNoteTimestamp(iso: string, nowYear: number, nowMonth: number, nowDate: number): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.getFullYear() === nowYear && d.getMonth() === nowMonth && d.getDate() === nowDate) {
    return `${hh}:${mm}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mo} ${hh}:${mm}`;
}

@Injectable({ providedIn: 'root' })
export class ChatWorkspaceStore implements OnDestroy {
  private readonly ngZone = inject(NgZone);
  private readonly api = inject(BoardsChatApiService);
  private readonly env = inject(EnvironmentService);
  private readonly identity = inject(IdentityService);
  private readonly mobile = inject(MobileBridgeService);
  readonly links = inject(QuickLinksService);
  readonly updates = inject(UpdatesDeltaService);

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private syncInFlight: Promise<void> | null = null;
  private initialized = false;
  private boardLoadSeq = 0;
  private readonly notesCache = new Map<string, CachedBoardNotes>();
  private readonly unsubSharedLink: () => void;

  constructor() {
    this.updates.registerHandlers({
      onSyncRequested: (reason, awayMs) => {
        void this.syncRemoteUpdates(reason, awayMs);
      },
      onOpenBoardRequested: (slug) => {
        void this.openBoardFromUpdate(slug);
      },
    });
    this.unsubSharedLink = this.mobile.subscribeSharedLink(() => {
      if (this.initialized) {
        void this.checkPendingShare();
      }
    });
  }

  readonly boards = signal<BoardView[]>([]);
  readonly folders = signal<BoardFolderView[]>([]);
  readonly actors = signal<BoardActor[]>([]);
  readonly activeSlug = signal<string | null>(this.readStorage(LAST_BOARD_KEY));
  readonly selectedActorId = signal<string | null>(this.readStorage(LAST_ACTOR_KEY));
  readonly selectedFolderId = signal<BoardFolderFilter>(this.readStorage(LAST_FOLDER_KEY) || 'ALL');
  readonly selectedSimpleBoardId = signal<string | null>(null);
  readonly notes = signal<BoardNoteView[]>([]);

  readonly boardSearch = signal('');
  readonly favoritesOnly = signal(false);
  readonly questsOnly = signal(false);
  readonly messageSearch = signal('');
  readonly pinnedOnly = signal(false);
  readonly activeTag = signal<string | null>(null);

  readonly loadingBoards = signal(false);
  readonly creatingBoard = signal(false);
  readonly savingBoard = signal(false);
  readonly boardModalOpen = signal(false);
  readonly loadingNotes = signal(false);
  readonly loadingOlderNotes = signal(false);
  readonly hasMoreNotes = signal(false);
  readonly totalNotesCount = signal(0);
  readonly sending = signal(false);
  readonly savingLink = signal(false);
  readonly savingEditId = signal<string | null>(null);
  readonly deletingNoteId = signal<string | null>(null);
  readonly savingSimpleBoard = signal(false);
  readonly savingFolder = signal(false);
  readonly folderModalId = signal<string | null>(null);
  readonly foldersManagerState = signal<{ open: boolean; folderId: string | null }>({
    open: false,
    folderId: null,
  });
  readonly uploadingMedia = signal(false);
  readonly uploadingLogo = signal(false);
  readonly cropperSession = signal<{ file: File; resolve: (file: File | null) => void } | null>(null);
  readonly pendingMedia = signal<BoardNoteMedia[]>([]);
  readonly pendingGeo = signal<PendingGeoLocation | null>(null);
  readonly locatingGeo = signal(false);
  readonly selectedQuickTags = signal<string[]>([]);
  readonly todoMode = signal(false);
  readonly error = signal<string | null>(null);
  readonly toast = signal<string | null>(null);
  readonly lightboxImage = signal<LightboxImage | null>(null);

  readonly activeBoard = computed<BoardView | null>(() => {
    const slug = this.activeSlug();
    const list = this.boards();
    if (!list.length) return null;
    return list.find((b) => b.slug === slug) ?? list[0];
  });

  readonly defaultLinksBoard = computed<BoardView | null>(() => {
    const slug = this.links.defaultBoardSlug();
    if (!slug) return null;
    return this.boards().find((b) => b.slug === slug) ?? null;
  });

  readonly activeSimpleBoards = computed<SimpleBoardTab[]>(() => {
    const board = this.activeBoard();
    if (!board) return [];
    return normalizeSimpleBoards(board.simpleBoards, board.width, board.height);
  });

  readonly simpleBoardCounts = computed<ReadonlyMap<string, number>>(() => {
    const loadedIds = new Set(this.notes().map((n) => n.id));
    const map = new Map<string, number>();
    for (const tab of this.activeSimpleBoards()) {
      let count = 0;
      for (const id of tab.pinnedNoteIds) {
        if (loadedIds.has(id)) count += 1;
      }
      map.set(tab.id, count);
    }
    return map;
  });

  readonly folderCounts = computed(() => {
    const byFolder = new Map<string, number>();
    let uncategorized = 0;
    for (const board of this.boards()) {
      const fIds = getBoardFolderIds(board);
      if (fIds.length > 0) {
        for (const fId of fIds) {
          byFolder.set(fId, (byFolder.get(fId) ?? 0) + 1);
        }
      } else {
        uncategorized += 1;
      }
    }
    return { byFolder, uncategorized };
  });

  readonly filteredBoards = computed<BoardView[]>(() => {
    const query = this.boardSearch().trim().toLowerCase();
    const favOnly = this.favoritesOnly();
    const questsOnly = this.questsOnly();
    const folderFilter = this.selectedFolderId();
    const deltasOnly = this.updates.deltasOnlyFilter();
    const deltasMap = this.updates.boardDeltas();
    return this.boards().filter((board) => {
      if (deltasOnly && !deltasMap[board.slug]) return false;
      const fIds = getBoardFolderIds(board);
      if (folderFilter === '__none__' && fIds.length > 0) return false;
      if (folderFilter !== 'ALL' && folderFilter !== '__none__' && !fIds.includes(folderFilter)) {
        return false;
      }
      if (favOnly && !board.isFavorite) return false;
      if (questsOnly && !isQuestsCapableBoard(board)) return false;
      if (!query) return true;
      const folderNames = (board.folders ?? []).map((f) => f.name).join(' ').toLowerCase();
      return (
        board.title.toLowerCase().includes(query) ||
        board.slug.toLowerCase().includes(query) ||
        (board.description ?? '').toLowerCase().includes(query) ||
        (board.folderName ?? '').toLowerCase().includes(query) ||
        folderNames.includes(query)
      );
    });
  });

  readonly chatActors = computed<ChatComposerActor[]>(() => {
    const heroesBase = this.env.current().heroesAssetsBase;
    return this.actors().map((actor) => ({
      ...boardActorToComposerActor(actor),
      avatarUrl: resolveHeroThumbUrl(actor.avatarImageUrl, heroesBase),
    }));
  });

  readonly quickActors = computed<BoardActor[]>(() => {
    const priority = ['actor-ginny', 'actor-ganesh', 'actor-alisa', 'actor-alexey', 'actor-easy'];
    const heroesBase = this.env.current().heroesAssetsBase;
    const all = this.actors();
    const picked: BoardActor[] = [];
    for (const id of priority) {
      const found = all.find((a) => a.id === id);
      if (found) picked.push(found);
    }
    const list = picked.length ? picked : all.slice(0, 5);
    return list.map((actor) => ({
      ...actor,
      avatarImageUrl: resolveHeroThumbUrl(actor.avatarImageUrl, heroesBase),
    }));
  });

  readonly resolvedPendingMedia = computed(() => {
    const boardsBase = this.env.boardsApiBase();
    const mediaBase = this.env.mediaApiBase();
    return this.pendingMedia().map((item) => ({
      ...item,
      previewUrl: resolveMediaUrl(item.thumbnailUrl || item.url, boardsBase, mediaBase) ?? item.url,
    }));
  });

  readonly chatMessages = computed<ChatMessage[]>(() => {
    const search = this.messageSearch().trim().toLowerCase();
    const pinnedOnly = this.pinnedOnly();
    const tagFilter = this.activeTag();

    const filtered = this.notes().filter((note) => {
      if (pinnedOnly && !note.isPinned) return false;
      if (tagFilter && !note.tags.includes(tagFilter)) return false;
      if (!search) return true;
      return (
        note.content.toLowerCase().includes(search) ||
        note.actorName.toLowerCase().includes(search) ||
        note.tags.some((t) => t.toLowerCase().includes(search))
      );
    });

    const actorLookup = new Map(this.actors().map((a) => [a.id, a]));
    const heroesBase = this.env.current().heroesAssetsBase;
    const boardsBase = this.env.boardsApiBase();
    const mediaBase = this.env.mediaApiBase();
    return [...filtered]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((note) => boardNoteToChatMessage(note, actorLookup, heroesBase, mediaBase, boardsBase));
  });

  readonly quickNotes = computed<QuickNoteView[]>(() =>
    perfMeasure('store.quickNotesCompute', () => {
      const search = this.messageSearch().trim().toLowerCase();
      const pinnedOnly = this.pinnedOnly();
      const tagFilter = this.activeTag();
      const sbFilter = this.selectedSimpleBoardId();
      const simpleTabs = this.activeSimpleBoards();
      const activeTabPinned = sbFilter
        ? new Set(simpleTabs.find((t) => t.id === sbFilter)?.pinnedNoteIds ?? [])
        : null;

      const noteSimpleBoardsMap = new Map<string, QuickNoteSimpleBoardRef[]>();
      for (const tab of simpleTabs) {
        const ref: QuickNoteSimpleBoardRef = { id: tab.id, title: tab.title, icon: tab.icon };
        for (const noteId of tab.pinnedNoteIds) {
          const list = noteSimpleBoardsMap.get(noteId) ?? [];
          list.push(ref);
          noteSimpleBoardsMap.set(noteId, list);
        }
      }

      const filtered = this.notes().filter((note) => {
        if (activeTabPinned && !activeTabPinned.has(note.id)) return false;
        if (pinnedOnly && !note.isPinned) return false;
        if (tagFilter && !note.tags.includes(tagFilter)) return false;
        if (!search) return true;
        return (
          note.content.toLowerCase().includes(search) ||
          note.actorName.toLowerCase().includes(search) ||
          note.tags.some((t) => t.toLowerCase().includes(search)) ||
          (note.todoItems ?? []).some((t) => t.title.toLowerCase().includes(search)) ||
          (note.geo?.label ?? '').toLowerCase().includes(search) ||
          (note.geo?.country ?? '').toLowerCase().includes(search)
        );
      });

      const actorLookup = new Map(this.actors().map((a) => [a.id, a]));
      const heroesBase = this.env.current().heroesAssetsBase;
      const boardsBase = this.env.boardsApiBase();
      const mediaBase = this.env.mediaApiBase();
      const now = new Date();
      const nowYear = now.getFullYear();
      const nowMonth = now.getMonth();
      const nowDate = now.getDate();

      return [...filtered]
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .map((note) => {
          const matchedActor = note.actorId ? actorLookup.get(note.actorId) : undefined;
          const avatarIcon = note.actorAvatar || matchedActor?.avatarIcon || null;
          const avatarImageUrl = resolveHeroThumbUrl(matchedActor?.avatarImageUrl, heroesBase);
          const media: QuickMediaItem[] = (note.media ?? []).map((m, idx) => ({
            id: m.id || `${note.id}-m-${idx}`,
            kind: m.kind,
            fullUrl: resolveMediaUrl(m.url, boardsBase, mediaBase) ?? m.url,
            thumbUrl: resolveMediaUrl(m.thumbnailUrl || m.url, boardsBase, mediaBase) ?? m.url,
            caption: m.caption ?? null,
            filename: m.filename ?? null,
          }));
          const todoItems = (note.todoItems ?? []).map((t) => ({
            id: t.id,
            title: t.title,
            completed: Boolean(t.completed),
            priority: t.priority,
          }));
          return {
            id: note.id,
            style: note.style,
            content: note.content,
            createdAt: note.createdAt,
            formattedTime: formatNoteTimestamp(note.createdAt, nowYear, nowMonth, nowDate),
            actorId: note.actorId,
            actorName: note.actorName,
            actorAvatar: avatarIcon,
            actorImageUrl: avatarImageUrl,
            actorAccent: note.actorAccent || matchedActor?.accentColor || '#7c3aed',
            meta: note.workstationUser || note.actorTitle || null,
            badge: note.timelinesNoteId ? 'TimeLines' : null,
            pinned: Boolean(note.isPinned),
            editable: note.isEditable !== false,
            tags: note.tags ?? [],
            linkUrl: note.linkUrl ?? null,
            linkTitle: note.linkTitle ?? null,
            geo: note.geo ?? null,
            media,
            rawMedia: note.media ?? [],
            simpleBoards: noteSimpleBoardsMap.get(note.id) ?? [],
            todoItems,
            todoCompletedCount: todoItems.filter((t) => t.completed).length,
            likesCount: note.likesCount ?? 0,
            reactionsSummary: note.reactionsSummary ?? [],
            commentsCount: note.commentsCount ?? 0,
            commentsPreview: note.commentsPreview ?? [],
          };
        });
    }),
  );

  readonly pinnedCount = computed(() => this.notes().filter((n) => n.isPinned).length);
  readonly activeBoardNewNoteIds = computed<ReadonlySet<string>>(() =>
    this.updates.getActiveBoardNewNoteIdSet(this.activeSlug()),
  );

  async init(): Promise<void> {
    await Promise.all([this.links.syncFromNativeStorage(), this.loadFolders(), this.loadActors()]);
    await this.syncRemoteUpdates('init');
    this.initialized = true;
    this.startPolling();
    void this.checkPendingShare();
    setTimeout(() => {
      void this.updates.ensureInitialNativePermissionPrompt();
    }, 1_200);
  }

  async reloadAll(): Promise<void> {
    this.notesCache.clear();
    await Promise.all([this.loadFolders(), this.loadActors()]);
    await this.syncRemoteUpdates('manual');
  }

  async syncRemoteUpdates(
    reason: UpdateSyncReason = 'manual',
    awayDurationMs: number | null = null,
  ): Promise<void> {
    if (this.syncInFlight) {
      return this.syncInFlight;
    }

    const isBlockingLoad = reason === 'init' && !this.boards().length;
    if (isBlockingLoad) {
      this.loadingBoards.set(true);
      if (!this.notes().length) {
        this.loadingNotes.set(true);
      }
    }
    if (reason === 'manual' || reason === 'init') {
      this.error.set(null);
    }
    this.updates.markChecking(reason, awayDurationMs);

    const run = (async () => {
      try {
        if (reason === 'resume' || reason === 'reconnect') {
          await this.env.autoAdjustForNetwork();
        }

        const boards = await this.api.listBoards();
        const sorted = [...boards].sort((a, b) => {
          if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
          return b.notesCount - a.notesCount;
        });
        if (computeBoardsSignature(sorted) !== computeBoardsSignature(this.boards())) {
          this.boards.set(sorted);
        }

        let targetSlug = this.activeSlug();
        const targetExists = targetSlug && sorted.some((b) => b.slug === targetSlug);
        if (!targetExists) {
          targetSlug = sorted[0]?.slug ?? null;
          if (targetSlug) {
            this.activeSlug.set(targetSlug);
            this.writeStorage(LAST_BOARD_KEY, targetSlug);
          }
        }

        const toInspect = this.updates.findBoardsToInspect(sorted, targetSlug);
        const notesBySlug = new Map<string, BoardNoteView[]>();

        await Promise.all(
          toInspect.map(async (board) => {
            try {
              if (board.slug === targetSlug) {
                const isSameActive = this.activeSlug() === targetSlug;
                const currentNotes = isSameActive ? this.notes() : [];
                const pageLimit = Math.max(
                  INITIAL_NOTES_PAGE_SIZE,
                  Math.min(500, currentNotes.length || INITIAL_NOTES_PAGE_SIZE),
                );
                const page = await this.api.listNotesPage(board.slug, pageLimit, 0, 'recent');
                const merged =
                  isSameActive && currentNotes.length > page.notes.length
                    ? mergeNotePages(page.notes, currentNotes)
                    : page.notes;
                const total = Math.max(page.total, merged.length);
                const hasMore = merged.length < total;
                notesBySlug.set(board.slug, page.notes);
                this.notesCache.set(board.slug, {
                  notes: merged,
                  total,
                  hasMore,
                  fetchedAt: Date.now(),
                });
                if (this.activeSlug() === targetSlug) {
                  if (computeNotesSignature(merged) !== computeNotesSignature(currentNotes)) {
                    this.notes.set(merged);
                  } else {
                    perfCount('store.pollSkipped');
                  }
                  this.totalNotesCount.set(total);
                  this.hasMoreNotes.set(hasMore);
                }
              } else {
                const fetched = await this.api.listRecentNotes(board.slug, 40);
                notesBySlug.set(board.slug, fetched);
              }
            } catch {
              // skip failed board inspection without failing whole sync
            }
          }),
        );

        const result = this.updates.applyRemoteSnapshot({
          reason,
          boards: sorted,
          activeSlug: targetSlug,
          notesBySlug,
          actors: this.actors(),
          awayDurationMs,
        });

        if (reason === 'manual') {
          this.showToast(
            result.newCount > 0
              ? `🔔 Найдено новых записей: +${result.newCount}`
              : '✓ Новых записей на сервере нет',
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.updates.recordSyncError(reason, msg);
        if (reason === 'init' || reason === 'manual') {
          this.error.set(msg);
        }
      } finally {
        if (isBlockingLoad) {
          this.loadingBoards.set(false);
          this.loadingNotes.set(false);
        }
      }
    })();

    this.syncInFlight = run;
    try {
      await run;
    } finally {
      if (this.syncInFlight === run) {
        this.syncInFlight = null;
      }
    }
  }

  async openBoardFromUpdate(slug: string, noteId?: string): Promise<void> {
    this.updates.closeModal();
    this.updates.dismissResumeBanner();
    await this.selectBoard(slug);
    if (this.mobile.isMobileMode()) {
      this.mobile.setView('chat');
    }
    if (noteId) {
      this.updates.focusNote(noteId);
    }
  }

  async loadBoards(): Promise<void> {
    this.loadingBoards.set(true);
    this.error.set(null);
    try {
      const boards = await this.api.listBoards();
      const sorted = [...boards].sort((a, b) => {
        if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
        return b.notesCount - a.notesCount;
      });
      this.boards.set(sorted);
      const currentSlug = this.activeSlug();
      const target = sorted.find((b) => b.slug === currentSlug) ?? sorted[0] ?? null;
      if (target) {
        await this.selectBoard(target.slug);
      }
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.loadingBoards.set(false);
    }
  }

  async createBoard(input: CreateBoardInput): Promise<BoardView | null> {
    const title = input.title.trim();
    if (!title || this.creatingBoard()) return null;
    this.creatingBoard.set(true);
    this.error.set(null);
    try {
      const created = await this.api.createBoard({
        ...input,
        title,
      });
      this.boards.update((prev) =>
        [created, ...prev].sort((a, b) => {
          if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
          return b.notesCount - a.notesCount;
        }),
      );
      await this.selectBoard(created.slug);
      void this.mobile.tapHaptic('medium');
      this.showToast(`✨ Доска «${created.title}» создана`);
      return created;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.creatingBoard.set(false);
    }
  }

  async updateBoard(slug: string, input: UpdateBoardInput): Promise<BoardView | null> {
    if (this.savingBoard()) return null;
    this.savingBoard.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.updateBoard(slug, input);
      this.boards.update((prev) =>
        prev
          .map((b) => (b.slug === updated.slug ? updated : b))
          .sort((a, b) => {
            if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
            return b.notesCount - a.notesCount;
          }),
      );
      void this.mobile.tapHaptic('light');
      this.showToast(`✅ Доска «${updated.title}» обновлена`);
      return updated;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.savingBoard.set(false);
    }
  }

  async openBoardModal(slug?: string): Promise<void> {
    if (slug && this.activeSlug() !== slug) {
      await this.selectBoard(slug);
    }
    if (this.activeBoard()) {
      this.boardModalOpen.set(true);
      perfMarkAction('modal.open', `boardInfo:${this.activeBoard()?.slug ?? ''}`);
      void this.mobile.tapHaptic('light');
    }
  }

  closeBoardModal(): void {
    this.boardModalOpen.set(false);
  }

  async loadFolders(): Promise<void> {
    try {
      const list = await this.api.listFolders();
      this.folders.set(list);
      const current = this.selectedFolderId();
      if (current !== 'ALL' && current !== '__none__' && !list.some((f) => f.id === current)) {
        this.selectFolder('ALL');
      }
    } catch {
      // Gracefully tolerate older lemon-boards API without /board-folders
      this.folders.set([]);
    }
  }

  selectFolder(folderId: BoardFolderFilter): void {
    this.selectedFolderId.set(folderId);
    this.writeStorage(LAST_FOLDER_KEY, folderId);
    perfMarkAction('ui.folderSelect', String(folderId));
    void this.mobile.tapHaptic('light');
  }

  async createFolder(input: CreateBoardFolderInput): Promise<BoardFolderView | null> {
    if (this.savingFolder()) return null;
    this.savingFolder.set(true);
    this.error.set(null);
    try {
      const created = await this.api.createFolder(input);
      this.folders.update((prev) => [...prev, created]);
      this.selectFolder(created.id);
      void this.mobile.tapHaptic('medium');
      this.showToast(`${created.icon} Папка «${created.name}» создана`);
      return created;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.savingFolder.set(false);
    }
  }

  async updateFolder(id: string, patch: UpdateBoardFolderInput): Promise<BoardFolderView | null> {
    if (this.savingFolder()) return null;
    this.savingFolder.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.updateFolder(id, patch);
      this.folders.update((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      this.boards.update((prev) =>
        prev.map((b) => {
          const folders = (b.folders ?? []).map((f) =>
            f.id === updated.id ? { ...f, name: updated.name, icon: updated.icon, color: updated.color } : f,
          );
          const isPrimary = b.folderId === updated.id;
          return isPrimary || folders.some((f) => f.id === updated.id)
            ? {
                ...b,
                folders,
                folderName: isPrimary ? updated.name : b.folderName,
                folderIcon: isPrimary ? updated.icon : b.folderIcon,
                folderColor: isPrimary ? updated.color : b.folderColor,
              }
            : b;
        }),
      );
      void this.mobile.tapHaptic('light');
      this.showToast(`${updated.icon} Папка «${updated.name}» обновлена`);
      return updated;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.savingFolder.set(false);
    }
  }

  async deleteFolder(folder: BoardFolderView): Promise<void> {
    if (this.savingFolder()) return;
    this.savingFolder.set(true);
    this.error.set(null);
    try {
      await this.api.deleteFolder(folder.id);
      this.folders.update((prev) => prev.filter((f) => f.id !== folder.id));
      this.boards.update((prev) =>
        prev.map((b) => {
          const nextIds = getBoardFolderIds(b).filter((id) => id !== folder.id);
          const nextFolders = (b.folders ?? []).filter((f) => f.id !== folder.id);
          const first = nextFolders[0] ?? null;
          return {
            ...b,
            folderIds: nextIds,
            folders: nextFolders,
            folderId: first?.id ?? null,
            folderName: first?.name ?? null,
            folderIcon: first?.icon ?? null,
            folderColor: first?.color ?? null,
          };
        }),
      );
      if (this.selectedFolderId() === folder.id) {
        this.selectFolder('ALL');
      }
      void this.mobile.tapHaptic('light');
      this.showToast(`Папка «${folder.name}» удалена`);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.savingFolder.set(false);
    }
  }

  openFolderModal(folderId: string): void {
    this.folderModalId.set(folderId);
    this.foldersManagerState.set({ open: true, folderId });
    void this.mobile.tapHaptic('light');
  }

  openFoldersManager(folderId: string | null = null): void {
    this.folderModalId.set(folderId);
    this.foldersManagerState.set({ open: true, folderId });
    perfMarkAction('modal.open', `foldersManager:${folderId ?? 'all'}`);
    void this.mobile.tapHaptic('light');
  }

  closeFolderModal(): void {
    this.folderModalId.set(null);
    this.foldersManagerState.set({ open: false, folderId: null });
  }

  async createFolderAndAssign(
    input: CreateBoardFolderInput,
    addSlugs: string[],
  ): Promise<void> {
    const created = await this.createFolder(input);
    if (created && addSlugs.length > 0) {
      await this.bulkAssignFolder(created, addSlugs, []);
    }
  }

  async bulkAssignFolder(
    folder: BoardFolderView,
    addSlugs: string[],
    removeSlugs: string[],
  ): Promise<void> {
    if ((!addSlugs.length && !removeSlugs.length) || this.savingFolder()) return;
    this.savingFolder.set(true);
    this.error.set(null);
    try {
      const boardBySlug = new Map(this.boards().map((b) => [b.slug, b]));
      const updates: Promise<BoardView>[] = [];

      for (const slug of addSlugs) {
        const board = boardBySlug.get(slug);
        if (!board) continue;
        const nextIds = Array.from(new Set([...getBoardFolderIds(board), folder.id]));
        updates.push(this.api.setBoardFolders(slug, nextIds));
      }

      for (const slug of removeSlugs) {
        const board = boardBySlug.get(slug);
        if (!board) continue;
        const nextIds = getBoardFolderIds(board).filter((id) => id !== folder.id);
        updates.push(this.api.setBoardFolders(slug, nextIds));
      }

      const results = await Promise.all(updates);
      const updatedBySlug = new Map(results.map((b) => [b.slug, b]));
      this.boards.update((prev) => prev.map((b) => updatedBySlug.get(b.slug) ?? b));
      void this.mobile.tapHaptic('medium');
      this.showToast(
        `${folder.icon} «${folder.name}»: +${addSlugs.length} / −${removeSlugs.length} досок`,
      );
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.savingFolder.set(false);
    }
  }

  async toggleBoardFolder(board: BoardView, folderId: string | null): Promise<void> {
    const prevIds = getBoardFolderIds(board);
    const nextIds =
      folderId === null
        ? []
        : prevIds.includes(folderId)
          ? prevIds.filter((id) => id !== folderId)
          : [...prevIds, folderId];
    await this.setBoardFolders(board, nextIds, folderId);
  }

  async setBoardFolders(
    board: BoardView,
    folderIds: string[],
    toggledFolderId: string | null = null,
  ): Promise<void> {
    const uniqueIds = Array.from(new Set(folderIds.map((id) => id.trim()).filter(Boolean)));
    const prevIds = getBoardFolderIds(board);
    if (uniqueIds.length === prevIds.length && uniqueIds.every((id, i) => id === prevIds[i])) {
      return;
    }

    const prevBoard = board;
    const allFolders = this.folders();
    const matchedFolders = uniqueIds
      .map((id) => allFolders.find((f) => f.id === id))
      .filter((f): f is BoardFolderView => Boolean(f))
      .map((f) => ({ id: f.id, name: f.name, icon: f.icon, color: f.color }));
    const first = matchedFolders[0] ?? null;

    this.boards.update((prev) =>
      prev.map((b) =>
        b.slug === board.slug
          ? {
              ...b,
              folderIds: uniqueIds,
              folders: matchedFolders,
              folderId: first?.id ?? null,
              folderName: first?.name ?? null,
              folderIcon: first?.icon ?? null,
              folderColor: first?.color ?? null,
            }
          : b,
      ),
    );

    try {
      const updated = await this.api.setBoardFolders(board.slug, uniqueIds);
      this.boards.update((prev) => prev.map((b) => (b.slug === updated.slug ? updated : b)));
      void this.mobile.tapHaptic('light');
      const toggledFolder = toggledFolderId ? allFolders.find((f) => f.id === toggledFolderId) : null;
      if (toggledFolder) {
        const added = uniqueIds.includes(toggledFolder.id);
        this.showToast(
          added
            ? `«${board.title}» добавлена в ${toggledFolder.icon} ${toggledFolder.name}`
            : `«${board.title}» убрана из ${toggledFolder.icon} ${toggledFolder.name}`,
        );
      } else {
        this.showToast(
          matchedFolders.length
            ? `«${board.title}» → ${matchedFolders.map((f) => `${f.icon} ${f.name}`).join(', ')}`
            : `«${board.title}» убрана из всех папок`,
        );
      }
    } catch (err) {
      this.boards.update((prev) => prev.map((b) => (b.slug === board.slug ? prevBoard : b)));
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  async assignBoardFolder(board: BoardView, folderId: string | null): Promise<void> {
    await this.toggleBoardFolder(board, folderId);
  }

  async loadActors(): Promise<void> {
    try {
      const list = await this.api.listActors();
      this.actors.set(list);
      const saved = this.selectedActorId();
      if (!saved || !list.some((a) => a.id === saved)) {
        const defaultActor =
          list.find((a) => a.id === 'actor-ginny') ??
          list.find((a) => a.id === 'actor-alisa') ??
          list[0];
        if (defaultActor) this.setSelectedActor(defaultActor.id);
      }
    } catch {
      // ignore actor load error if API offline
    }
  }

  async selectBoard(slug: string): Promise<void> {
    const t0 = isQuickPerfEnabled() ? performance.now() : 0;
    const prevSlug = this.activeSlug();
    const changed = prevSlug !== slug;
    if (changed && prevSlug) {
      this.updates.markBoardSeen(prevSlug);
    }
    const seq = ++this.boardLoadSeq;
    this.activeSlug.set(slug);
    this.activeTag.set(null);
    this.writeStorage(LAST_BOARD_KEY, slug);

    const cached = this.notesCache.get(slug);
    if (changed) {
      this.selectedSimpleBoardId.set(null);
      if (cached) {
        this.notes.set(cached.notes);
        this.totalNotesCount.set(cached.total);
        this.hasMoreNotes.set(cached.hasMore);
        this.loadingNotes.set(false);
      } else {
        this.notes.set([]);
        this.totalNotesCount.set(0);
        this.hasMoreNotes.set(false);
        this.loadingNotes.set(true);
      }
    }

    const isFresh = cached && Date.now() - cached.fetchedAt < NOTES_STALE_MS;
    if (isFresh) {
      this.updates.recordBoardNotesSeen(slug, cached.notes, this.activeBoard());
      void this.refreshBoardMeta(slug);
      if (isQuickPerfEnabled()) {
        perfRecordDuration('store.selectBoard', performance.now() - t0, 0, `${slug} (cache)`);
      }
      return;
    }

    await Promise.all([this.refreshBoardMeta(slug), this.loadNotes(slug, Boolean(cached), seq)]);
    if (this.activeSlug() === slug && this.notes().length > 0) {
      this.updates.recordBoardNotesSeen(slug, this.notes(), this.activeBoard());
    }
    if (isQuickPerfEnabled()) {
      perfRecordDuration('store.selectBoard', performance.now() - t0, 0, slug);
    }
  }

  async refreshBoardMeta(slug: string): Promise<void> {
    try {
      const fresh = await this.api.getBoard(slug);
      this.boards.update((prev) => prev.map((b) => (b.slug === fresh.slug ? fresh : b)));
      const currentSb = this.selectedSimpleBoardId();
      if (currentSb) {
        const tabs = normalizeSimpleBoards(fresh.simpleBoards, fresh.width, fresh.height);
        if (!tabs.some((t) => t.id === currentSb)) {
          this.selectedSimpleBoardId.set(null);
        }
      }
    } catch {
      // ignore metadata refresh failure
    }
  }

  buildBoardWebUrl(board?: BoardView | null): string | null {
    const target = board ?? this.activeBoard();
    if (!target) return null;
    const base = this.env.boardsWebBase().replace(/\/+$/, '');
    return `${base}/boards/${encodeURIComponent(target.slug)}`;
  }

  async copyBoardLink(board?: BoardView | null): Promise<boolean> {
    const url = this.buildBoardWebUrl(board);
    if (!url) return false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!ok) throw new Error('execCommand copy failed');
      } else {
        throw new Error('Clipboard unavailable');
      }
      void this.mobile.tapHaptic('light');
      this.showToast('🔗 Ссылка на доску скопирована');
      return true;
    } catch {
      this.showToast(`⚠️ Не удалось скопировать: ${url}`);
      return false;
    }
  }

  selectSimpleBoard(tabId: string | null): void {
    this.selectedSimpleBoardId.set(tabId);
    void this.mobile.tapHaptic('light');
  }

  async createSimpleBoard(title: string, icon = '📋'): Promise<SimpleBoardTab | null> {
    const board = this.activeBoard();
    const cleanTitle = title.trim();
    if (!board || !cleanTitle || this.savingSimpleBoard()) return null;
    const currentTabs = this.activeSimpleBoards();
    if (currentTabs.length >= 16) {
      this.showToast('⚠️ Максимум 16 Single Boards на одной доске');
      return null;
    }
    const newTab: SimpleBoardTab = {
      id: `simple-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle.slice(0, 48),
      icon: icon.trim().slice(0, 8) || '📋',
      pinnedNoteIds: [],
      placements: {},
      widgets: [],
    };
    const nextTabs = [...currentTabs, newTab];
    this.savingSimpleBoard.set(true);
    try {
      const updated = await this.api.updateBoard(board.slug, { simpleBoards: nextTabs });
      this.boards.update((prev) => prev.map((b) => (b.slug === updated.slug ? updated : b)));
      this.selectedSimpleBoardId.set(newTab.id);
      this.showToast(`${newTab.icon} Single Board «${newTab.title}» создан`);
      return newTab;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.savingSimpleBoard.set(false);
    }
  }

  async deleteSimpleBoard(tabId: string): Promise<boolean> {
    const board = this.activeBoard();
    if (!board || this.savingSimpleBoard()) return false;
    const currentTabs = this.activeSimpleBoards();
    if (currentTabs.length <= 1) {
      this.showToast('⚠️ Должна остаться хотя бы одна Single Board');
      return false;
    }
    const nextTabs = currentTabs.filter((t) => t.id !== tabId);
    this.savingSimpleBoard.set(true);
    try {
      const updated = await this.api.updateBoard(board.slug, { simpleBoards: nextTabs });
      this.boards.update((prev) => prev.map((b) => (b.slug === updated.slug ? updated : b)));
      if (this.selectedSimpleBoardId() === tabId) {
        this.selectedSimpleBoardId.set(null);
      }
      this.showToast('🗑️ Single Board удалена');
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.savingSimpleBoard.set(false);
    }
  }

  async toggleNoteInSimpleBoard(noteId: string, tabId: string, forcePin?: boolean): Promise<boolean> {
    const board = this.activeBoard();
    const note = this.notes().find((n) => n.id === noteId);
    if (!board || !note) return false;
    const currentTabs = this.activeSimpleBoards();
    const target = currentTabs.find((t) => t.id === tabId);
    if (!target) return false;
    const alreadyPinned = target.pinnedNoteIds.includes(noteId);
    const shouldPin = forcePin ?? !alreadyPinned;
    if (shouldPin === alreadyPinned) return true;

    const nextTabs: SimpleBoardTab[] = currentTabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      const nextPlacements = { ...(tab.placements ?? {}) };
      if (shouldPin) {
        if (!nextPlacements[noteId]) {
          nextPlacements[noteId] = { x: note.x ?? 320, y: note.y ?? 320 };
        }
        return {
          ...tab,
          pinnedNoteIds: tab.pinnedNoteIds.includes(noteId)
            ? tab.pinnedNoteIds
            : [...tab.pinnedNoteIds, noteId],
          placements: nextPlacements,
        };
      }
      delete nextPlacements[noteId];
      return {
        ...tab,
        pinnedNoteIds: tab.pinnedNoteIds.filter((id) => id !== noteId),
        placements: nextPlacements,
      };
    });

    try {
      const updated = await this.api.updateBoard(board.slug, { simpleBoards: nextTabs });
      this.boards.update((prev) => prev.map((b) => (b.slug === updated.slug ? updated : b)));
      this.showToast(
        shouldPin
          ? `${target.icon} Добавлено в «${target.title}»`
          : `Убрано из «${target.title}»`,
      );
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async loadNotes(slug: string, silent = false, seq = ++this.boardLoadSeq): Promise<void> {
    if (!silent) this.loadingNotes.set(true);
    try {
      const page = await this.api.listNotesPage(slug, INITIAL_NOTES_PAGE_SIZE, 0, 'recent');
      if (seq !== this.boardLoadSeq || this.activeSlug() !== slug) {
        return;
      }
      const existing = this.notes();
      const merged = existing.length > page.notes.length ? mergeNotePages(page.notes, existing) : page.notes;
      const total = Math.max(page.total, merged.length);
      const hasMore = merged.length < total;
      if (computeNotesSignature(merged) !== computeNotesSignature(existing)) {
        this.notes.set(merged);
      }
      this.totalNotesCount.set(total);
      this.hasMoreNotes.set(hasMore);
      this.notesCache.set(slug, {
        notes: merged,
        total,
        hasMore,
        fetchedAt: Date.now(),
      });
    } catch (err) {
      if (!silent && seq === this.boardLoadSeq) {
        this.error.set(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!silent && seq === this.boardLoadSeq) this.loadingNotes.set(false);
    }
  }

  async loadOlderNotes(batchSize = OLDER_NOTES_PAGE_SIZE): Promise<number> {
    const slug = this.activeSlug();
    if (!slug || this.loadingOlderNotes() || !this.hasMoreNotes()) return 0;
    const seq = this.boardLoadSeq;
    const offset = this.notes().length;
    this.loadingOlderNotes.set(true);
    try {
      const page = await this.api.listNotesPage(slug, batchSize, offset, 'recent');
      if (seq !== this.boardLoadSeq || this.activeSlug() !== slug) return 0;
      const current = this.notes();
      const merged = mergeNotePages(current, page.notes);
      const addedCount = merged.length - current.length;
      const total = Math.max(page.total, merged.length);
      const hasMore = page.notes.length > 0 && merged.length < total && page.hasMore;
      this.notes.set(merged);
      this.totalNotesCount.set(total);
      this.hasMoreNotes.set(hasMore);
      this.notesCache.set(slug, {
        notes: merged,
        total,
        hasMore,
        fetchedAt: Date.now(),
      });
      return addedCount;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return 0;
    } finally {
      this.loadingOlderNotes.set(false);
    }
  }

  async loadAllNotes(): Promise<void> {
    const slug = this.activeSlug();
    if (!slug || this.loadingOlderNotes() || !this.hasMoreNotes()) return;
    const seq = this.boardLoadSeq;
    this.loadingOlderNotes.set(true);
    try {
      const page = await this.api.listNotesPage(slug, 500, 0, 'recent');
      if (seq !== this.boardLoadSeq || this.activeSlug() !== slug) return;
      const merged = mergeNotePages(page.notes, this.notes());
      const total = Math.max(page.total, merged.length);
      this.notes.set(merged);
      this.totalNotesCount.set(total);
      this.hasMoreNotes.set(merged.length < total);
      this.notesCache.set(slug, {
        notes: merged,
        total,
        hasMore: merged.length < total,
        fetchedAt: Date.now(),
      });
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.loadingOlderNotes.set(false);
    }
  }

  setSelectedActor(actorId: string | null): void {
    this.selectedActorId.set(actorId);
    if (actorId) this.writeStorage(LAST_ACTOR_KEY, actorId);
    perfMarkAction('ui.actorSelect', actorId ?? 'none');
  }

  requestAvatarCrop(file: File): Promise<File | null> {
    const prev = this.cropperSession();
    if (prev) prev.resolve(null);
    return new Promise<File | null>((resolve) => {
      this.cropperSession.set({ file, resolve });
    });
  }

  confirmAvatarCrop(croppedFile: File): void {
    const session = this.cropperSession();
    if (!session) return;
    this.cropperSession.set(null);
    session.resolve(croppedFile);
  }

  cancelAvatarCrop(): void {
    const session = this.cropperSession();
    if (!session) return;
    this.cropperSession.set(null);
    session.resolve(null);
  }

  async uploadLogoImage(file: File): Promise<string | null> {
    if (!file.size || this.uploadingLogo()) return null;
    this.uploadingLogo.set(true);
    this.error.set(null);
    try {
      const uploaded = await this.api.uploadMedia(file);
      return uploaded.url;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      this.uploadingLogo.set(false);
    }
  }

  async uploadMediaFiles(files: FileList | File[]): Promise<void> {
    const list = Array.from(files).filter((f) => f.size > 0);
    if (!list.length) return;
    this.uploadingMedia.set(true);
    this.error.set(null);
    try {
      for (const file of list) {
        const uploaded = await this.api.uploadMedia(file);
        this.pendingMedia.update((prev) => [...prev, uploaded]);
      }
      void this.mobile.tapHaptic('light');
      this.showToast(list.length > 1 ? `📷 Прикреплено файлов: ${list.length}` : '📷 Фото прикреплено');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.uploadingMedia.set(false);
    }
  }

  removePendingMedia(index: number): void {
    this.pendingMedia.update((prev) => prev.filter((_, i) => i !== index));
  }

  async capturePendingGeo(forceFresh = false): Promise<PendingGeoLocation | null> {
    if (this.locatingGeo()) return this.pendingGeo();
    this.locatingGeo.set(true);
    this.error.set(null);
    try {
      const captured = await this.mobile.getCurrentLocation({ forceFresh });
      this.pendingGeo.set(captured);
      void this.mobile.tapHaptic('light');
      const accHint = captured.accuracy ? ` (±${captured.accuracy} м)` : '';
      this.showToast(`📍 ${formatGeoShortLabel(captured)}${accHint}`);
      return captured;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.error.set(msg);
      return null;
    } finally {
      this.locatingGeo.set(false);
    }
  }

  setPendingGeo(geo: PendingGeoLocation | null): void {
    if (!geo) {
      this.pendingGeo.set(null);
      return;
    }
    const normalized = normalizeNoteGeo(geo);
    if (!normalized) return;
    this.pendingGeo.set({
      ...normalized,
      accuracy: geo.accuracy ?? null,
      provider: geo.provider ?? null,
      cached: geo.cached ?? false,
    });
  }

  clearPendingGeo(): void {
    this.pendingGeo.set(null);
    void this.mobile.tapHaptic('light');
  }

  toggleQuickTag(tag: string): void {
    const clean = tag.trim().toLowerCase();
    if (!clean) return;
    this.selectedQuickTags.update((prev) =>
      prev.includes(clean) ? prev.filter((t) => t !== clean) : [...prev, clean],
    );
    perfMarkAction('ui.quickTagToggle', clean);
    void this.mobile.tapHaptic('light');
  }

  toggleTodoMode(): void {
    this.todoMode.update((v) => !v);
    perfMarkAction('ui.todoModeToggle', this.todoMode() ? 'on' : 'off');
    void this.mobile.tapHaptic('light');
  }

  async sendMessage(event: ChatSendEvent): Promise<void> {
    const board = this.activeBoard();
    if (!board || this.sending()) return;

    const actor =
      this.actors().find((a) => a.id === this.selectedActorId()) ?? this.actors()[0] ?? null;
    const attached = this.pendingMedia();
    const attachedGeo = this.pendingGeo();
    const geoPayload: NoteGeoLocation | undefined = attachedGeo
      ? (normalizeNoteGeo(attachedGeo) ?? undefined)
      : undefined;
    const isTodo = this.todoMode();
    const rawText = (event.text || '').trim();
    if (!rawText && !attached.length && !geoPayload) return;

    const mergedTags = new Set<string>();
    for (const t of this.selectedQuickTags()) mergedTags.add(t);
    for (const t of event.tags ?? []) {
      const clean = t.trim().replace(/^#+/, '').toLowerCase();
      if (clean) mergedTags.add(clean);
    }
    const inlineMatches = rawText.match(/#([a-zA-Zа-яА-ЯёЁ0-9_-]+)/g) || [];
    for (const m of inlineMatches) {
      const clean = m.slice(1).toLowerCase();
      if (clean) mergedTags.add(clean);
    }

    let todoItems: CreateTodoItemInput[] | undefined;
    if (isTodo && rawText) {
      const lines = rawText
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX]\]\s*)?/, '').trim())
        .filter(Boolean);
      const titles = lines.length ? lines : [rawText];
      todoItems = titles.map((title) => ({
        title,
        priority: 'MEDIUM',
        completed: false,
      }));
    }

    const detectedUrl = extractFirstUrl(rawText);
    const fallbackContent = attached.length
      ? geoPayload
        ? `📷 ${formatGeoShortLabel(geoPayload)}`
        : '📷 Фото'
      : geoPayload
        ? buildGeoFallbackContent(geoPayload)
        : '';

    this.sending.set(true);
    this.error.set(null);
    try {
      const created = await this.api.createNote(board.slug, {
        content: rawText || fallbackContent,
        style: isTodo ? 'TODO' : attached.length ? 'PHOTO' : 'MESSAGE',
        tags: Array.from(mergedTags),
        media: attached.length ? attached : undefined,
        geo: geoPayload,
        todoItems,
        linkUrl: detectedUrl?.url ?? undefined,
        linkTitle: detectedUrl ? formatUrlLabel(detectedUrl.url) : undefined,
        actorId: actor?.id ?? 'actor-ginny',
        actorName: actor?.name ?? 'Джинни',
        actorAvatar: actor?.avatarIcon ?? 'ginny',
        actorAccent: actor?.accentColor ?? '#7c3aed',
        actorTitle: actor?.title ?? undefined,
        workstationUser: this.identity.workstation(),
        x: Math.round(200 + Math.random() * 680),
        y: Math.round(200 + Math.random() * 420),
      });

      this.pendingMedia.set([]);
      this.pendingGeo.set(null);
      this.selectedQuickTags.set([]);
      this.notes.update((prev) => [created, ...prev]);
      this.syncActiveNotesCache(board.slug, 1);
      this.boards.update((prev) =>
        prev.map((b) => (b.slug === board.slug ? { ...b, notesCount: b.notesCount + 1 } : b)),
      );
      this.updates.recordLocalNoteCreated(board.slug, created, board.notesCount + 1);
      this.updates.markBoardSeen(board.slug);
      const activeSbId = this.selectedSimpleBoardId();
      if (activeSbId) {
        void this.toggleNoteInSimpleBoard(created.id, activeSbId, true);
      }
      void this.mobile.tapHaptic('medium');
      this.showToast(
        isTodo
          ? `☑️ Чек-лист добавлен в «${board.title}»`
          : geoPayload
            ? `📍 Отправлено с гео в «${board.title}»`
            : `Отправлено в «${board.title}» от ${created.actorName}`,
      );
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.sending.set(false);
    }
  }

  async updateNote(payload: QuickNoteEditPayload): Promise<boolean> {
    const current = this.notes().find((n) => n.id === payload.noteId);
    const cleanContent = payload.content.trim();
    const hasMedia = payload.media.length > 0;
    const hasTodos = Boolean(current?.todoItems?.length);
    const normalizedGeo =
      payload.geo === undefined ? undefined : payload.geo === null ? null : normalizeNoteGeo(payload.geo);
    const hasGeo = Boolean(normalizedGeo ?? (payload.geo === undefined ? current?.geo : null));
    if (!cleanContent && !hasMedia && !hasTodos && !hasGeo) {
      this.showToast('⚠️ Добавьте текст, скриншот или геолокацию');
      return false;
    }
    this.savingEditId.set(payload.noteId);
    this.error.set(null);
    try {
      const updated = await this.api.updateNote(payload.noteId, {
        content: cleanContent || (normalizedGeo ? buildGeoFallbackContent(normalizedGeo) : ''),
        actorId: payload.actorId ?? undefined,
        tags: payload.tags,
        media: payload.media,
        ...(normalizedGeo !== undefined ? { geo: normalizedGeo } : {}),
      });
      this.applyUpdatedNote(updated);
      void this.mobile.tapHaptic('light');
      this.showToast('✏️ Сообщение обновлено');
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.savingEditId.set(null);
    }
  }

  async deleteNote(noteId: string): Promise<boolean> {
    const current = this.notes().find((n) => n.id === noteId);
    const board = this.activeBoard();
    if (!current || this.deletingNoteId()) return false;
    this.deletingNoteId.set(noteId);
    this.error.set(null);
    try {
      const res = await this.api.deleteNote(noteId);
      this.notes.update((prev) => prev.filter((n) => n.id !== noteId));
      this.syncActiveNotesCache(board?.slug ?? null, -1);
      this.updates.recordLocalNoteDeleted(board ? board.slug : '', noteId, Math.max(0, (board?.notesCount ?? 1) - 1));
      if (board) {
        this.boards.update((prev) =>
          prev.map((b) => {
            if (b.slug !== board.slug) return b;
            const nextSimple = normalizeSimpleBoards(b.simpleBoards, b.width, b.height).map((tab) => {
              const nextPlacements = { ...(tab.placements ?? {}) };
              delete nextPlacements[noteId];
              return {
                ...tab,
                pinnedNoteIds: tab.pinnedNoteIds.filter((id) => id !== noteId),
                placements: nextPlacements,
              };
            });
            return {
              ...b,
              notesCount: Math.max(0, b.notesCount - 1),
              pinnedCount: current.isPinned ? Math.max(0, b.pinnedCount - 1) : b.pinnedCount,
              simpleBoards: nextSimple,
            };
          }),
        );
      }
      void this.mobile.tapHaptic('medium');
      this.showToast(res.hidden ? '🙈 Запись скрыта' : '🗑️ Сообщение удалено');
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.deletingNoteId.set(null);
    }
  }

  async uploadMediaFilesForEdit(files: FileList | File[]): Promise<BoardNoteMedia[]> {
    const list = Array.from(files);
    if (!list.length) return [];
    const uploaded: BoardNoteMedia[] = [];
    for (const file of list) {
      try {
        uploaded.push(await this.api.uploadMedia(file));
      } catch (err) {
        this.error.set(err instanceof Error ? err.message : String(err));
      }
    }
    return uploaded;
  }

  async toggleTodoItem(noteId: string, todoId: string): Promise<void> {
    const current = this.notes().find((n) => n.id === noteId);
    if (!current || !current.todoItems?.length) return;

    const nextItems: CreateTodoItemInput[] = current.todoItems.map((item) => ({
      id: item.id,
      title: item.title,
      priority: item.priority,
      completed: item.id === todoId ? !item.completed : item.completed,
    }));

    this.notes.update((prev) =>
      prev.map((n) =>
        n.id === noteId
          ? {
              ...n,
              todoItems: n.todoItems.map((item) =>
                item.id === todoId ? { ...item, completed: !item.completed } : item,
              ),
            }
          : n,
      ),
    );
    void this.mobile.tapHaptic('light');

    try {
      const updated = await this.api.updateNote(noteId, { todoItems: nextItems });
      this.applyUpdatedNote(updated);
    } catch (err) {
      this.notes.update((prev) => prev.map((n) => (n.id === noteId ? current : n)));
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  async togglePinById(noteId: string, currentlyPinned: boolean): Promise<void> {
    try {
      const updated = await this.api.pinNote(noteId, !currentlyPinned);
      this.applyUpdatedNote(updated);
      void this.mobile.tapHaptic('light');
      this.showToast(updated.isPinned ? 'Сообщение закреплено 📌' : 'Сообщение откреплено');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  async togglePin(message: ChatMessage): Promise<void> {
    try {
      const updated = await this.api.pinNote(message.id, !message.pinned);
      this.applyUpdatedNote(updated);
      void this.mobile.tapHaptic('light');
      this.showToast(updated.isPinned ? 'Сообщение закреплено 📌' : 'Сообщение откреплено');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  async toggleFavoriteBoard(board: BoardView): Promise<void> {
    try {
      const updated = await this.api.favoriteBoard(board.slug, !board.isFavorite);
      this.boards.update((prev) =>
        prev
          .map((b) => (b.slug === updated.slug ? updated : b))
          .sort((a, b) => {
            if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
            return b.notesCount - a.notesCount;
          }),
      );
      void this.mobile.tapHaptic('light');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  toggleTagFilter(tag: string): void {
    this.activeTag.update((curr) => (curr === tag ? null : tag));
    perfMarkAction('ui.tagFilter', tag);
  }

  applyUpdatedNote(updated: BoardNoteView): void {
    this.notes.update((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    this.syncActiveNotesCache(this.activeSlug(), 0);
  }

  notifyToast(msg: string): void {
    this.showToast(msg);
  }

  notifyError(msg: string): void {
    this.error.set(msg);
  }

  openLightbox(url: string, caption?: string | null, thumbUrl?: string | null): void {
    this.lightboxImage.set({
      url,
      caption: caption?.trim() || 'Изображение',
      thumbUrl: thumbUrl ?? null,
    });
    perfMarkAction('lightbox.open', caption?.trim() || url);
    void this.mobile.tapHaptic('light');
  }

  closeLightbox(): void {
    this.lightboxImage.set(null);
  }

  async checkPendingShare(): Promise<void> {
    const payload = await this.mobile.consumePendingShare();
    if (!payload) return;
    await this.handleIncomingShare(payload);
  }

  async handleIncomingShare(payload: NativeSharePayload): Promise<void> {
    const extracted = extractLinkFromShare(payload.text, payload.subject);
    const defaultBoard = this.defaultLinksBoard();
    const fallbackSlug = defaultBoard?.slug ?? this.activeBoard()?.slug ?? this.boards()[0]?.slug ?? null;

    if (defaultBoard && this.links.instantSave() && extracted.url) {
      const saved = await this.saveQuickLink({
        url: extracted.url,
        title: extracted.title,
        comment: extracted.comment,
        tags: ['link'],
        boardSlug: defaultBoard.slug,
        setAsDefault: false,
      });
      if (saved) {
        return;
      }
    }

    this.links.openSaveModal(
      {
        url: extracted.url ?? '',
        title: extracted.title,
        comment: extracted.comment,
        tags: ['link'],
        boardSlug: fallbackSlug,
        fromShare: true,
      },
      fallbackSlug,
    );
  }

  openQuickSaveLinkModal(prefillUrl = '', prefillBoardSlug?: string | null): void {
    perfMarkAction('modal.open', 'quickSaveLink');
    const defaultBoard = this.defaultLinksBoard();
    const targetSlug =
      prefillBoardSlug ?? defaultBoard?.slug ?? this.activeBoard()?.slug ?? this.boards()[0]?.slug ?? null;
    const extracted = prefillUrl ? extractLinkFromShare(prefillUrl) : { url: '', title: '', comment: '' };
    this.links.openSaveModal(
      {
        url: extracted.url ?? prefillUrl,
        title: extracted.title,
        comment: extracted.comment,
        tags: [],
        boardSlug: targetSlug,
        fromShare: false,
      },
      targetSlug,
    );
  }

  async createDefaultLinksBoard(): Promise<BoardView | null> {
    const existing = this.boards().find(
      (b) =>
        b.slug === 'links' ||
        b.slug === 'saved-links' ||
        b.title.trim().toLowerCase() === 'ссылки',
    );
    if (existing) {
      this.links.setDefaultBoardSlug(existing.slug);
      this.showToast(`🔗 «${existing.title}» выбрана основной для ссылок`);
      void this.mobile.notifyHaptic('success');
      return existing;
    }

    const created = await this.createBoard({
      title: 'Ссылки',
      description: 'Быстрое сохранение ссылок из браузера и приложений',
      boardMode: 'SIMPLE',
      privacy: 'PRIVATE',
      allowAgents: true,
      style: {
        icon: '🔗',
        accent: '#3b82f6',
      },
    });
    if (created) {
      this.links.setDefaultBoardSlug(created.slug);
      this.showToast(`🔗 Доска «${created.title}» создана и выбрана основной для ссылок`);
    }
    return created;
  }

  async saveQuickLink(payload: {
    url: string;
    title?: string;
    comment?: string;
    tags?: string[];
    boardSlug: string;
    setAsDefault?: boolean;
    instantSave?: boolean;
  }): Promise<BoardNoteView | null> {
    if (this.savingLink()) return null;

    const rawUrl = (payload.url || '').trim();
    const hasValidUrl = rawUrl.length > 0;
    const normalizedUrl = hasValidUrl
      ? /^https?:\/\//i.test(rawUrl)
        ? rawUrl
        : `https://${rawUrl}`
      : '';

    const cleanTitle = (payload.title || '').trim();
    const cleanComment = (payload.comment || '').trim();

    if (!normalizedUrl && !cleanTitle && !cleanComment) {
      this.error.set('Укажите ссылку или текст заметки');
      return null;
    }

    const targetBoard = this.boards().find((b) => b.slug === payload.boardSlug);
    if (!targetBoard) {
      this.error.set('Выберите доску для сохранения ссылки');
      return null;
    }

    const actor =
      this.actors().find((a) => a.id === this.selectedActorId()) ?? this.actors()[0] ?? null;

    const mergedTags = new Set<string>();
    for (const t of payload.tags ?? []) {
      const clean = t.trim().replace(/^#+/, '').toLowerCase();
      if (clean) mergedTags.add(clean);
    }

    const contentParts: string[] = [];
    if (cleanTitle) contentParts.push(cleanTitle);
    if (cleanComment && cleanComment !== cleanTitle) contentParts.push(cleanComment);
    if (normalizedUrl && !contentParts.some((p) => p.includes(normalizedUrl))) {
      contentParts.push(normalizedUrl);
    }
    const content = contentParts.join('\n').trim() || normalizedUrl;
    const linkTitle = cleanTitle || (normalizedUrl ? formatUrlLabel(normalizedUrl) : undefined);

    this.savingLink.set(true);
    this.error.set(null);
    try {
      const created = await this.api.createNote(targetBoard.slug, {
        content,
        title: cleanTitle || undefined,
        style: 'MESSAGE',
        linkUrl: normalizedUrl || undefined,
        linkTitle: linkTitle || undefined,
        tags: Array.from(mergedTags),
        actorId: actor?.id ?? 'actor-ginny',
        actorName: actor?.name ?? 'Джинни',
        actorAvatar: actor?.avatarIcon ?? 'ginny',
        actorAccent: actor?.accentColor ?? '#7c3aed',
        actorTitle: actor?.title ?? undefined,
        workstationUser: this.identity.workstation(),
        x: Math.round(200 + Math.random() * 680),
        y: Math.round(200 + Math.random() * 420),
      });

      if (payload.setAsDefault) {
        this.links.setDefaultBoardSlug(targetBoard.slug);
      }
      if (typeof payload.instantSave === 'boolean') {
        this.links.setInstantSave(payload.instantSave);
      }

      if (this.activeSlug() === targetBoard.slug) {
        this.notes.update((prev) => [created, ...prev]);
        this.syncActiveNotesCache(targetBoard.slug, 1);
      } else {
        this.notesCache.delete(targetBoard.slug);
      }
      this.boards.update((prev) =>
        prev.map((b) => (b.slug === targetBoard.slug ? { ...b, notesCount: b.notesCount + 1 } : b)),
      );
      this.updates.recordLocalNoteCreated(targetBoard.slug, created, targetBoard.notesCount + 1);
      if (this.activeSlug() === targetBoard.slug) {
        this.updates.markBoardSeen(targetBoard.slug);
      }

      void this.mobile.notifyHaptic('success');
      this.links.showSavedBoardAction(targetBoard.slug, targetBoard.title);
      this.showToast(`🔗 Ссылка сохранена в «${targetBoard.title}»`, 4_500);
      return created;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      void this.mobile.notifyHaptic('error');
      return null;
    } finally {
      this.savingLink.set(false);
    }
  }

  ngOnDestroy(): void {
    this.unsubSharedLink();
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  private syncActiveNotesCache(slug: string | null, totalDelta = 0): void {
    if (!slug || this.activeSlug() !== slug) return;
    const notes = this.notes();
    const prevTotal = this.totalNotesCount();
    const nextTotal = Math.max(notes.length, Math.max(0, prevTotal + totalDelta));
    this.totalNotesCount.set(nextTotal);
    const hasMore = notes.length < nextTotal && this.hasMoreNotes();
    this.hasMoreNotes.set(hasMore);
    this.notesCache.set(slug, {
      notes,
      total: nextTotal,
      hasMore,
      fetchedAt: Date.now(),
    });
  }

  private startPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.ngZone.runOutsideAngular(() => {
      this.pollTimer = setInterval(() => {
        if (!this.updates.isAppActive() || this.sending() || this.syncInFlight) {
          return;
        }
        this.ngZone.run(() => {
          void this.syncRemoteUpdates('poll');
        });
      }, 15_000);
    });
  }

  private showToast(msg: string, durationMs = 2600): void {
    this.toast.set(msg);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      if (this.toast() === msg) this.toast.set(null);
    }, durationMs);
  }

  private readStorage(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private writeStorage(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // ignore
    }
  }
}
