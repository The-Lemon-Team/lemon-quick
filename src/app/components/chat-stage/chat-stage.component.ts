import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  input,
  output,
  viewChild,
} from '@angular/core';
import { BoardActor, BoardView } from '@lemon/boards-sdk';
import {
  ActorAvatarComponent,
  ChatComposerActor,
  ChatComposerComponent,
  ChatFeedComponent,
  ChatMessage,
  ChatSendEvent,
} from '@lemon/universe-ui';
import { ChatThemeKind } from '../../core/theme-mode.service';

@Component({
  selector: 'app-chat-stage',
  standalone: true,
  imports: [ActorAvatarComponent, ChatFeedComponent, ChatComposerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './chat-stage.component.html',
})
export class ChatStageComponent {
  private readonly feedScroller = viewChild<ElementRef<HTMLDivElement>>('feedScroller');

  readonly boards = input<BoardView[]>([]);
  readonly activeBoard = input<BoardView | null>(null);
  readonly messages = input<ChatMessage[]>([]);
  readonly actors = input<ChatComposerActor[]>([]);
  readonly quickActors = input<BoardActor[]>([]);
  readonly selectedActorId = input<string | null>(null);
  readonly loading = input(false);
  readonly sending = input(false);
  readonly messageSearch = input('');
  readonly pinnedOnly = input(false);
  readonly pinnedCount = input(0);
  readonly activeTag = input<string | null>(null);

  readonly theme = input<ChatThemeKind>('cosmic');
  readonly compact = input(false);
  readonly tubeOpen = input(true);
  readonly alwaysOnTop = input(false);
  readonly mobileMode = input(false);
  readonly pendingMedia = input<ReadonlyArray<{ id?: string; previewUrl: string; filename?: string | null }>>([]);
  readonly uploadingMedia = input(false);

  readonly selectBoard = output<string>();
  readonly send = output<ChatSendEvent>();
  readonly actorChange = output<string | null>();
  readonly pinMessage = output<ChatMessage>();
  readonly tagClick = output<string>();
  readonly clearTag = output<void>();
  readonly messageSearchChange = output<string>();
  readonly togglePinnedOnly = output<void>();
  readonly refresh = output<void>();
  readonly toggleTheme = output<void>();
  readonly toggleCompact = output<void>();
  readonly toggleTube = output<void>();
  readonly toggleAlwaysOnTop = output<void>();
  readonly backToBoards = output<void>();
  readonly uploadFiles = output<FileList>();
  readonly removeMedia = output<number>();

  private lastScrollKey = '';
  mobileSearchOpen = false;

  constructor() {
    effect(() => {
      const boardSlug = this.activeBoard()?.slug ?? '';
      const count = this.messages().length;
      const compactMode = this.compact();
      const key = `${boardSlug}:${count}:${compactMode}`;
      if (count > 0 && key !== this.lastScrollKey) {
        this.lastScrollKey = key;
        setTimeout(() => this.scrollToBottom(), 0);
      }
    });
  }

  shortHeroName(actor: BoardActor): string {
    return actor.name.replace(/\s*\(.*?\)\s*/g, '').trim() || actor.name;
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
