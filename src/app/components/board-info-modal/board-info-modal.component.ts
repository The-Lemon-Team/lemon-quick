import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  BOARD_FOLDER_COLOR_PRESETS,
  BOARD_LOGO_ICON_PRESETS,
  BoardFolderRef,
  BoardFolderView,
  BoardPrivacy,
  BoardView,
  UpdateBoardInput,
} from '@lemon/boards-sdk';
import { ActorAvatarComponent } from '@lemon/universe-ui';
import {
  resolveBoardAccent,
  resolveBoardLogoIcon,
  resolveBoardLogoUrl,
} from '../../core/board-logo.utils';
import { LightboxImage, QuickNoteView } from '../../core/chat-types';
import { getBoardFolderIds } from '../../core/chat-workspace.store';
import { EnvironmentService } from '../../core/environment.service';

interface CategoryStat {
  style: string;
  icon: string;
  label: string;
  count: number;
}

interface ParticipantStat {
  key: string;
  name: string;
  avatar: string | null;
  imageUrl: string | null;
  meta: string | null;
  count: number;
}

interface PhotoItem {
  id: string;
  thumbUrl: string;
  fullUrl: string;
  caption: string;
}

@Component({
  selector: 'app-board-info-modal',
  standalone: true,
  imports: [ActorAvatarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './board-info-modal.component.html',
})
export class BoardInfoModalComponent implements OnInit {
  private readonly env = inject(EnvironmentService);

  readonly logoIconPresets = BOARD_LOGO_ICON_PRESETS;
  readonly logoColorPresets = BOARD_FOLDER_COLOR_PRESETS;

  readonly board = input.required<BoardView>();
  readonly notes = input<QuickNoteView[]>([]);
  readonly folders = input<BoardFolderView[]>([]);
  readonly saving = input(false);
  readonly uploadingLogo = input(false);

  readonly close = output<void>();
  readonly copyLink = output<BoardView>();
  readonly saveBoard = output<{ slug: string; patch: UpdateBoardInput }>();
  readonly uploadLogo = output<{ slug: string; file: File }>();
  readonly assignFolder = output<{ board: BoardView; folderId: string | null }>();
  readonly openPhoto = output<LightboxImage>();
  readonly filterByTag = output<string>();

  readonly draftTitle = signal('');
  readonly draftDescription = signal('');
  readonly draftPrivacy = signal<BoardPrivacy>('PRIVATE');
  readonly draftAllowAgents = signal(true);
  readonly draftIcon = signal<string>('');
  readonly draftLogoUrl = signal<string | null>(null);
  readonly draftAccent = signal<string>('#7c3aed');
  readonly boardWebUrl = computed(() => {
    const b = this.board();
    const base = this.env.boardsWebBase().replace(/\/+$/, '');
    return `${base}/boards/${encodeURIComponent(b.slug)}`;
  });

  readonly editMode = signal(false);

  private syncedSlug = '';
  private syncedLogoUrl: string | null = null;

  constructor() {
    effect(
      () => {
        this.syncIfChanged();
      },
      { allowSignalWrites: true },
    );
  }

  ngOnInit(): void {
    this.syncIfChanged();
  }

  private syncIfChanged(): void {
    const b = this.board();
    const serverLogoUrl = b.style?.logoUrl ?? null;
    if (b.slug !== this.syncedSlug) {
      this.syncedSlug = b.slug;
      this.syncedLogoUrl = serverLogoUrl;
      this.syncFromBoard(b);
      this.editMode.set(false);
    } else if (serverLogoUrl !== this.syncedLogoUrl) {
      this.syncedLogoUrl = serverLogoUrl;
      this.draftLogoUrl.set(serverLogoUrl);
    }
  }

  readonly stats = computed(() => {
    const list = this.notes();
    const b = this.board();
    let pinned = 0;
    let todoNotes = 0;
    let todoItemsTotal = 0;
    let todoItemsDone = 0;
    let photosCount = 0;

    for (const note of list) {
      if (note.pinned) pinned += 1;
      if (note.style === 'TODO' || note.todoItems.length > 0) todoNotes += 1;
      todoItemsTotal += note.todoItems.length;
      todoItemsDone += note.todoCompletedCount;
      for (const m of note.media) {
        if (m.kind === 'IMAGE') photosCount += 1;
      }
    }

    return {
      totalMessages: Math.max(b.notesCount, list.length),
      loadedMessages: list.length,
      pinned,
      todoNotes,
      todoItemsTotal,
      todoItemsDone,
      photosCount,
    };
  });

  readonly categories = computed<CategoryStat[]>(() => {
    const counts = new Map<string, number>();
    for (const note of this.notes()) {
      const key = note.style || 'MESSAGE';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const meta: Record<string, { icon: string; label: string }> = {
      MESSAGE: { icon: '💬', label: 'Сообщения' },
      TODO: { icon: '☑️', label: 'Чек-листы' },
      PHOTO: { icon: '📷', label: 'Фото' },
      IDEA: { icon: '💡', label: 'Идеи' },
      STICKY: { icon: '📝', label: 'Стикеры' },
      CLUSTER: { icon: '🧩', label: 'Кластеры' },
      CALENDAR: { icon: '📅', label: 'Календарь' },
      VIDEO: { icon: '🎬', label: 'Видео' },
      AUDIO: { icon: '🎵', label: 'Аудио' },
    };

    return Array.from(counts.entries())
      .map(([style, count]) => ({
        style,
        icon: meta[style]?.icon ?? '📄',
        label: meta[style]?.label ?? style,
        count,
      }))
      .sort((a, b) => b.count - a.count);
  });

  readonly topTags = computed(() => {
    const counts = new Map<string, number>();
    for (const note of this.notes()) {
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  });

  readonly participants = computed<ParticipantStat[]>(() => {
    const map = new Map<string, ParticipantStat>();
    for (const note of this.notes()) {
      const key = note.actorId || note.actorName;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.imageUrl && note.actorImageUrl) existing.imageUrl = note.actorImageUrl;
        if (!existing.avatar && note.actorAvatar) existing.avatar = note.actorAvatar;
      } else {
        map.set(key, {
          key,
          name: note.actorName,
          avatar: note.actorAvatar,
          imageUrl: note.actorImageUrl,
          meta: note.meta,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  });

  readonly photos = computed<PhotoItem[]>(() => {
    const items: PhotoItem[] = [];
    const reversed = [...this.notes()].reverse();
    for (const note of reversed) {
      for (const m of note.media) {
        if (m.kind === 'IMAGE') {
          items.push({
            id: m.id,
            thumbUrl: m.thumbUrl,
            fullUrl: m.fullUrl,
            caption: m.caption || m.filename || note.actorName,
          });
        }
      }
    }
    return items;
  });

  readonly previewLogoUrl = computed(() => {
    const b = this.board();
    if (this.editMode()) {
      const url = this.draftLogoUrl();
      if (!url) return null;
      return resolveBoardLogoUrl(
        { ...b, style: { ...b.style, logoUrl: url } },
        this.env.boardsApiBase(),
        this.env.mediaApiBase(),
      );
    }
    return resolveBoardLogoUrl(b, this.env.boardsApiBase(), this.env.mediaApiBase());
  });

  readonly previewAccent = computed(() =>
    this.editMode() ? this.draftAccent() : resolveBoardAccent(this.board()),
  );

  readonly previewIcon = computed(() => {
    if (this.editMode()) {
      return this.draftIcon().trim() || resolveBoardLogoIcon({ ...this.board(), style: { ...this.board().style, icon: null } });
    }
    return resolveBoardLogoIcon(this.board());
  });

  readonly hasChanges = computed(() => {
    const b = this.board();
    return (
      this.draftTitle().trim() !== b.title ||
      this.draftDescription().trim() !== (b.description ?? '').trim() ||
      this.draftPrivacy() !== b.privacy ||
      this.draftAllowAgents() !== b.allowAgents ||
      this.draftIcon().trim() !== (b.style?.icon ?? '').trim() ||
      (this.draftLogoUrl() ?? null) !== (b.style?.logoUrl ?? null) ||
      this.draftAccent() !== resolveBoardAccent(b)
    );
  });

  readonly boardFolderIds = computed(() => getBoardFolderIds(this.board()));

  readonly assignedFolders = computed<BoardFolderRef[]>(() => {
    const b = this.board();
    if (Array.isArray(b.folders) && b.folders.length > 0) return b.folders;
    const all = this.folders();
    return this.boardFolderIds()
      .map((id) => all.find((f) => f.id === id))
      .filter((f): f is BoardFolderView => Boolean(f))
      .map((f) => ({ id: f.id, name: f.name, icon: f.icon, color: f.color }));
  });

  isInFolder(folderId: string): boolean {
    return this.boardFolderIds().includes(folderId);
  }

  boardIcon(board: BoardView): string {
    return resolveBoardLogoIcon(board);
  }

  boardModeLabel(board: BoardView): string {
    switch (board.boardMode) {
      case 'HORIZONTAL_TIMELINE':
        return 'Земля';
      case 'VERTICAL_TIMELINE':
        return 'Воздух';
      case 'DIARY':
        return 'Дневник';
      case 'DESKTOP':
        return 'Рабочий стол';
      default:
        return 'Доска';
    }
  }

  toggleEdit(): void {
    if (!this.editMode()) {
      this.syncFromBoard(this.board());
      this.editMode.set(true);
    } else {
      this.editMode.set(false);
    }
  }

  onTitleInput(event: Event): void {
    this.draftTitle.set((event.target as HTMLInputElement).value);
  }

  onDescInput(event: Event): void {
    this.draftDescription.set((event.target as HTMLTextAreaElement).value);
  }

  onIconInput(event: Event): void {
    this.draftIcon.set((event.target as HTMLInputElement).value.slice(0, 8));
  }

  onLogoFileChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.uploadingLogo()) return;
    this.uploadLogo.emit({ slug: this.board().slug, file });
  }

  clearPhotoLogo(): void {
    this.draftLogoUrl.set(null);
    if (!this.editMode()) {
      const b = this.board();
      this.saveBoard.emit({
        slug: b.slug,
        patch: { style: { ...b.style, logoUrl: null } },
      });
    }
  }

  submitSave(): void {
    const b = this.board();
    const title = this.draftTitle().trim();
    if (!title || this.saving()) return;
    this.saveBoard.emit({
      slug: b.slug,
      patch: {
        title,
        description: this.draftDescription().trim(),
        privacy: this.draftPrivacy(),
        allowAgents: this.draftAllowAgents(),
        style: {
          ...b.style,
          icon: this.draftIcon().trim() || null,
          logoUrl: this.draftLogoUrl() || null,
          accent: this.draftAccent(),
        },
      },
    });
    this.editMode.set(false);
  }

  pickFolder(folderId: string | null): void {
    this.assignFolder.emit({ board: this.board(), folderId });
  }

  onTagClick(tag: string): void {
    this.filterByTag.emit(tag);
    this.close.emit();
  }

  private syncFromBoard(b: BoardView): void {
    this.draftTitle.set(b.title);
    this.draftDescription.set(b.description ?? '');
    this.draftPrivacy.set(b.privacy);
    this.draftAllowAgents.set(b.allowAgents);
    this.draftIcon.set(b.style?.icon ?? '');
    this.draftLogoUrl.set(b.style?.logoUrl ?? null);
    this.draftAccent.set(resolveBoardAccent(b));
  }
}
