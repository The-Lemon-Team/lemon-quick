import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import {
  BOARD_FOLDER_COLOR_PRESETS,
  BOARD_FOLDER_ICON_PRESETS,
  BoardFolderRef,
  BoardFolderView,
  BoardView,
  UpdateBoardFolderInput,
} from '@lemon/boards-sdk';
import { getBoardFolderIds } from '../../core/chat-workspace.store';

type BoardFilterTab = 'all' | 'in_folder' | 'uncategorized';

@Component({
  selector: 'app-folder-edit-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folder-edit-modal.component.html',
})
export class FolderEditModalComponent implements OnInit {
  readonly folder = input.required<BoardFolderView>();
  readonly boards = input<BoardView[]>([]);
  readonly saving = input(false);

  readonly close = output<void>();
  readonly saveFolder = output<{
    id: string;
    patch: UpdateBoardFolderInput | null;
    addSlugs: string[];
    removeSlugs: string[];
  }>();
  readonly deleteFolder = output<BoardFolderView>();

  readonly iconPresets = BOARD_FOLDER_ICON_PRESETS;
  readonly colorPresets = BOARD_FOLDER_COLOR_PRESETS;

  readonly draftName = signal('');
  readonly draftIcon = signal('📁');
  readonly draftColor = signal('#7c3aed');
  readonly boardSearch = signal('');
  readonly boardTab = signal<BoardFilterTab>('all');
  readonly selectedSlugs = signal<Set<string>>(new Set());

  private syncedFolderId = '';

  constructor() {
    effect(
      () => {
        this.syncFromInputs();
      },
      { allowSignalWrites: true },
    );
  }

  ngOnInit(): void {
    this.syncFromInputs();
  }

  private syncFromInputs(): void {
    const f = this.folder();
    const allBoards = this.boards();
    if (f.id !== this.syncedFolderId) {
      this.syncedFolderId = f.id;
      this.draftName.set(f.name);
      this.draftIcon.set(f.icon || '📁');
      this.draftColor.set(f.color || '#7c3aed');
      this.boardSearch.set('');
      this.boardTab.set('all');
      const initial = new Set(
        allBoards.filter((b) => getBoardFolderIds(b).includes(f.id)).map((b) => b.slug),
      );
      this.selectedSlugs.set(initial);
    }
  }

  readonly filteredBoards = computed(() => {
    const q = this.boardSearch().trim().toLowerCase();
    const tab = this.boardTab();
    const fId = this.folder().id;
    const selected = this.selectedSlugs();

    return this.boards().filter((b) => {
      const fIds = getBoardFolderIds(b);
      if (tab === 'in_folder' && !selected.has(b.slug) && !fIds.includes(fId)) return false;
      if (tab === 'uncategorized' && fIds.length > 0) return false;
      if (!q) return true;
      const folderNames = (b.folders ?? []).map((item) => item.name).join(' ').toLowerCase();
      return (
        b.title.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q) ||
        (b.folderName ?? '').toLowerCase().includes(q) ||
        folderNames.includes(q)
      );
    });
  });

  readonly membershipDelta = computed(() => {
    const fId = this.folder().id;
    const selected = this.selectedSlugs();
    const addSlugs: string[] = [];
    const removeSlugs: string[] = [];

    for (const b of this.boards()) {
      const wasIn = getBoardFolderIds(b).includes(fId);
      const isNowIn = selected.has(b.slug);
      if (!wasIn && isNowIn) addSlugs.push(b.slug);
      if (wasIn && !isNowIn) removeSlugs.push(b.slug);
    }
    return { addSlugs, removeSlugs };
  });

  otherFolders(board: BoardView, currentFolderId: string): BoardFolderRef[] {
    if (Array.isArray(board.folders) && board.folders.length > 0) {
      return board.folders.filter((item) => item.id !== currentFolderId);
    }
    if (board.folderId && board.folderId !== currentFolderId && board.folderName) {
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

  readonly hasMetadataChanges = computed(() => {
    const f = this.folder();
    return (
      this.draftName().trim() !== f.name ||
      this.draftIcon() !== f.icon ||
      this.draftColor() !== f.color
    );
  });

  readonly canSave = computed(() => {
    if (this.saving() || !this.draftName().trim()) return false;
    const delta = this.membershipDelta();
    return (
      this.hasMetadataChanges() ||
      delta.addSlugs.length > 0 ||
      delta.removeSlugs.length > 0
    );
  });

  onNameInput(event: Event): void {
    this.draftName.set((event.target as HTMLInputElement).value);
  }

  onSearchInput(event: Event): void {
    this.boardSearch.set((event.target as HTMLInputElement).value);
  }

  isSelected(slug: string): boolean {
    return this.selectedSlugs().has(slug);
  }

  toggleBoard(slug: string): void {
    this.selectedSlugs.update((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  selectAllVisible(): void {
    const visible = this.filteredBoards();
    this.selectedSlugs.update((prev) => {
      const next = new Set(prev);
      for (const b of visible) next.add(b.slug);
      return next;
    });
  }

  deselectAllVisible(): void {
    const visible = this.filteredBoards();
    this.selectedSlugs.update((prev) => {
      const next = new Set(prev);
      for (const b of visible) next.delete(b.slug);
      return next;
    });
  }

  submit(): void {
    if (!this.canSave()) return;
    const f = this.folder();
    const patch: UpdateBoardFolderInput | null = this.hasMetadataChanges()
      ? {
          name: this.draftName().trim(),
          icon: this.draftIcon(),
          color: this.draftColor(),
        }
      : null;
    const delta = this.membershipDelta();
    this.saveFolder.emit({
      id: f.id,
      patch,
      addSlugs: delta.addSlugs,
      removeSlugs: delta.removeSlugs,
    });
  }

  onDelete(): void {
    this.deleteFolder.emit(this.folder());
    this.close.emit();
  }
}
