import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  BoardActor,
  BoardFolderView,
  BoardNoteMedia,
  BoardNoteView,
  BoardView,
  CreateBoardFolderInput,
  CreateTodoItemInput,
  UpdateBoardFolderInput,
} from '@lemon/boards-sdk';
import { ChatAttachment, ChatComposerActor, ChatMessage, ChatSendEvent } from '@lemon/universe-ui';
import { BoardsChatApiService } from './boards-chat-api.service';
import { BoardFolderFilter, QuickMediaItem, QuickNoteView } from './chat-types';
import { EnvironmentService } from './environment.service';
import { IdentityService } from './identity.service';
import { MobileBridgeService } from './mobile-bridge.service';

const LAST_BOARD_KEY = 'lemon_timelines_chat_last_board';
const LAST_ACTOR_KEY = 'lemon_timelines_chat_last_actor';
const LAST_FOLDER_KEY = 'lemon_timelines_chat_last_folder';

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

  private pollTimer: ReturnType<typeof setInterval> | null = null;

  readonly boards = signal<BoardView[]>([]);
  readonly folders = signal<BoardFolderView[]>([]);
  readonly actors = signal<BoardActor[]>([]);
  readonly activeSlug = signal<string | null>(this.readStorage(LAST_BOARD_KEY));
  readonly selectedActorId = signal<string | null>(this.readStorage(LAST_ACTOR_KEY));
  readonly selectedFolderId = signal<BoardFolderFilter>(this.readStorage(LAST_FOLDER_KEY) || 'ALL');
  readonly notes = signal<BoardNoteView[]>([]);

  readonly boardSearch = signal('');
  readonly favoritesOnly = signal(false);
  readonly messageSearch = signal('');
  readonly pinnedOnly = signal(false);
  readonly activeTag = signal<string | null>(null);

  readonly loadingBoards = signal(false);
  readonly loadingNotes = signal(false);
  readonly sending = signal(false);
  readonly savingEditId = signal<string | null>(null);
  readonly savingFolder = signal(false);
  readonly uploadingMedia = signal(false);
  readonly pendingMedia = signal<BoardNoteMedia[]>([]);
  readonly selectedQuickTags = signal<string[]>([]);
  readonly todoMode = signal(false);
  readonly error = signal<string | null>(null);
  readonly toast = signal<string | null>(null);

  readonly activeBoard = computed<BoardView | null>(() => {
    const slug = this.activeSlug();
    const list = this.boards();
    if (!list.length) return null;
    return list.find((b) => b.slug === slug) ?? list[0];
  });

  readonly folderCounts = computed(() => {
    const byFolder = new Map<string, number>();
    let uncategorized = 0;
    for (const board of this.boards()) {
      if (board.folderId) {
        byFolder.set(board.folderId, (byFolder.get(board.folderId) ?? 0) + 1);
      } else {
        uncategorized += 1;
      }
    }
    return { byFolder, uncategorized };
  });

  readonly filteredBoards = computed<BoardView[]>(() => {
    const query = this.boardSearch().trim().toLowerCase();
    const favOnly = this.favoritesOnly();
    const folderFilter = this.selectedFolderId();
    return this.boards().filter((board) => {
      if (folderFilter === '__none__' && board.folderId) return false;
      if (folderFilter !== 'ALL' && folderFilter !== '__none__' && board.folderId !== folderFilter) {
        return false;
      }
      if (favOnly && !board.isFavorite) return false;
      if (!query) return true;
      return (
        board.title.toLowerCase().includes(query) ||
        board.slug.toLowerCase().includes(query) ||
        (board.description ?? '').toLowerCase().includes(query) ||
        (board.folderName ?? '').toLowerCase().includes(query)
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

    const actorLookup = new Map(this.actors().map((a) => [a.id, a]));
    const heroesBase = this.env.current().heroesAssetsBase;
    const mediaBase = this.env.mediaApiBase();
    return [...filtered]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((note) => boardNoteToChatMessage(note, actorLookup, heroesBase, mediaBase));
  });

  readonly quickNotes = computed<QuickNoteView[]>(() => {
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
        note.tags.some((t) => t.toLowerCase().includes(search)) ||
        (note.todoItems ?? []).some((t) => t.title.toLowerCase().includes(search))
      );
    });

    const actorLookup = new Map(this.actors().map((a) => [a.id, a]));
    const heroesBase = this.env.current().heroesAssetsBase;
    const mediaBase = this.env.mediaApiBase();

    return [...filtered]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((note) => {
        const matchedActor = note.actorId ? actorLookup.get(note.actorId) : undefined;
        const avatarIcon = note.actorAvatar || matchedActor?.avatarIcon || null;
        const avatarImageUrl = resolveAssetUrl(matchedActor?.avatarImageUrl, heroesBase);
        const media: QuickMediaItem[] = (note.media ?? []).map((m, idx) => ({
          id: m.id || `${note.id}-m-${idx}`,
          kind: m.kind,
          fullUrl: resolveAssetUrl(m.url, mediaBase) ?? m.url,
          thumbUrl: resolveAssetUrl(m.thumbnailUrl || m.url, mediaBase) ?? m.url,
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
          actorId: note.actorId,
          actorName: note.actorName,
          actorAvatar: avatarIcon,
          actorImageUrl: avatarImageUrl,
          actorAccent: note.actorAccent || matchedActor?.accentColor || '#7c3aed',
          meta: note.workstationUser || note.actorTitle || null,
          badge: note.timelinesNoteId ? 'TimeLines' : note.seasonsNoteId ? 'Seasons' : null,
          pinned: Boolean(note.isPinned),
          editable: note.isEditable !== false,
          tags: note.tags ?? [],
          linkUrl: note.linkUrl ?? null,
          linkTitle: note.linkTitle ?? null,
          media,
          todoItems,
          todoCompletedCount: todoItems.filter((t) => t.completed).length,
        };
      });
  });

  readonly pinnedCount = computed(() => this.notes().filter((n) => n.isPinned).length);

  async init(): Promise<void> {
    await Promise.all([this.loadBoards(), this.loadFolders(), this.loadActors()]);
    this.startPolling();
  }

  async reloadAll(): Promise<void> {
    await Promise.all([this.loadBoards(), this.loadFolders(), this.loadActors()]);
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
        prev.map((b) =>
          b.folderId === updated.id
            ? { ...b, folderName: updated.name, folderIcon: updated.icon, folderColor: updated.color }
            : b,
        ),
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
        prev.map((b) =>
          b.folderId === folder.id
            ? { ...b, folderId: null, folderName: null, folderIcon: null, folderColor: null }
            : b,
        ),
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

  async assignBoardFolder(board: BoardView, folderId: string | null): Promise<void> {
    if ((board.folderId ?? null) === folderId) return;
    const prevBoard = board;
    const target = folderId ? this.folders().find((f) => f.id === folderId) ?? null : null;
    this.boards.update((prev) =>
      prev.map((b) =>
        b.slug === board.slug
          ? {
              ...b,
              folderId,
              folderName: target?.name ?? null,
              folderIcon: target?.icon ?? null,
              folderColor: target?.color ?? null,
            }
          : b,
      ),
    );
    try {
      const updated = await this.api.setBoardFolder(board.slug, folderId);
      this.boards.update((prev) => prev.map((b) => (b.slug === updated.slug ? updated : b)));
      void this.mobile.tapHaptic('light');
      this.showToast(
        target
          ? `«${board.title}» → ${target.icon} ${target.name}`
          : `«${board.title}» убрана из папки`,
      );
    } catch (err) {
      this.boards.update((prev) => prev.map((b) => (b.slug === board.slug ? prevBoard : b)));
      this.error.set(err instanceof Error ? err.message : String(err));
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

  toggleQuickTag(tag: string): void {
    const clean = tag.trim().toLowerCase();
    if (!clean) return;
    this.selectedQuickTags.update((prev) =>
      prev.includes(clean) ? prev.filter((t) => t !== clean) : [...prev, clean],
    );
    void this.mobile.tapHaptic('light');
  }

  toggleTodoMode(): void {
    this.todoMode.update((v) => !v);
    void this.mobile.tapHaptic('light');
  }

  async sendMessage(event: ChatSendEvent): Promise<void> {
    const board = this.activeBoard();
    if (!board || this.sending()) return;

    const actor =
      this.actors().find((a) => a.id === this.selectedActorId()) ?? this.actors()[0] ?? null;
    const attached = this.pendingMedia();
    const isTodo = this.todoMode();
    const rawText = (event.text || '').trim();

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

    this.sending.set(true);
    this.error.set(null);
    try {
      const created = await this.api.createNote(board.slug, {
        content: rawText || '📷 Фото',
        style: isTodo ? 'TODO' : attached.length ? 'PHOTO' : 'MESSAGE',
        tags: Array.from(mergedTags),
        media: attached.length ? attached : undefined,
        todoItems,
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
      this.selectedQuickTags.set([]);
      this.notes.update((prev) => [created, ...prev]);
      this.boards.update((prev) =>
        prev.map((b) => (b.slug === board.slug ? { ...b, notesCount: b.notesCount + 1 } : b)),
      );
      void this.mobile.tapHaptic('medium');
      this.showToast(
        isTodo
          ? `☑️ Чек-лист добавлен в «${board.title}»`
          : `Отправлено в «${board.title}» от ${created.actorName}`,
      );
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.sending.set(false);
    }
  }

  async updateNoteContent(noteId: string, nextContent: string): Promise<boolean> {
    const clean = nextContent.trim();
    if (!clean) {
      this.showToast('⚠️ Текст сообщения не может быть пустым');
      return false;
    }
    this.savingEditId.set(noteId);
    this.error.set(null);
    try {
      const updated = await this.api.updateNote(noteId, { content: clean });
      this.notes.update((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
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
      this.notes.update((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    } catch (err) {
      this.notes.update((prev) => prev.map((n) => (n.id === noteId ? current : n)));
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  async togglePinById(noteId: string, currentlyPinned: boolean): Promise<void> {
    try {
      const updated = await this.api.pinNote(noteId, !currentlyPinned);
      this.notes.update((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      void this.mobile.tapHaptic('light');
      this.showToast(updated.isPinned ? 'Сообщение закреплено 📌' : 'Сообщение откреплено');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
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
