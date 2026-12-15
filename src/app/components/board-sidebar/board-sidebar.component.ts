import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import {
  BOARD_FOLDER_COLOR_PRESETS,
  BOARD_FOLDER_ICON_PRESETS,
  BoardFolderView,
  BoardView,
  CreateBoardFolderInput,
  UpdateBoardFolderInput,
} from '@lemon/boards-sdk';
import { ThemeMode, ThemePaletteId } from '@lemon/themes';
import { BoardFolderFilter, ServerEnvKey, ServerEnvOption } from '../../core/chat-types';

@Component({
  selector: 'app-board-sidebar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './board-sidebar.component.html',
})
export class BoardSidebarComponent {
  readonly boards = input<BoardView[]>([]);
  readonly totalBoardsCount = input(0);
  readonly folders = input<BoardFolderView[]>([]);
  readonly folderCounts = input<ReadonlyMap<string, number>>(new Map());
  readonly uncategorizedCount = input(0);
  readonly selectedFolderId = input<BoardFolderFilter>('ALL');
  readonly savingFolder = input(false);

  readonly activeSlug = input<string | null>(null);
  readonly search = input('');
  readonly favoritesOnly = input(false);
  readonly loading = input(false);
  readonly envKey = input<ServerEnvKey>('proxy');
  readonly envOptions = input<readonly ServerEnvOption[]>([]);
  readonly mobileMode = input(false);
  readonly palette = input<ThemePaletteId>('atom');
  readonly themeMode = input<ThemeMode>('dark');

  readonly selectBoard = output<string>();
  readonly toggleFavorite = output<BoardView>();
  readonly searchChange = output<string>();
  readonly favoritesOnlyToggle = output<void>();
  readonly envChange = output<ServerEnvKey>();
  readonly reload = output<void>();
  readonly togglePalette = output<void>();
  readonly toggleThemeMode = output<void>();

  readonly selectFolder = output<BoardFolderFilter>();
  readonly createFolder = output<CreateBoardFolderInput>();
  readonly updateFolder = output<{ id: string; patch: UpdateBoardFolderInput }>();
  readonly deleteFolder = output<BoardFolderView>();
  readonly assignBoardFolder = output<{ board: BoardView; folderId: string | null }>();

  readonly folderIconPresets = BOARD_FOLDER_ICON_PRESETS;
  readonly folderColorPresets = BOARD_FOLDER_COLOR_PRESETS;

  readonly folderEditorOpen = signal(false);
  readonly editingFolderId = signal<string | null>(null);
  readonly folderDraftName = signal('');
  readonly folderDraftIcon = signal('📁');
  readonly folderDraftColor = signal('#7c3aed');

  /** Board slug whose inline folder-assignment picker is currently expanded. */
  readonly assigningBoardSlug = signal<string | null>(null);

  readonly selectedFolder = computed(() => {
    const id = this.selectedFolderId();
    if (id === 'ALL' || id === '__none__') return null;
    return this.folders().find((f) => f.id === id) ?? null;
  });

  boardIcon(board: BoardView): string {
    const title = board.title.trim();
    const first = Array.from(title)[0] ?? '';
    if (first && /\p{Extended_Pictographic}/u.test(first)) return first;
    switch (board.boardMode) {
      case 'HORIZONTAL_TIMELINE':
        return '🌍';
      case 'VERTICAL_TIMELINE':
        return '💨';
      case 'DIARY':
        return '📓';
      case 'DESKTOP':
        return '🖥️';
      default:
        return '🧩';
    }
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
        return 'Стол';
      default:
        return 'Доска';
    }
  }

  boardAccent(board: BoardView): string {
    if (board.style?.accent && board.style.accent.startsWith('#')) return board.style.accent;
    switch (board.boardMode) {
      case 'HORIZONTAL_TIMELINE':
        return '#38bdf8';
      case 'VERTICAL_TIMELINE':
        return '#a78bfa';
      case 'DIARY':
        return '#fb923c';
      default:
        return '#7c3aed';
    }
  }

  folderCount(folderId: string): number {
    return this.folderCounts().get(folderId) ?? 0;
  }

  onSearchInput(event: Event): void {
    this.searchChange.emit((event.target as HTMLInputElement).value);
  }

  onEnvSelect(event: Event): void {
    this.envChange.emit((event.target as HTMLSelectElement).value as ServerEnvKey);
  }

  onFavoriteClick(event: Event, board: BoardView): void {
    event.stopPropagation();
    this.toggleFavorite.emit(board);
  }

  toggleAssignPicker(event: Event, slug: string): void {
    event.stopPropagation();
    this.assigningBoardSlug.update((curr) => (curr === slug ? null : slug));
  }

  pickBoardFolder(event: Event, board: BoardView, folderId: string | null): void {
    event.stopPropagation();
    this.assignBoardFolder.emit({ board, folderId });
    this.assigningBoardSlug.set(null);
  }

  openCreateFolder(): void {
    this.editingFolderId.set(null);
    this.folderDraftName.set('');
    this.folderDraftIcon.set('📁');
    this.folderDraftColor.set('#7c3aed');
    this.folderEditorOpen.set(true);
  }

  openEditFolder(folder: BoardFolderView): void {
    this.editingFolderId.set(folder.id);
    this.folderDraftName.set(folder.name);
    this.folderDraftIcon.set(folder.icon || '📁');
    this.folderDraftColor.set(folder.color || '#7c3aed');
    this.folderEditorOpen.set(true);
  }

  closeFolderEditor(): void {
    this.folderEditorOpen.set(false);
    this.editingFolderId.set(null);
  }

  onFolderNameInput(event: Event): void {
    this.folderDraftName.set((event.target as HTMLInputElement).value);
  }

  submitFolder(): void {
    const name = this.folderDraftName().trim();
    if (!name || this.savingFolder()) return;
    const editId = this.editingFolderId();
    if (editId) {
      this.updateFolder.emit({
        id: editId,
        patch: {
          name,
          icon: this.folderDraftIcon(),
          color: this.folderDraftColor(),
        },
      });
    } else {
      this.createFolder.emit({
        name,
        icon: this.folderDraftIcon(),
        color: this.folderDraftColor(),
      });
    }
    this.closeFolderEditor();
  }

  onDeleteFolder(folder: BoardFolderView): void {
    this.deleteFolder.emit(folder);
    if (this.editingFolderId() === folder.id) {
      this.closeFolderEditor();
    }
  }
}
