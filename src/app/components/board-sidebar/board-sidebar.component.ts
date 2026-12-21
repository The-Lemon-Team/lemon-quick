import { ChangeDetectionStrategy, Component, HostListener, NgZone, OnDestroy, computed, inject, input, output, signal } from '@angular/core';
import {
  BOARD_FOLDER_COLOR_PRESETS,
  BOARD_FOLDER_ICON_PRESETS,
  BOARD_LOGO_ICON_PRESETS,
  BoardFolderRef,
  BoardFolderView,
  BoardMode,
  BoardPrivacy,
  BoardView,
  CreateBoardFolderInput,
  CreateBoardInput,
  UpdateBoardFolderInput,
} from '@lemon/boards-sdk';
import { ThemeMode, ThemePaletteId } from '@lemon/themes';
import {
  isQuestsCapableBoard,
  resolveBoardAccent,
  resolveBoardLogoIcon,
  resolveBoardLogoUrl,
  resolveBoardModeLabel,
} from '../../core/board-logo.utils';
import { BoardsChatApiService } from '../../core/boards-chat-api.service';
import { BoardFolderFilter, BoardDeltaEntry, ServerEnvKey, ServerEnvOption } from '../../core/chat-types';
import { ChatWorkspaceStore, getBoardFolderIds } from '../../core/chat-workspace.store';
import { EnvironmentService } from '../../core/environment.service';
import { QuestWorkspaceStore } from '../../core/quest-workspace.store';
import { QuickLinksService } from '../../core/quick-links.service';
import { perfMarkAction } from '../../core/quick-perf-monitor.service';
import { FolderLayoutMode } from '../../core/theme-mode.service';
import { UpdatesDeltaService } from '../../core/updates-delta.service';

export interface BoardRowVm {
  board: BoardView;
  accent: string;
  logoSrc: string | null;
  icon: string;
  modeLabel: string;
  isQuests: boolean;
  activity: 'live' | 'recent' | 'idle';
  relTime: string;
  folders: BoardFolderRef[];
  membersTooltip: string;
}

@Component({
  selector: 'app-board-sidebar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './board-sidebar.component.html',
})
export class BoardSidebarComponent implements OnDestroy {
  private readonly ngZone = inject(NgZone);
  private readonly env = inject(EnvironmentService);
  private readonly api = inject(BoardsChatApiService);
  private readonly store = inject(ChatWorkspaceStore);
  readonly updates = inject(UpdatesDeltaService);
  readonly questsStore = inject(QuestWorkspaceStore);
  readonly links = inject(QuickLinksService);

