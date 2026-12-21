import { ChangeDetectionStrategy, Component, HostListener, OnInit, computed, effect, inject, signal } from '@angular/core';
import { BoardFolderView, CreateBoardFolderInput, CreateBoardInput, UpdateBoardFolderInput } from '@lemon/boards-sdk';
import { ActorAvatarComponent, CloudSelectOption, CloudThemedSelectComponent } from '@lemon/universe-ui';
import { AppSettingsModalComponent } from './components/app-settings-modal/app-settings-modal.component';
import { AvatarCropperModalComponent } from './components/avatar-cropper-modal/avatar-cropper-modal.component';
import { BoardInfoModalComponent } from './components/board-info-modal/board-info-modal.component';
import { BoardSidebarComponent } from './components/board-sidebar/board-sidebar.component';
import { ChatStageComponent } from './components/chat-stage/chat-stage.component';
import { FoldersManagerModalComponent } from './components/folders-manager-modal/folders-manager-modal.component';
import { NoteCommentsModalComponent } from './components/note-comments-modal/note-comments-modal.component';
import { NoteLikesModalComponent } from './components/note-likes-modal/note-likes-modal.component';
import { NotificationsModalComponent } from './components/notifications-modal/notifications-modal.component';
import { MobileView, ServerEnvKey } from './core/chat-types';
import { ChatWorkspaceStore } from './core/chat-workspace.store';
import { EnvironmentService } from './core/environment.service';
import { IdentityService } from './core/identity.service';
import { MobileBridgeService } from './core/mobile-bridge.service';
import { QuickSocialUiService } from './core/quick-social-ui.service';
import { MIN_SIDEBAR_WIDTH, ThemeModeService } from './core/theme-mode.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    BoardSidebarComponent,
    ChatStageComponent,
    BoardInfoModalComponent,
    FoldersManagerModalComponent,
    AppSettingsModalComponent,
    AvatarCropperModalComponent,
    NoteLikesModalComponent,
    NoteCommentsModalComponent,
    NotificationsModalComponent,
    ActorAvatarComponent,
    CloudThemedSelectComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
})
export class AppComponent implements OnInit {
  readonly store = inject(ChatWorkspaceStore);
  readonly social = inject(QuickSocialUiService);
  readonly identity = inject(IdentityService);
  readonly env = inject(EnvironmentService);
  readonly themeMode = inject(ThemeModeService);
  readonly mobile = inject(MobileBridgeService);

  readonly socialActorOptions = computed<CloudSelectOption<string>[]>(() =>
    this.social.actors().map((actor) => ({
      value: actor.id,
      label: actor.name,
      subtitle: actor.title || undefined,
      avatarIcon: actor.avatarIcon || actor.id,
      imageUrl: actor.avatarImageUrl ?? null,
    })),
  );

  readonly appSettingsOpen = signal(false);
  readonly resizingSidebar = signal(false);
  readonly viewportWidth = signal(typeof window !== 'undefined' ? window.innerWidth : 1200);

  private resizeStartX = 0;
  private resizeStartWidth = 320;

  readonly effectiveMobileMode = computed(
    () => this.mobile.isNative || (this.mobile.isNarrowViewport() && !this.themeMode.compact()),
  );

  readonly effectiveSidebarWidth = computed(() => {
    const preferred = this.themeMode.sidebarWidth();
    const maxForViewport = Math.max(MIN_SIDEBAR_WIDTH, this.viewportWidth() - 360);
    return Math.min(preferred, maxForViewport);
  });

  readonly modalFolder = computed<BoardFolderView | null>(() => {
    const id = this.store.folderModalId();
    if (!id) return null;
    return this.store.folders().find((f) => f.id === id) ?? null;
  });

  private prevMobileView: MobileView = this.mobile.mobileView();

  constructor() {
    effect(() => {
      void this.mobile.syncStatusBar(this.themeMode.palette(), this.themeMode.mode());
    });
    effect(
      () => {
        const nextView = this.mobile.mobileView();
        if (this.prevMobileView === 'chat' && nextView === 'boards') {
          const slug = this.store.activeSlug();
          if (slug) this.store.updates.markBoardSeen(slug);
        }
        this.prevMobileView = nextView;
      },
      { allowSignalWrites: true },
    );
  }

  ngOnInit(): void {
    void this.env.autoAdjustForNetwork().finally(() => {
      void this.store.init();
    });
  }

  onEnvChange(key: ServerEnvKey): void {
    this.env.setEnv(key);
    void this.store.reloadAll();
  }

