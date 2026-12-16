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
  BOARD_FOLDER_ICON_PRESETS,
  BoardFolderView,
  BoardView,
  CreateBoardFolderInput,
  UpdateBoardFolderInput,
} from '@lemon/boards-sdk';
import {
  resolveBoardAccent,
  resolveBoardLogoIcon,
  resolveBoardLogoUrl,
} from '../../core/board-logo.utils';
import { getBoardFolderIds } from '../../core/chat-workspace.store';
import { EnvironmentService } from '../../core/environment.service';

type ManagerView = 'list' | 'edit' | 'pick_boards';
type PickerFilter = 'all' | 'uncategorized';

@Component({
  selector: 'app-folders-manager-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folders-manager-modal.component.html',
})
export class FoldersManagerModalComponent implements OnInit {
  private readonly env = inject(EnvironmentService);

  readonly folders = input<BoardFolderView[]>([]);
  readonly boards = input<BoardView[]>([]);
  readonly folderCounts = input<ReadonlyMap<string, number>>(new Map());
  readonly initialFolderId = input<string | null>(null);
  readonly saving = input(false);

  readonly close = output<void>();
  readonly createFolder = output<{
    input: CreateBoardFolderInput;
    addSlugs: string[];
  }>();
  readonly saveFolder = output<{
    id: string;
    patch: UpdateBoardFolderInput | null;
    addSlugs: string[];
    removeSlugs: string[];
  }>();
  readonly deleteFolder = output<BoardFolderView>();

  readonly iconPresets = BOARD_FOLDER_ICON_PRESETS;
  readonly colorPresets = BOARD_FOLDER_COLOR_PRESETS;

  readonly view = signal<ManagerView>('list');
  readonly editingFolderId = signal<string | null>(null);
  readonly draftName = signal('');
  readonly draftIcon = signal('📁');
  readonly draftColor = signal('#7c3aed');
  readonly appearanceOpen = signal(false);

  readonly selectedSlugs = signal<Set<string>>(new Set());
  readonly pickerSearch = signal('');
  readonly pickerFilter = signal<PickerFilter>('all');

  private initialized = false;

  constructor() {
    effect(
      () => {
        if (!this.initialized) {
          this.initFromInitialFolder();
        }
      },
      { allowSignalWrites: true },
    );
  }

  ngOnInit(): void {
    if (!this.initialized) {
      this.initFromInitialFolder();
    }
  }

  private initFromInitialFolder(): void {
    this.initialized = true;
    const initId = this.initialFolderId();
    if (initId) {
      const target = this.folders().find((f) => f.id === initId);
      if (target) {
        this.openEdit(target);
        return;
      }
    }
    this.view.set('list');
  }

  folderBoardCount(folderId: string): number {
    return this.folderCounts().get(folderId) ?? 0;
  }

  openCreate(): void {
    this.editingFolderId.set(null);
    this.draftName.set('');
    this.draftIcon.set('📁');
    this.draftColor.set('#7c3aed');
    this.appearanceOpen.set(true);
    this.selectedSlugs.set(new Set());
    this.pickerSearch.set('');
    this.pickerFilter.set('all');
    this.view.set('edit');
  }

  openEdit(folder: BoardFolderView): void {
    this.editingFolderId.set(folder.id);
    this.draftName.set(folder.name);
    this.draftIcon.set(folder.icon || '📁');
    this.draftColor.set(folder.color || '#7c3aed');
    this.appearanceOpen.set(false);
    this.pickerSearch.set('');
    this.pickerFilter.set('all');
    const initial = new Set(
      this.boards()
        .filter((b) => getBoardFolderIds(b).includes(folder.id))
        .map((b) => b.slug),
    );
    this.selectedSlugs.set(initial);
    this.view.set('edit');
  }

  backToList(): void {
    this.editingFolderId.set(null);
    this.appearanceOpen.set(false);
    this.view.set('list');
  }

  readonly includedBoards = computed<BoardView[]>(() => {
    const selected = this.selectedSlugs();
    return this.boards().filter((b) => selected.has(b.slug));
  });

  readonly pickerBoards = computed<BoardView[]>(() => {
    const q = this.pickerSearch().trim().toLowerCase();
    const filter = this.pickerFilter();
    return this.boards().filter((b) => {
      if (filter === 'uncategorized' && getBoardFolderIds(b).length > 0) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q) ||
        (b.description ?? '').toLowerCase().includes(q)
      );
    });
  });

  readonly editingFolder = computed<BoardFolderView | null>(() => {
    const id = this.editingFolderId();
    if (!id) return null;
    return this.folders().find((f) => f.id === id) ?? null;
  });

  readonly canSaveEdit = computed(() => {
    if (this.saving()) return false;
    return this.draftName().trim().length > 0;
  });

  onNameInput(event: Event): void {
    this.draftName.set((event.target as HTMLInputElement).value);
  }

  onPickerSearchInput(event: Event): void {
    this.pickerSearch.set((event.target as HTMLInputElement).value);
  }

  isBoardSelected(slug: string): boolean {
    return this.selectedSlugs().has(slug);
  }

  toggleBoardSelection(slug: string): void {
    this.selectedSlugs.update((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  removeBoardFromDraft(slug: string): void {
    this.selectedSlugs.update((prev) => {
      const next = new Set(prev);
      next.delete(slug);
      return next;
    });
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

  submitEdit(): void {
    const name = this.draftName().trim();
    if (!name || this.saving()) return;

    const editId = this.editingFolderId();
    const selected = this.selectedSlugs();

    if (!editId) {
      this.createFolder.emit({
        input: {
          name,
          icon: this.draftIcon(),
          color: this.draftColor(),
        },
        addSlugs: Array.from(selected),
      });
      this.view.set('list');
      return;
    }

    const original = this.editingFolder();
    const addSlugs: string[] = [];
    const removeSlugs: string[] = [];
    for (const b of this.boards()) {
      const wasIn = getBoardFolderIds(b).includes(editId);
      const isNowIn = selected.has(b.slug);
      if (!wasIn && isNowIn) addSlugs.push(b.slug);
      if (wasIn && !isNowIn) removeSlugs.push(b.slug);
    }

    const patch: UpdateBoardFolderInput | null =
      !original ||
      name !== original.name ||
      this.draftIcon() !== original.icon ||
      this.draftColor() !== original.color
        ? {
            name,
            icon: this.draftIcon(),
            color: this.draftColor(),
          }
        : null;

    this.saveFolder.emit({
      id: editId,
      patch,
      addSlugs,
      removeSlugs,
    });
    this.view.set('list');
  }

  onDeleteFromList(event: Event, folder: BoardFolderView): void {
    event.stopPropagation();
    this.deleteFolder.emit(folder);
  }

  onDeleteCurrent(): void {
    const f = this.editingFolder();
    if (!f) return;
    this.deleteFolder.emit(f);
    this.backToList();
  }
}