  private readonly nowTick = signal(Date.now());
  private timeTickTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.ngZone.runOutsideAngular(() => {
      this.timeTickTimer = setInterval(() => {
        this.ngZone.run(() => this.nowTick.set(Date.now()));
      }, 60_000);
    });
  }

  ngOnDestroy(): void {
    if (this.timeTickTimer) {
      clearInterval(this.timeTickTimer);
      this.timeTickTimer = null;
    }
  }

  readonly boards = input<BoardView[]>([]);
  readonly totalBoardsCount = input(0);
  readonly folders = input<BoardFolderView[]>([]);
  readonly folderCounts = input<ReadonlyMap<string, number>>(new Map());
  readonly uncategorizedCount = input(0);
  readonly selectedFolderId = input<BoardFolderFilter>('ALL');
  readonly savingFolder = input(false);
  readonly creatingBoard = input(false);

  readonly activeSlug = input<string | null>(null);
  readonly search = input('');
  readonly favoritesOnly = input(false);
  readonly questsOnly = input(false);
  readonly loading = input(false);
  readonly envKey = input<ServerEnvKey>('proxy');
  readonly envOptions = input<readonly ServerEnvOption[]>([]);
  readonly mobileMode = input(false);
  readonly compact = input(false);
  readonly showPinButton = input(false);
  readonly alwaysOnTop = input(false);
  readonly palette = input<ThemePaletteId>('atom');
  readonly themeMode = input<ThemeMode>('dark');
  readonly folderLayout = input<FolderLayoutMode>('rail');

  readonly selectBoard = output<string>();
  readonly toggleFavorite = output<BoardView>();
  readonly searchChange = output<string>();
  readonly favoritesOnlyToggle = output<void>();
  readonly questsOnlyToggle = output<void>();
  readonly envChange = output<ServerEnvKey>();
  readonly reload = output<void>();
  readonly togglePalette = output<void>();
  readonly toggleThemeMode = output<void>();
  readonly toggleAlwaysOnTop = output<void>();
  readonly toggleCompact = output<void>();
  readonly openAppSettings = output<void>();

  readonly selectFolder = output<BoardFolderFilter>();
  readonly createFolder = output<CreateBoardFolderInput>();
  readonly updateFolder = output<{ id: string; patch: UpdateBoardFolderInput }>();
  readonly deleteFolder = output<BoardFolderView>();
  readonly assignBoardFolder = output<{ board: BoardView; folderId: string | null }>();
  readonly createBoard = output<CreateBoardInput>();
  readonly copyBoardLink = output<BoardView>();
  readonly openBoardInfo = output<string>();
  readonly openFolderModal = output<string>();
  readonly openFoldersManager = output<void>();
  readonly openQuickSaveLink = output<void>();

  readonly folderIconPresets = BOARD_FOLDER_ICON_PRESETS;
  readonly folderColorPresets = BOARD_FOLDER_COLOR_PRESETS;
  readonly logoIconPresets = BOARD_LOGO_ICON_PRESETS.slice(0, 12);

  readonly folderEditorOpen = signal(false);
  readonly editingFolderId = signal<string | null>(null);
  readonly folderDraftName = signal('');
  readonly folderDraftIcon = signal('📁');
  readonly folderDraftColor = signal('#7c3aed');

  readonly boardCreatorOpen = signal(false);
  readonly boardDraftTitle = signal('');
  readonly boardDraftDescription = signal('');
  readonly boardDraftMode = signal<BoardMode>('SIMPLE');
  readonly boardDraftPrivacy = signal<BoardPrivacy>('PRIVATE');
  readonly boardDraftAllowAgents = signal(true);
  readonly boardDraftFolderIds = signal<string[]>([]);
  readonly boardDraftIcon = signal('');
  readonly boardDraftLogoUrl = signal<string | null>(null);
  readonly boardDraftAccent = signal('#7c3aed');
  readonly uploadingDraftLogo = signal(false);
  readonly menuOpen = signal(false);

  /** Board slug whose inline folder-assignment picker is currently expanded. */
  readonly assigningBoardSlug = signal<string | null>(null);

  readonly envShortLabel = computed(() => {
    const active = this.envOptions().find((opt) => opt.key === this.envKey());
    return active?.shortLabel ?? this.envKey();
  });

  readonly selectedFolder = computed(() => {
    const id = this.selectedFolderId();
    if (id === 'ALL' || id === '__none__') return null;
    return this.folders().find((f) => f.id === id) ?? null;
  });

  readonly boardRows = computed<BoardRowVm[]>(() => {
    const now = this.nowTick();
    const boardsApiBase = this.env.boardsApiBase();
    const mediaApiBase = this.env.mediaApiBase();
    return this.boards().map((board) => ({
      board,
      accent: resolveBoardAccent(board),
      logoSrc: resolveBoardLogoUrl(board, boardsApiBase, mediaApiBase),
      icon: resolveBoardLogoIcon(board),
      modeLabel: resolveBoardModeLabel(board),
      isQuests: isQuestsCapableBoard(board),
      activity: this.computeBoardActivityState(board.updatedAt, now),
      relTime: this.computeBoardRelativeTime(board.updatedAt, now),
      folders: this.boardFolders(board),
      membersTooltip: this.boardMembersTooltip(board),
    }));
  });

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.menuOpen()) {
      this.menuOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.menuOpen()) {
      this.menuOpen.set(false);
    }
    if (this.assigningBoardSlug()) {
      this.assigningBoardSlug.set(null);
    }
    if (this.boardCreatorOpen()) {
      this.boardCreatorOpen.set(false);
    }
    if (this.folderEditorOpen()) {
      this.closeFolderEditor();
    }
  }

  toggleMenu(event: Event): void {
    event.stopPropagation();
    this.menuOpen.update((v) => !v);
    if (this.menuOpen()) perfMarkAction('ui.sidebarMenu');
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  selectEnv(key: ServerEnvKey): void {
    this.envChange.emit(key);
    this.menuOpen.set(false);
  }

  boardFolders(board: BoardView): BoardFolderRef[] {
    if (Array.isArray(board.folders) && board.folders.length > 0) {
      return board.folders;
    }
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

  isBoardInFolder(board: BoardView, folderId: string): boolean {
    return getBoardFolderIds(board).includes(folderId);
  }

  hasAnyFolder(board: BoardView): boolean {
    return getBoardFolderIds(board).length > 0;
  }

  boardIcon(board: BoardView): string {
    return resolveBoardLogoIcon(board);
  }

  boardLogoUrl(board: BoardView): string | null {
    return resolveBoardLogoUrl(board, this.env.boardsApiBase(), this.env.mediaApiBase());
  }

  boardModeLabel(board: BoardView): string {
    return resolveBoardModeLabel(board);
  }

  isQuestsBoard(board: BoardView): boolean {
    return isQuestsCapableBoard(board);
  }

  boardAccent(board: BoardView): string {
    return resolveBoardAccent(board);
  }

  boardDelta(slug: string): BoardDeltaEntry | null {
    return this.updates.getBoardDelta(slug);
  }

  private computeBoardRelativeTime(iso: string | null | undefined, now: number): string {
    if (!iso) return '';
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return '';
    const diffMs = Math.max(0, now - ts);
    const min = Math.floor(diffMs / 60_000);
    if (min < 1) return 'сейчас';
    if (min < 60) return `${min}м`;
    const hours = Math.floor(min / 60);
    if (hours < 24) return `${hours}ч`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'вчера';
    if (days < 7) return `${days}д`;
    const d = new Date(ts);
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  private computeBoardActivityState(
    iso: string | null | undefined,
    now: number,
  ): 'live' | 'recent' | 'idle' {
    if (!iso) return 'idle';
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return 'idle';
    const diffHours = (now - ts) / 3_600_000;
    if (diffHours <= 2) return 'live';
    if (diffHours <= 24) return 'recent';
    return 'idle';
  }

  boardMembersTooltip(board: BoardView): string {
    const names = (board.members ?? [])
      .map((m) => m.profileName || m.profileId)
      .filter(Boolean)
      .slice(0, 6);
    if (!names.length) return `Участники: ${board.members?.length ?? 0}`;
    return `Участники: ${names.join(', ')}`;
  }

  draftLogoPreviewUrl(): string | null {
    const raw = this.boardDraftLogoUrl();
    if (!raw) return null;
    const base = this.env.boardsApiBase().replace(/\/api\/?$/i, '').replace(/\/+$/, '');
    if (raw.startsWith('/api/') && base) return `${base}${raw}`;
    return raw;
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
    if (folderId === null) {
      this.assigningBoardSlug.set(null);
    }
  }

  onOpenBoardInfo(event: Event, slug: string): void {
    event.stopPropagation();
    this.openBoardInfo.emit(slug);
  }

  openCreateFolder(): void {
    this.editingFolderId.set(null);
    this.folderDraftName.set('');
    this.folderDraftIcon.set('📁');
    this.folderDraftColor.set('#7c3aed');
    this.folderEditorOpen.set(true);
  }

  openEditFolder(folder: BoardFolderView, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.openFolderModal.emit(folder.id);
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

  openCreateBoard(): void {
    this.boardDraftTitle.set('');
    this.boardDraftDescription.set('');
    this.boardDraftMode.set(this.questsOnly() ? 'QUESTS' : 'SIMPLE');
    this.boardDraftPrivacy.set('PRIVATE');
    this.boardDraftAllowAgents.set(true);
    this.boardDraftIcon.set(this.questsOnly() ? '🎯' : '');
    this.boardDraftLogoUrl.set(null);
    this.boardDraftAccent.set(this.questsOnly() ? '#f59e0b' : '#7c3aed');
    const currentFolder = this.selectedFolderId();
    this.boardDraftFolderIds.set(
      currentFolder !== 'ALL' && currentFolder !== '__none__' ? [currentFolder] : [],
    );
    this.boardCreatorOpen.set(true);
  }

  selectDraftBoardMode(mode: BoardMode): void {
    this.boardDraftMode.set(mode);
    if (mode === 'QUESTS') {
      if (!this.boardDraftIcon().trim()) this.boardDraftIcon.set('🎯');
      if (this.boardDraftAccent() === '#7c3aed') this.boardDraftAccent.set('#f59e0b');
    }
  }

  closeCreateBoard(): void {
    this.boardCreatorOpen.set(false);
  }

  onBoardTitleInput(event: Event): void {
    this.boardDraftTitle.set((event.target as HTMLInputElement).value);
  }

  onBoardDescInput(event: Event): void {
    this.boardDraftDescription.set((event.target as HTMLTextAreaElement).value);
  }

  onBoardIconInput(event: Event): void {
    this.boardDraftIcon.set((event.target as HTMLInputElement).value.slice(0, 8));
  }

  async onDraftLogoSelected(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file || this.uploadingDraftLogo()) return;
    const cropped = await this.store.requestAvatarCrop(file);
    if (!cropped) return;
    this.uploadingDraftLogo.set(true);
    try {
      const uploaded = await this.api.uploadMedia(cropped);
      this.boardDraftLogoUrl.set(uploaded.url);
    } catch {
      // ignore upload error here
    } finally {
      this.uploadingDraftLogo.set(false);
    }
  }

  toggleDraftFolder(folderId: string): void {
    this.boardDraftFolderIds.update((list) =>
      list.includes(folderId) ? list.filter((id) => id !== folderId) : [...list, folderId],
    );
  }

  submitCreateBoard(): void {
    const title = this.boardDraftTitle().trim();
    if (!title || this.creatingBoard()) return;
    const folderIds = this.boardDraftFolderIds();
    this.createBoard.emit({
      title,
      description: this.boardDraftDescription().trim() || undefined,
      boardMode: this.boardDraftMode(),
      privacy: this.boardDraftPrivacy(),
      allowAgents: this.boardDraftAllowAgents(),
      folderId: folderIds[0] ?? null,
      folderIds,
      style: {
        preset: 'pastel-day',
        accent: this.boardDraftAccent(),
        icon: this.boardDraftIcon().trim() || null,
        logoUrl: this.boardDraftLogoUrl() || null,
      },
      seasonsEnabled: false,
      timelinesEnabled: false,
    });
    this.boardCreatorOpen.set(false);
  }
}