  onSelectBoard(slug: string): void {
    void this.store.selectBoard(slug);
    if (this.effectiveMobileMode()) {
      void this.mobile.tapHaptic('light');
      this.mobile.setView('chat');
    }
  }

  async onCreateBoard(input: CreateBoardInput): Promise<void> {
    const created = await this.store.createBoard(input);
    if (created && this.effectiveMobileMode()) {
      this.mobile.setView('chat');
    }
  }

  setMobileView(view: MobileView): void {
    void this.mobile.tapHaptic('light');
    if (view === 'boards' && this.mobile.mobileView() === 'chat') {
      const slug = this.store.activeSlug();
      if (slug) this.store.updates.markBoardSeen(slug);
    }
    this.mobile.setView(view);
  }

  onOpenResumeBanner(): void {
    const banner = this.store.updates.resumeBanner();
    if (!banner) return;
    if (banner.boardsCount === 1 && banner.primaryBoardSlug) {
      void this.store.openBoardFromUpdate(banner.primaryBoardSlug);
      return;
    }
    this.store.updates.openModal();
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    if (typeof window !== 'undefined') {
      this.viewportWidth.set(window.innerWidth);
    }
  }

  onResizePointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    this.resizeStartX = event.clientX;
    this.resizeStartWidth = this.effectiveSidebarWidth();
    this.resizingSidebar.set(true);
    if (typeof document !== 'undefined') {
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
    }
  }

  @HostListener('document:pointermove', ['$event'])
  onDocumentPointerMove(event: PointerEvent): void {
    if (!this.resizingSidebar()) return;
    const maxForViewport = Math.max(MIN_SIDEBAR_WIDTH, this.viewportWidth() - 360);
    const rawWidth = this.resizeStartWidth + (event.clientX - this.resizeStartX);
    this.themeMode.setSidebarWidth(Math.min(rawWidth, maxForViewport), false);
  }

  @HostListener('document:pointerup')
  @HostListener('document:pointercancel')
  onDocumentPointerUp(): void {
    if (!this.resizingSidebar()) return;
    this.resizingSidebar.set(false);
    this.themeMode.setSidebarWidth(this.themeMode.sidebarWidth(), true);
    if (typeof document !== 'undefined') {
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.store.cropperSession()) {
      this.store.cancelAvatarCrop();
      return;
    }
    if (this.store.lightboxImage()) {
      this.store.closeLightbox();
      return;
    }
    if (this.social.closeAllOverlays()) {
      return;
    }
    if (this.store.foldersManagerState().open) {
      this.store.closeFolderModal();
      return;
    }
    if (this.store.updates.modalOpen()) {
      this.store.updates.closeModal();
      return;
    }
    if (this.store.boardModalOpen()) {
      this.store.closeBoardModal();
      return;
    }
    if (this.appSettingsOpen()) {
      this.appSettingsOpen.set(false);
    }
  }

  openFolderFromSettings(folderId: string): void {
    this.appSettingsOpen.set(false);
    this.store.openFolderModal(folderId);
  }

  async onUploadBoardLogo(event: { slug: string; file: File }): Promise<void> {
    const board = this.store.boards().find((b) => b.slug === event.slug);
    if (!board) return;
    const cropped = await this.store.requestAvatarCrop(event.file);
    if (!cropped) return;
    const url = await this.store.uploadLogoImage(cropped);
    if (!url) return;
    await this.store.updateBoard(board.slug, {
      style: { ...board.style, logoUrl: url },
    });
  }

  async onCreateFolderFromManager(event: {
    input: CreateBoardFolderInput;
    addSlugs: string[];
  }): Promise<void> {
    await this.store.createFolderAndAssign(event.input, event.addSlugs);
  }

  async onSaveFolderModal(event: {
    id: string;
    patch: UpdateBoardFolderInput | null;
    addSlugs: string[];
    removeSlugs: string[];
  }): Promise<void> {
    let targetFolder = this.store.folders().find((f) => f.id === event.id) ?? null;
    if (event.patch) {
      const updated = await this.store.updateFolder(event.id, event.patch);
      if (updated) targetFolder = updated;
    }
    if (targetFolder && (event.addSlugs.length || event.removeSlugs.length)) {
      await this.store.bulkAssignFolder(targetFolder, event.addSlugs, event.removeSlugs);
    }
  }

  openExternal(url: string, event?: Event): void {
    event?.preventDefault();
    void this.mobile.openExternalUrl(url);
  }
}
