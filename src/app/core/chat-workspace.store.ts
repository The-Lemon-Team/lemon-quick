import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { BoardActor, BoardNoteMedia, BoardNoteView, BoardView } from '@lemon/boards-sdk';
import { ChatAttachment, ChatComposerActor, ChatMessage, ChatSendEvent } from '@lemon/universe-ui';
import { BoardsChatApiService } from './boards-chat-api.service';
import { EnvironmentService } from './environment.service';
import { IdentityService } from './identity.service';
import { MobileBridgeService } from './mobile-bridge.service';
import { NatsBusService } from './nats-bus.service';

const LAST_BOARD_KEY = 'lemon_timelines_chat_last_board';
const LAST_ACTOR_KEY = 'lemon_timelines_chat_last_actor';

function resolveAssetUrl(rawUrl: string | null | undefined, base: string): string | null {
  if (!rawUrl) return null;
  if (/^(?:https?:|data:|blob:)/i.test(rawUrl)) return rawUrl;
  const cleanBase = base.replace(/\/+$/, '');
  const cleanPath = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
  return cleanBase ? `${cleanBase}${cleanPath}` : cleanPath;
}

export function boardNoteToChatMessage(
  note: BoardNoteView,
  actorLookup: ReadonlyMap<string, BoardActor>,
  heroesBase: string,
  mediaBase: string,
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
    url: resolveAssetUrl(media.url, mediaBase) ?? media.url,
    title: media.caption || media.filename,
    thumbnailUrl: resolveAssetUrl(media.thumbnailUrl, mediaBase) ?? media.thumbnailUrl,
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
  const avatarUrl = resolveAssetUrl(matchedActor?.avatarImageUrl, heroesBase);

  return {
    id: note.id,
    author: {
      id: note.actorId,
      name: note.actorName,
      avatar: avatarIcon,
      avatarUrl,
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

@Injectable({ providedIn: 'root' })
export class ChatWorkspaceStore implements OnDestroy {
  private readonly api = inject(BoardsChatApiService);
  private readonly env = inject(EnvironmentService);
  private readonly identity = inject(IdentityService);
  private readonly mobile = inject(MobileBridgeService);
  private readonly bus = inject(NatsBusService);

  private pollTimer: ReturnType<typeof setInterval> | null = null;

  readonly boards = signal<BoardView[]>([]);
  readonly actors = signal<BoardActor[]>([]);
  readonly activeSlug = signal<string | null>(this.readStorage(LAST_BOARD_KEY));
  readonly selectedActorId = signal<string | null>(this.readStorage(LAST_ACTOR_KEY));
  readonly notes = signal<BoardNoteView[]>([]);

  readonly boardSearch = signal('');
  readonly favoritesOnly = signal(false);
  readonly messageSearch = signal('');
  readonly pinnedOnly = signal(false);
  readonly activeTag = signal<string | null>(null);

  readonly loadingBoards = signal(false);
  readonly loadingNotes = signal(false);
  readonly sending = signal(false);
  readonly uploadingMedia = signal(false);
  readonly pendingMedia = signal<BoardNoteMedia[]>([]);
  readonly error = signal<string | null>(null);
  readonly toast = signal<string | null>(null);

  readonly activeBoard = computed<BoardView | null>(() => {
    const slug = this.activeSlug();
    const list = this.boards();
    if (!list.length) return null;
    return list.find((b) => b.slug === slug) ?? list[0];
  });

  readonly filteredBoards = computed<BoardView[]>(() => {
    const query = this.boardSearch().trim().toLowerCase();
    const favOnly = this.favoritesOnly();
    return this.boards().filter((board) => {
      if (favOnly && !board.isFavorite) return false;
      if (!query) return true;
      return (
        board.title.toLowerCase().includes(query) ||
        board.slug.toLowerCase().includes(query) ||
        (board.description ?? '').toLowerCase().includes(query)
      );
    });
  });

  readonly chatActors = computed<ChatComposerActor[]>(() => {
    const heroesBase = this.env.current().heroesAssetsBase;
    return this.actors().map((actor) => ({
      ...boardActorToComposerActor(actor),
      avatarUrl: resolveAssetUrl(actor.avatarImageUrl, heroesBase),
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
      avatarImageUrl: resolveAssetUrl(actor.avatarImageUrl, heroesBase),
    }));
  });

  readonly resolvedPendingMedia = computed(() => {
    const mediaBase = this.env.mediaApiBase();
    return this.pendingMedia().map((item) => ({
      ...item,
      previewUrl: resolveAssetUrl(item.thumbnailUrl || item.url, mediaBase) ?? item.url,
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

    // Chronological oldest-to-newest like a classic messenger stream
    const actorLookup = new Map(this.actors().map((a) => [a.id, a]));
    const heroesBase = this.env.current().heroesAssetsBase;
    const mediaBase = this.env.mediaApiBase();
    return [...filtered]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((note) => boardNoteToChatMessage(note, actorLookup, heroesBase, mediaBase));
  });

  readonly pinnedCount = computed(() => this.notes().filter((n) => n.isPinned).length);

  async init(): Promise<void> {
    await Promise.all([this.loadBoards(), this.loadActors(), this.bus.connect()]);
    this.startPolling();
  }

  async reloadAll(): Promise<void> {
    await Promise.all([this.loadBoards(), this.loadActors(), this.bus.connect()]);
    const current = this.activeBoard();
    if (current) await this.loadNotes(current.slug);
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
    this.activeSlug.set(slug);
    this.activeTag.set(null);
    this.writeStorage(LAST_BOARD_KEY, slug);
    await this.loadNotes(slug);
  }

  async loadNotes(slug: string, silent = false): Promise<void> {
    if (!silent) this.loadingNotes.set(true);
    try {
      const list = await this.api.listNotes(slug, 150);
      if (this.activeSlug() === slug) {
        this.notes.set(list);
      }
    } catch (err) {
      if (!silent) {
        this.error.set(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!silent) this.loadingNotes.set(false);
    }
  }

  setSelectedActor(actorId: string | null): void {
    this.selectedActorId.set(actorId);
    if (actorId) this.writeStorage(LAST_ACTOR_KEY, actorId);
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

  async sendMessage(event: ChatSendEvent): Promise<void> {
    const board = this.activeBoard();
    if (!board || this.sending()) return;

    const actor =
      this.actors().find((a) => a.id === this.selectedActorId()) ?? this.actors()[0] ?? null;
    const attached = this.pendingMedia();

    this.sending.set(true);
    this.error.set(null);
    try {
      const created = await this.api.createNote(board.slug, {
        content: event.text || '📷 Фото',
        style: attached.length ? 'PHOTO' : 'MESSAGE',
        tags: event.tags,
        media: attached.length ? attached : undefined,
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
      this.notes.update((prev) => [created, ...prev]);
      this.boards.update((prev) =>
        prev.map((b) => (b.slug === board.slug ? { ...b, notesCount: b.notesCount + 1 } : b)),
      );
      this.bus.pushLocalBoardMessage(board.title, created.actorName, created.content);
      void this.mobile.tapHaptic('medium');
      this.showToast(`Отправлено в «${board.title}» от ${created.actorName}`);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.sending.set(false);
    }
  }

  async togglePin(message: ChatMessage): Promise<void> {
    try {
      const updated = await this.api.pinNote(message.id, !message.pinned);
      this.notes.update((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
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
  }

  ngOnDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }

  private startPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      const slug = this.activeSlug();
      if (slug && !this.sending()) {
        void this.loadNotes(slug, true);
      }
    }, 15_000);
  }

  private showToast(msg: string): void {
    this.toast.set(msg);
    setTimeout(() => {
      if (this.toast() === msg) this.toast.set(null);
    }, 2600);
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
