import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  BoardActor,
  BoardFolderRef,
  BoardNoteMedia,
  BoardView,
  NoteGeoLocation,
  SimpleBoardTab,
} from '@lemon/boards-sdk';
import {
  ActorAvatarComponent,
  ChatComposerActor,
  ChatComposerComponent,
  ChatSendEvent,
} from '@lemon/universe-ui';
import { ThemeMode, ThemePaletteId } from '@lemon/themes';
import {
  isQuestsCapableBoard,
  resolveBoardAccent,
  resolveBoardLogoIcon,
  resolveBoardLogoUrl,
} from '../../core/board-logo.utils';
import {
  LightboxImage,
  PendingGeoLocation,
  QUICK_TAG_PRESETS,
  QuickNoteEditPayload,
  QuickNoteView,
} from '../../core/chat-types';
import {
  buildGeoMapUrl,
  formatGeoCoords,
  formatGeoFullSummary,
  formatGeoShortLabel,
} from '../../core/geo-location.utils';
import { ChatWorkspaceStore } from '../../core/chat-workspace.store';
import { EnvironmentService } from '../../core/environment.service';
import { MobileBridgeService } from '../../core/mobile-bridge.service';
import { QuickMarkdownPipe } from '../../core/quick-markdown.pipe';
import { perfMarkAction } from '../../core/quick-perf-monitor.service';
import { QuickSocialUiService } from '../../core/quick-social-ui.service';
import { QuestWorkspaceStore } from '../../core/quest-workspace.store';
import { UpdatesDeltaService } from '../../core/updates-delta.service';
import { QuickGeoPickerComponent } from '../quick-geo-picker/quick-geo-picker.component';
import { QuickQuestsStageComponent } from '../quick-quests-stage/quick-quests-stage.component';
import { QuickReactionsBarComponent } from '../quick-reactions-bar/quick-reactions-bar.component';

