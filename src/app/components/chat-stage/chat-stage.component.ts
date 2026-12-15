import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { BoardActor, BoardView } from '@lemon/boards-sdk';
import {
  ActorAvatarComponent,
  ChatComposerActor,
  ChatComposerComponent,
  ChatSendEvent,
} from '@lemon/universe-ui';
import { ThemeMode, ThemePaletteId } from '@lemon/themes';
import {
  LightboxImage,
  QUICK_TAG_PRESETS,
  QuickNoteView,
} from '../../core/chat-types';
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
  readonly uploadFiles = output<FileList>();
  readonly removeMedia = output<number>();

  readonly editingNoteId = signal<string | null>(null);
  readonly editDraft = signal('');
  readonly lightboxImage = signal<LightboxImage | null>(null);

  private lastScrollKey = '';
  mobileSearchOpen = false;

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
      if (this.lightboxImage()) {
        this.closeLightbox();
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
    });
  }

  ngOnDestroy(): void {
    this.mobile.registerBackHandler(() => false);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.lightboxImage()) {
      this.closeLightbox();
      return;
    }
    if (this.editingNoteId()) {
      this.cancelEdit();
    }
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
    this.editDraft.set((event.target as HTMLTextAreaElement).value);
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
    this.lightboxImage.set({
      url,
      caption: caption?.trim() || 'Изображение',
    });
    void this.mobile.tapHaptic('light');
  }

  closeLightbox(): void {
    this.lightboxImage.set(null);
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
