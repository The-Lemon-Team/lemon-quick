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
import { BoardActor, BoardFolderRef, BoardView } from '@lemon/boards-sdk';
import {
  ActorAvatarComponent,
  ChatComposerActor,
  ChatComposerComponent,
  ChatSendEvent,
} from '@lemon/universe-ui';
import { ThemeMode, ThemePaletteId } from '@lemon/themes';
import {
  resolveBoardAccent,
  resolveBoardLogoIcon,
  resolveBoardLogoUrl,
} from '../../core/board-logo.utils';
import {
  LightboxImage,
  QUICK_TAG_PRESETS,
  QuickNoteView,
} from '../../core/chat-types';
import { EnvironmentService } from '../../core/environment.service';
import { MobileBridgeService } from '../../core/mobile-bridge.service';

@Component({
  selector: 'app-chat-stage',
  standalone: true,
  imports: [ActorAvatarComponent, ChatComposerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './chat-stage.component.html',
})
export class ChatStageComponent implements OnDestroy {
  private readonly feedScroller = viewChild<ElementRef<HTMLDivElement>>('feedScroller');
  private readonly env = inject(EnvironmentService);
  private readonly mobile = inject(MobileBridgeService);

  readonly quickTagPresets = QUICK_TAG_PRESETS;

  readonly boards = input<BoardView[]>([]);
  readonly activeBoard = input<BoardView | null>(null);
  readonly quickNotes = input<QuickNoteView[]>([]);
  readonly actors = input<ChatComposerActor[]>([]);
  readonly quickActors = input<BoardActor[]>([]);
  readonly selectedActorId = input<string | null>(null);
  readonly loading = input(false);
  readonly sending = input(false);
  readonly savingEditId = input<string | null>(null);
  readonly messageSearch = input('');
  readonly pinnedOnly = input(false);
  readonly pinnedCount = input(0);
  readonly activeTag = input<string | null>(null);
  readonly selectedQuickTags = input<string[]>([]);
  readonly todoMode = input(false);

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

  readonly selectBoard = output<string>();
  readonly send = output<ChatSendEvent>();
  readonly actorChange = output<string | null>();
  readonly pinNoteById = output<{ noteId: string; pinned: boolean }>();
  readonly saveEdit = output<{ noteId: string; content: string }>();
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
  readonly openImage = output<LightboxImage>();
  readonly openBoardInfo = output<void>();
  readonly openAppSettings = output<void>();

  readonly editingNoteId = signal<string | null>(null);
  readonly editDraft = signal('');
  readonly menuOpen = signal(false);
  readonly boardPickerOpen = signal(false);
  readonly compactBoardSearch = signal('');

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

  private lastScrollKey = '';
  mobileSearchOpen = false;

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.menuOpen()) {
      this.menuOpen.set(false);
    }
    if (this.boardPickerOpen()) {
      this.boardPickerOpen.set(false);
    }
  }

  toggleMenu(event: Event): void {
    event.stopPropagation();
    this.boardPickerOpen.set(false);
    this.menuOpen.update((v) => !v);
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  toggleBoardPicker(event: Event): void {
    event.stopPropagation();
    this.menuOpen.set(false);
    this.boardPickerOpen.update((v) => {
      if (!v) this.compactBoardSearch.set('');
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
    effect(() => {
      const boardSlug = this.activeBoard()?.slug ?? '';
      const count = this.quickNotes().length;
      const compactMode = this.compact();
      const key = `${boardSlug}:${count}:${compactMode}`;
      if (count > 0 && key !== this.lastScrollKey) {
        this.lastScrollKey = key;
        setTimeout(() => this.scrollToBottom(), 0);
      }
    });

    this.mobile.registerBackHandler(() => {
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
    });
  }

  ngOnDestroy(): void {
    this.mobile.registerBackHandler(() => false);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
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
    void this.mobile.tapHaptic('light');
  }

  cancelEdit(): void {
    this.editingNoteId.set(null);
    this.editDraft.set('');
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
    const clean = this.editDraft().trim();
    if (!clean) return;
    this.saveEdit.emit({ noteId, content: clean });
    this.editingNoteId.set(null);
    this.editDraft.set('');
  }

  openLightbox(url: string, caption?: string | null): void {
    this.openImage.emit({
      url,
      caption: caption?.trim() || 'Изображение',
    });
  }

  openExternal(url: string, event?: Event): void {
    event?.preventDefault();
    void this.mobile.openExternalUrl(url);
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

  actorBadgeLetter(actor: BoardActor): string {
    return actor.name.trim().slice(0, 1).toUpperCase() || '★';
  }

  private scrollToBottom(): void {
    const el = this.feedScroller()?.nativeElement;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }
}