@Component({
  selector: 'app-chat-stage',
  standalone: true,
  imports: [
    ActorAvatarComponent,
    ChatComposerComponent,
    QuickGeoPickerComponent,
    QuickReactionsBarComponent,
    QuickQuestsStageComponent,
    QuickMarkdownPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './chat-stage.component.html',
})
export class ChatStageComponent implements OnDestroy {
  private readonly feedScroller = viewChild<ElementRef<HTMLDivElement>>('feedScroller');
  private readonly env = inject(EnvironmentService);
  private readonly mobile = inject(MobileBridgeService);
  private readonly store = inject(ChatWorkspaceStore);
  private readonly social = inject(QuickSocialUiService);
  readonly quests = inject(QuestWorkspaceStore);
  readonly updates = inject(UpdatesDeltaService);

  readonly quickTagPresets = QUICK_TAG_PRESETS;

  readonly boards = input<BoardView[]>([]);
  readonly activeBoard = input<BoardView | null>(null);
  readonly quickNotes = input<QuickNoteView[]>([]);
  readonly actors = input<ChatComposerActor[]>([]);
  readonly quickActors = input<BoardActor[]>([]);
  readonly selectedActorId = input<string | null>(null);
  readonly loading = input(false);
  readonly loadingOlderNotes = input(false);
  readonly hasMoreNotes = input(false);
  readonly totalNotesCount = input(0);
  readonly sending = input(false);
  readonly savingEditId = input<string | null>(null);
  readonly deletingNoteId = input<string | null>(null);
  readonly simpleBoards = input<SimpleBoardTab[]>([]);
  readonly selectedSimpleBoardId = input<string | null>(null);
  readonly simpleBoardCounts = input<ReadonlyMap<string, number>>(new Map());
  readonly savingSimpleBoard = input(false);
  readonly messageSearch = input('');
  readonly pinnedOnly = input(false);
  readonly pinnedCount = input(0);
  readonly activeTag = input<string | null>(null);
  readonly selectedQuickTags = input<string[]>([]);
  readonly todoMode = input(false);
  readonly newNoteIds = input<ReadonlySet<string>>(new Set());

  readonly palette = input<ThemePaletteId>('atom');
  readonly themeMode = input<ThemeMode>('dark');
  readonly compact = input(false);
  readonly alwaysOnTop = input(false);
  readonly showPinButton = input(false);
  readonly mobileMode = input(false);
  readonly pendingMedia = input<
    ReadonlyArray<{ id?: string; previewUrl: string; filename?: string | null }>
  >([]);
  readonly uploadingMedia = input(false);
  readonly pendingGeo = input<PendingGeoLocation | null>(null);
  readonly locatingGeo = input(false);

  readonly selectBoard = output<string>();
  readonly send = output<ChatSendEvent>();
  readonly actorChange = output<string | null>();
  readonly pinNoteById = output<{ noteId: string; pinned: boolean }>();
  readonly saveEdit = output<QuickNoteEditPayload>();
  readonly deleteNote = output<string>();
  readonly copyBoardLink = output<BoardView>();
  readonly selectSimpleBoard = output<string | null>();
  readonly createSimpleBoard = output<{ title: string; icon: string }>();
  readonly deleteSimpleBoard = output<string>();
  readonly toggleNoteInSimpleBoard = output<{ noteId: string; tabId: string }>();
  readonly toggleTodoItem = output<{ noteId: string; todoId: string }>();
  readonly toggleQuickTag = output<string>();
  readonly toggleTodoMode = output<void>();
  readonly tagClick = output<string>();
  readonly clearTag = output<void>();
  readonly messageSearchChange = output<string>();
  readonly togglePinnedOnly = output<void>();
  readonly refresh = output<void>();
  readonly togglePalette = output<void>();
  readonly toggleThemeMode = output<void>();
  readonly toggleCompact = output<void>();
  readonly toggleAlwaysOnTop = output<void>();
  readonly backToBoards = output<void>();
  readonly uploadFiles = output<FileList | File[]>();
  readonly removeMedia = output<number>();
  readonly captureGeo = output<boolean>();
  readonly pendingGeoChange = output<PendingGeoLocation | null>();
  readonly clearGeo = output<void>();
  readonly openImage = output<LightboxImage>();
  readonly openBoardInfo = output<void>();
  readonly openAppSettings = output<void>();
  readonly openQuickSaveLink = output<void>();
  readonly loadOlderNotes = output<void>();
  readonly loadAllNotes = output<void>();

  readonly editingNoteId = signal<string | null>(null);
  readonly editDraft = signal('');
  readonly editActorId = signal<string | null>(null);
  readonly editTags = signal<string[]>([]);
  readonly editTagInput = signal('');
  readonly editMedia = signal<BoardNoteMedia[]>([]);
  readonly uploadingEditMedia = signal(false);
  readonly editGeo = signal<PendingGeoLocation | null>(null);
  readonly editGeoOpen = signal(false);
  readonly editLocatingGeo = signal(false);
  readonly geoDrawerOpen = signal(false);
  readonly confirmDeleteNoteId = signal<string | null>(null);
  readonly simpleBoardCreatorOpen = signal(false);
  readonly newSimpleBoardTitle = signal('');
  readonly newSimpleBoardIcon = signal('📋');
  readonly sbAssignNoteId = signal<string | null>(null);
  readonly linkCopied = signal(false);
  readonly menuOpen = signal(false);
  readonly boardPickerOpen = signal(false);
  readonly compactBoardSearch = signal('');
  readonly stageView = signal<'quests' | 'chat'>('chat');
  readonly visibleLimit = signal(35);

  private readonly INITIAL_VISIBLE_NOTES = 35;
  private readonly VISIBLE_NOTES_STEP = 25;
  private lastStageBoardSlug = '';
  private lastBoardKey = '';
  private lastNewestNoteId = '';
  private expandingOlder = false;
  private prevScrollHeight = 0;
  private prevScrollTop = 0;
  private readonly unsubBack: () => void;

  readonly isQuestBoard = computed(() => isQuestsCapableBoard(this.activeBoard()));

  readonly activeBoardWebUrl = computed(() => {
    const b = this.activeBoard();
    if (!b) return null;
    const base = this.env.boardsWebBase().replace(/\/+$/, '');
    return `${base}/boards/${encodeURIComponent(b.slug)}`;
  });

  readonly filteredCompactBoards = computed<BoardView[]>(() => {
    const q = this.compactBoardSearch().trim().toLowerCase();
    const list = this.boards();
    if (!q) return list;
    return list.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q) ||
        (b.description ?? '').toLowerCase().includes(q),
    );
  });

  readonly activeBoardFolders = computed<BoardFolderRef[]>(() => {
    const b = this.activeBoard();
    if (!b) return [];
    return this.boardFolders(b);
  });

  readonly visibleNotes = computed<QuickNoteView[]>(() => {
    const all = this.quickNotes();
    const limit = this.visibleLimit();
    return all.length > limit ? all.slice(all.length - limit) : all;
  });

  readonly hiddenOlderCount = computed(() =>
    Math.max(0, this.quickNotes().length - this.visibleNotes().length),
  );

  readonly firstNewNoteId = computed<string | null>(() => {
    const set = this.newNoteIds();
    if (!set.size) return null;
    return this.visibleNotes().find((n) => set.has(n.id))?.id ?? null;
  });

  readonly activeBoardNewCount = computed(() => this.newNoteIds().size);

  mobileSearchOpen = false;

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.menuOpen()) {
      this.menuOpen.set(false);
    }
    if (this.boardPickerOpen()) {
      this.boardPickerOpen.set(false);
    }
    if (this.sbAssignNoteId()) {
      this.sbAssignNoteId.set(null);
    }
  }

  toggleMenu(event: Event): void {
    event.stopPropagation();
    this.boardPickerOpen.set(false);
    this.menuOpen.update((v) => {
      const next = !v;
      if (next) perfMarkAction('ui.chatMenu', 'open');
      return next;
    });
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  toggleBoardPicker(event: Event): void {
    event.stopPropagation();
    this.menuOpen.set(false);
    this.boardPickerOpen.update((v) => {
      if (!v) {
        this.compactBoardSearch.set('');
        perfMarkAction('ui.boardPicker', 'open');
      }
      return !v;
    });
  }

  onCompactSearchInput(event: Event): void {
    this.compactBoardSearch.set((event.target as HTMLInputElement).value);
  }

  selectCompactBoard(slug: string): void {
    this.boardPickerOpen.set(false);
    this.selectBoard.emit(slug);
  }

  boardLogoUrl(board: BoardView): string | null {
    return resolveBoardLogoUrl(board, this.env.boardsApiBase(), this.env.mediaApiBase());
  }

  boardLogoIcon(board: BoardView): string {
    return resolveBoardLogoIcon(board);
  }

  boardAccent(board: BoardView): string {
    return resolveBoardAccent(board);
  }

  boardFolders(board: BoardView): BoardFolderRef[] {
    if (Array.isArray(board.folders) && board.folders.length > 0) return board.folders;
    if (board.folderId && board.folderName) {
      return [
        {
          id: board.folderId,
          name: board.folderName,
          icon: board.folderIcon || '📁',
          color: board.folderColor || '#7c3aed',
        },
      ];
    }
    return [];
  }

  constructor() {
    effect(
      () => {
        const board = this.activeBoard();
        const slug = board?.slug ?? '';
        const isQuests = isQuestsCapableBoard(board);
        if (slug && slug !== this.lastStageBoardSlug) {
          this.lastStageBoardSlug = slug;
          this.stageView.set(isQuests ? 'quests' : 'chat');
          if (isQuests) {
            queueMicrotask(() => {
              void this.quests.openBoard(slug);
            });
          }
        }
      },
      { allowSignalWrites: true },
    );

    effect(
      () => {
        const boardSlug = this.activeBoard()?.slug ?? '';
        const compactMode = this.compact();
        const view = this.stageView();
        const all = this.quickNotes();
        const newestId = all.length ? all[all.length - 1].id : '';
        const boardKey = `${boardSlug}:${compactMode}:${view}`;

        if (boardKey !== this.lastBoardKey) {
          this.lastBoardKey = boardKey;
          this.lastNewestNoteId = newestId;
          this.visibleLimit.set(this.INITIAL_VISIBLE_NOTES);
          if (all.length > 0 && view === 'chat') {
            setTimeout(() => this.scrollToBottom(), 0);
          }
          return;
        }

        if (this.expandingOlder) {
          this.expandingOlder = false;
          const el = this.feedScroller()?.nativeElement;
          if (el) {
            requestAnimationFrame(() => {
              el.scrollTop = this.prevScrollTop + (el.scrollHeight - this.prevScrollHeight);
            });
          }
          return;
        }

        if (newestId && newestId !== this.lastNewestNoteId) {
          const wasEmpty = !this.lastNewestNoteId;
          this.lastNewestNoteId = newestId;
          const el = this.feedScroller()?.nativeElement;
          const nearBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 140 : true;
          if (wasEmpty || nearBottom) {
            setTimeout(() => this.scrollToBottom(), 0);
          }
        }
      },
      { allowSignalWrites: true },
    );

    effect(
      () => {
        const targetId = this.updates.highlightedNoteId();
        if (!targetId) return;
        const all = this.quickNotes();
        const idx = all.findIndex((n) => n.id === targetId);
        if (idx >= 0) {
          const neededLimit = all.length - idx + 5;
          if (neededLimit > this.visibleLimit()) {
            this.visibleLimit.set(neededLimit);
          }
        }
        setTimeout(() => {
          const container = this.feedScroller()?.nativeElement;
          if (!container) return;
          const card = container.querySelector<HTMLElement>(`[data-note-id="${targetId}"]`);
          card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 80);
      },
      { allowSignalWrites: true },
    );

    this.unsubBack = this.mobile.registerPriorityBackHandler(() => {
      if (this.social.closeAllOverlays()) {
        return true;
      }
      if (this.sbAssignNoteId()) {
        this.sbAssignNoteId.set(null);
        return true;
      }
      if (this.simpleBoardCreatorOpen()) {
        this.simpleBoardCreatorOpen.set(false);
        return true;
      }
      if (this.confirmDeleteNoteId()) {
        this.confirmDeleteNoteId.set(null);
        return true;
      }
      if (this.menuOpen()) {
        this.menuOpen.set(false);
        return true;
      }
      if (this.boardPickerOpen()) {
        this.boardPickerOpen.set(false);
        return true;
      }
      if (this.geoDrawerOpen()) {
        this.geoDrawerOpen.set(false);
        return true;
      }
      if (this.editingNoteId()) {
        this.cancelEdit();
        return true;
      }
      if (this.mobileSearchOpen) {
        this.toggleMobileSearch();
        void this.mobile.dismissKeyboard();
        return true;
      }
      return false;
    }, 90);
  }

  ngOnDestroy(): void {
    this.unsubBack();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.sbAssignNoteId()) {
      this.sbAssignNoteId.set(null);
      return;
    }
    if (this.simpleBoardCreatorOpen()) {
      this.simpleBoardCreatorOpen.set(false);
      return;
    }
    if (this.confirmDeleteNoteId()) {
      this.confirmDeleteNoteId.set(null);
      return;
    }
    if (this.menuOpen()) {
      this.menuOpen.set(false);
      return;
    }
    if (this.boardPickerOpen()) {
      this.boardPickerOpen.set(false);
      return;
    }
    if (this.geoDrawerOpen()) {
      this.geoDrawerOpen.set(false);
      return;
    }
    if (this.editingNoteId()) {
      this.cancelEdit();
    }
  }

  @HostListener('document:paste', ['$event'])
  onDocumentPaste(event: ClipboardEvent): void {
    if (!this.activeBoard() || this.uploadingMedia()) return;
    const clipboard = event.clipboardData;
    if (!clipboard) return;

    const images: File[] = [];
    const items = clipboard.items ? Array.from(clipboard.items) : [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file && file.size > 0) images.push(this.normalizePastedImage(file));
      }
    }

    if (!images.length && clipboard.files?.length) {
      for (const file of Array.from(clipboard.files)) {
        if (file.type.startsWith('image/') && file.size > 0) {
          images.push(this.normalizePastedImage(file));
        }
      }
    }

    if (!images.length) return;
    event.preventDefault();
    if (this.editingNoteId()) {
      void this.uploadEditFiles(images);
      return;
    }
    this.uploadFiles.emit(images);
  }

  private normalizePastedImage(file: File): File {
    const ext = (file.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
    const name =
      file.name && file.name !== 'image.png'
        ? file.name
        : `screenshot-${Date.now()}.${ext}`;
    return new File([file], name, { type: file.type || 'image/png' });
  }

  shortHeroName(actor: BoardActor): string {
    return actor.name.replace(/\s*\(.*?\)\s*/g, '').trim() || actor.name;
  }

  isQuickTagSelected(tag: string): boolean {
    return this.selectedQuickTags().includes(tag);
  }

  isUrgentTag(tag: string): boolean {
    return ['bug', 'баг', 'urgent', 'critical'].includes(tag.toLowerCase());
  }

  startEdit(note: QuickNoteView): void {
    this.editingNoteId.set(note.id);
    this.editDraft.set(note.content);
    this.editActorId.set(note.actorId);
    this.editTags.set([...note.tags]);
    this.editTagInput.set('');
    this.editMedia.set(note.rawMedia.map((m) => ({ ...m })));
    this.editGeo.set(note.geo ? { ...note.geo } : null);
    this.editGeoOpen.set(false);
    this.confirmDeleteNoteId.set(null);
    void this.mobile.tapHaptic('light');
  }

  cancelEdit(): void {
    this.editingNoteId.set(null);
    this.editDraft.set('');
    this.editActorId.set(null);
    this.editTags.set([]);
    this.editTagInput.set('');
    this.editMedia.set([]);
    this.editGeo.set(null);
    this.editGeoOpen.set(false);
  }

  async captureEditGeo(forceFresh = true): Promise<void> {
    if (this.editLocatingGeo()) return;
    this.editLocatingGeo.set(true);
    try {
      const captured = await this.mobile.getCurrentLocation({ forceFresh });
      this.editGeo.set(captured);
      void this.mobile.tapHaptic('light');
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.editLocatingGeo.set(false);
    }
  }

  async uploadEditFiles(files: FileList | File[]): Promise<void> {
    if (this.uploadingEditMedia()) return;
    this.uploadingEditMedia.set(true);
    try {
      const uploaded = await this.store.uploadMediaFilesForEdit(files);
      if (uploaded.length) {
        this.editMedia.update((prev) => [...prev, ...uploaded].slice(0, 12));
      }
    } finally {
      this.uploadingEditMedia.set(false);
    }
  }

  onEditFileSelected(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    if (inputEl.files?.length) {
      void this.uploadEditFiles(inputEl.files);
      inputEl.value = '';
    }
  }

  removeEditMedia(index: number): void {
    this.editMedia.update((prev) => prev.filter((_, idx) => idx !== index));
  }

  toggleEditTag(tag: string): void {
    const clean = tag.trim().replace(/^#+/, '').toLowerCase();
    if (!clean) return;
    this.editTags.update((prev) =>
      prev.includes(clean) ? prev.filter((t) => t !== clean) : prev.length >= 12 ? prev : [...prev, clean],
    );
  }

  onEditTagInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      this.addEditTagFromInput();
    }
  }

  addEditTagFromInput(): void {
    const raw = this.editTagInput();
    const parts = raw
      .split(/[,\s]+/)
      .map((s) => s.trim().replace(/^#+/, '').toLowerCase())
      .filter(Boolean);
    if (parts.length) {
      this.editTags.update((prev) => {
        const next = new Set(prev);
        for (const p of parts) {
          if (next.size < 12) next.add(p);
        }
        return Array.from(next);
      });
    }
    this.editTagInput.set('');
  }

  onEditTagInput(event: Event): void {
    this.editTagInput.set((event.target as HTMLInputElement).value);
  }

  onEditActorSelect(event: Event): void {
    const val = (event.target as HTMLSelectElement).value;
    this.editActorId.set(val || null);
  }

  canSaveEdit(note: QuickNoteView): boolean {
    return Boolean(
      this.editDraft().trim() ||
        this.editMedia().length > 0 ||
        note.todoItems.length > 0 ||
        this.editGeo(),
    );
  }

  onEditInput(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    this.editDraft.set(el.value);
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 56), 240)}px`;
  }

  onEditKeydown(event: KeyboardEvent, noteId: string): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancelEdit();
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      this.commitEdit(noteId);
    }
  }

  commitEdit(noteId: string): void {
    this.addEditTagFromInput();
    const note = this.quickNotes().find((n) => n.id === noteId);
    const clean = this.editDraft().trim();
    const media = this.editMedia();
    const geo = this.editGeo();
    if (!clean && media.length === 0 && !(note?.todoItems?.length) && !geo) return;
    this.saveEdit.emit({
      noteId,
      content: clean,
      actorId: this.editActorId(),
      tags: this.editTags(),
      media,
      geo: geo
        ? {
            lat: geo.lat,
            lon: geo.lon,
            label: geo.label ?? null,
            country: geo.country ?? null,
          }
        : null,
    });
    this.cancelEdit();
  }

  onCopyBoardLink(board: BoardView): void {
    this.copyBoardLink.emit(board);
    this.linkCopied.set(true);
    setTimeout(() => this.linkCopied.set(false), 1800);
  }

  requestDeleteNote(noteId: string): void {
    this.confirmDeleteNoteId.set(noteId);
  }

  cancelDeleteNote(): void {
    this.confirmDeleteNoteId.set(null);
  }

  confirmDeleteNote(noteId: string): void {
    this.confirmDeleteNoteId.set(null);
    this.deleteNote.emit(noteId);
  }

  simpleBoardCount(tabId: string): number {
    return this.simpleBoardCounts().get(tabId) ?? 0;
  }

  toggleSbAssignMenu(noteId: string, event: Event): void {
    event.stopPropagation();
    this.sbAssignNoteId.update((cur) => (cur === noteId ? null : noteId));
  }

  isNoteInSimpleBoard(note: QuickNoteView, tabId: string): boolean {
    return note.simpleBoards.some((sb) => sb.id === tabId);
  }

  onNewSbTitleInput(event: Event): void {
    this.newSimpleBoardTitle.set((event.target as HTMLInputElement).value);
  }

  onNewSbIconInput(event: Event): void {
    this.newSimpleBoardIcon.set((event.target as HTMLInputElement).value.slice(0, 8));
  }

  submitNewSimpleBoard(): void {
    const title = this.newSimpleBoardTitle().trim();
    if (!title) return;
    this.createSimpleBoard.emit({ title, icon: this.newSimpleBoardIcon().trim() || '📋' });
    this.newSimpleBoardTitle.set('');
    this.simpleBoardCreatorOpen.set(false);
  }

  onAuthorAvatarClick(note: QuickNoteView): void {
    if (!note.actorId) return;
    perfMarkAction('ui.avatarClick', note.actorId);
    this.actorChange.emit(note.actorId);
  }

  openLightbox(url: string, caption?: string | null, thumbUrl?: string | null): void {
    this.openImage.emit({
      url,
      caption: caption?.trim() || 'Изображение',
      thumbUrl: thumbUrl ?? null,
    });
  }

  openExternal(url: string, event?: Event): void {
    event?.preventDefault();
    void this.mobile.openExternalUrl(url);
  }

  onComposerGeoButtonClick(): void {
    if (this.pendingGeo()) {
      this.geoDrawerOpen.update((v) => !v);
      void this.mobile.tapHaptic('light');
      return;
    }
    this.captureGeo.emit(false);
  }

  toggleGeoDrawer(): void {
    this.geoDrawerOpen.update((v) => !v);
    void this.mobile.tapHaptic('light');
  }

  onComposerSend(event: ChatSendEvent): void {
    this.geoDrawerOpen.set(false);
    this.send.emit(event);
  }

  onPendingGeoCleared(): void {
    this.geoDrawerOpen.set(false);
    this.clearGeo.emit();
  }

  geoShortLabel(geo: NoteGeoLocation): string {
    return formatGeoShortLabel(geo);
  }

  geoCoords(geo: NoteGeoLocation): string {
    return formatGeoCoords(geo, 4);
  }

  geoFullSummary(geo: NoteGeoLocation): string {
    return formatGeoFullSummary(geo);
  }

  geoMapUrl(geo: NoteGeoLocation): string {
    return buildGeoMapUrl(geo);
  }

  formatNoteTime(iso: string): string {
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return '';
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (sameDay) return `${hh}:${mm}`;
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}.${mo} ${hh}:${mm}`;
  }

  onBoardDropdownChange(event: Event): void {
    const slug = (event.target as HTMLSelectElement).value;
    if (slug) this.selectBoard.emit(slug);
  }

  onSearchInput(event: Event): void {
    this.messageSearchChange.emit((event.target as HTMLInputElement).value);
  }

  onFileSelected(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    if (inputEl.files?.length) {
      this.uploadFiles.emit(inputEl.files);
      inputEl.value = '';
    }
  }

  toggleMobileSearch(): void {
    this.mobileSearchOpen = !this.mobileSearchOpen;
    if (!this.mobileSearchOpen && this.messageSearch()) {
      this.messageSearchChange.emit('');
    }
  }

  isNewNote(noteId: string): boolean {
    return this.newNoteIds().has(noteId);
  }

  markActiveBoardRead(): void {
    const slug = this.activeBoard()?.slug;
    if (slug) {
      this.updates.markBoardSeen(slug);
    }
  }

  actorBadgeLetter(actor: BoardActor): string {
    return actor.name.trim().slice(0, 1).toUpperCase() || '★';
  }

  setStageView(view: 'quests' | 'chat'): void {
    this.stageView.set(view);
    perfMarkAction('ui.stageView', view);
    if (view === 'quests') {
      const slug = this.activeBoard()?.slug;
      if (slug) {
        void this.quests.openBoard(slug);
      }
    }
  }

  onFeedScroll(): void {
    const el = this.feedScroller()?.nativeElement;
    if (!el || el.scrollTop > 120) return;
    if (this.hiddenOlderCount() > 0 || (this.hasMoreNotes() && !this.loadingOlderNotes())) {
      this.revealOrLoadOlder();
    }
  }

  revealOrLoadOlder(): void {
    const el = this.feedScroller()?.nativeElement;
    if (el) {
      this.prevScrollHeight = el.scrollHeight;
      this.prevScrollTop = el.scrollTop;
    }
    if (this.hiddenOlderCount() > 0) {
      this.expandingOlder = true;
      this.visibleLimit.update((v) => v + this.VISIBLE_NOTES_STEP);
      perfMarkAction('ui.scrollReveal', `limit=${this.visibleLimit()}`);
      if (el) {
        requestAnimationFrame(() => {
          this.expandingOlder = false;
          el.scrollTop = this.prevScrollTop + (el.scrollHeight - this.prevScrollHeight);
        });
      }
      return;
    }
    if (this.hasMoreNotes() && !this.loadingOlderNotes()) {
      this.expandingOlder = true;
      perfMarkAction('ui.scrollReveal', 'fetch-older');
      this.loadOlderNotes.emit();
    }
  }

  private scrollToBottom(): void {
    const el = this.feedScroller()?.nativeElement;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }
}
