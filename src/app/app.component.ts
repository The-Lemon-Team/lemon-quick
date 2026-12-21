import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  NgZone,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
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
import { PerfHudComponent } from './components/perf-hud/perf-hud.component';
import {
  QuickSaveLinkModalComponent,
  QuickSaveLinkSubmitEvent,
} from './components/quick-save-link-modal/quick-save-link-modal.component';
import { MobileView, ServerEnvKey } from './core/chat-types';
import { resolveHeroThumbUrl } from './core/board-logo.utils';
import { ChatWorkspaceStore } from './core/chat-workspace.store';
import { EnvironmentService } from './core/environment.service';
import { IdentityService } from './core/identity.service';
import { MobileBridgeService } from './core/mobile-bridge.service';
import { QuickPerfMonitorService, perfCount, perfMarkAction } from './core/quick-perf-monitor.service';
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
    QuickSaveLinkModalComponent,
    PerfHudComponent,
    ActorAvatarComponent,
    CloudThemedSelectComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly saveLinkModal = viewChild(QuickSaveLinkModalComponent);
  private readonly ngZone = inject(NgZone);

  readonly store = inject(ChatWorkspaceStore);
  readonly social = inject(QuickSocialUiService);
  readonly identity = inject(IdentityService);
  readonly env = inject(EnvironmentService);
  readonly themeMode = inject(ThemeModeService);
  readonly mobile = inject(MobileBridgeService);
  readonly perf = inject(QuickPerfMonitorService);

  readonly socialActorOptions = computed<CloudSelectOption<string>[]>(() => {
    const heroesBase = this.env.current().heroesAssetsBase;
    return this.social.actors().map((actor) => ({
      value: actor.id,
      label: actor.name,
      subtitle: actor.title || undefined,
      avatarIcon: actor.avatarIcon || actor.id,
      imageUrl: resolveHeroThumbUrl(actor.avatarImageUrl, heroesBase),
    }));
  });

  readonly appSettingsOpen = signal(false);
  readonly resizingSidebar = signal(false);
  readonly viewportWidth = signal(typeof window !== 'undefined' ? window.innerWidth : 1200);
  readonly lightboxLoading = signal(false);
  readonly lightboxFailed = signal(false);
  readonly lightboxSrc = signal<string | null>(null);

  private lightboxTriedFallback = false;
  private resizeStartX = 0;
  private resizeStartWidth = 320;
  private resizeRafId: number | null = null;
  private resizePendingWidth: number | null = null;
  private resizeCleanup: (() => void) | null = null;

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
    effect(
      () => {
        const lb = this.store.lightboxImage();
        this.lightboxTriedFallback = false;
        this.lightboxFailed.set(false);
        if (lb) {
          this.lightboxLoading.set(true);
          this.lightboxSrc.set(lb.url);
        } else {
          this.lightboxLoading.set(false);
          this.lightboxSrc.set(null);
        }
      },
      { allowSignalWrites: true },
    );
  }

  ngOnDestroy(): void {
    this.detachResizeListeners();
  }

  ngOnInit(): void {
    this.mobile.registerBackHandler(() => {
      if (this.store.links.saveModalOpen()) {
        this.store.links.closeSaveModal();
        return true;
      }
      if (this.store.cropperSession()) {
        this.store.cancelAvatarCrop();
        return true;
      }
      if (this.store.lightboxImage()) {
        this.store.closeLightbox();
        return true;
      }
      if (this.social.closeAllOverlays()) {
        return true;
      }
      if (this.appSettingsOpen()) {
        this.appSettingsOpen.set(false);
        return true;
      }
      if (this.store.boardModalOpen()) {
        this.store.closeBoardModal();
        return true;
      }
      if (this.store.foldersManagerState().open) {
        this.store.closeFolderModal();
        return true;
      }
      if (this.store.updates.modalOpen()) {
        this.store.updates.closeModal();
        return true;
      }
      return false;
    });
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

  openAppSettings(): void {
    this.appSettingsOpen.set(true);
    perfMarkAction('modal.open', 'app-settings');
  }

  onLightboxLoad(): void {
    this.lightboxLoading.set(false);
    this.lightboxFailed.set(false);
    perfMarkAction('lightbox.loaded', this.lightboxTriedFallback ? 'thumb-fallback' : 'full');
  }

  onLightboxError(): void {
    const lb = this.store.lightboxImage();
    if (!this.lightboxTriedFallback && lb?.thumbUrl && lb.thumbUrl !== lb.url) {
      this.lightboxTriedFallback = true;
      this.lightboxSrc.set(lb.thumbUrl);
      perfMarkAction('lightbox.fallback', 'thumb');
      return;
    }
    this.lightboxLoading.set(false);
    this.lightboxFailed.set(true);
    perfMarkAction('lightbox.error');
  }

  onResizePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || typeof document === 'undefined') return;
    event.preventDefault();
    this.detachResizeListeners();
    this.resizeStartX = event.clientX;
    this.resizeStartWidth = this.effectiveSidebarWidth();
    this.resizingSidebar.set(true);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    this.ngZone.runOutsideAngular(() => {
      const onMove = (moveEvent: PointerEvent) => {
        const maxForViewport = Math.max(MIN_SIDEBAR_WIDTH, this.viewportWidth() - 360);
        const rawWidth = this.resizeStartWidth + (moveEvent.clientX - this.resizeStartX);
        this.resizePendingWidth = Math.min(rawWidth, maxForViewport);
        if (this.resizeRafId !== null) return;
        this.resizeRafId = requestAnimationFrame(() => {
          this.resizeRafId = null;
          if (this.resizePendingWidth === null) return;
          const nextWidth = this.resizePendingWidth;
          this.resizePendingWidth = null;
          perfCount('sidebar.resizeFrame');
          this.ngZone.run(() => {
            this.themeMode.setSidebarWidth(nextWidth, false);
          });
        });
      };

      const onUp = () => {
        this.detachResizeListeners();
        this.ngZone.run(() => {
          this.resizingSidebar.set(false);
          this.themeMode.setSidebarWidth(this.themeMode.sidebarWidth(), true);
          perfMarkAction('ui.sidebarResize', `${this.themeMode.sidebarWidth()}px`);
        });
      };

      document.addEventListener('pointermove', onMove, { passive: true });
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onUp);
      this.resizeCleanup = () => {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', onUp);
      };
    });
  }

  private detachResizeListeners(): void {
    if (this.resizeRafId !== null) {
      cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    this.resizePendingWidth = null;
    this.resizeCleanup?.();
    this.resizeCleanup = null;
    if (typeof document !== 'undefined') {
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.store.links.saveModalOpen()) {
      this.store.links.closeSaveModal();
      return;
    }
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

  async onSubmitQuickLink(event: QuickSaveLinkSubmitEvent): Promise<void> {
    const saved = await this.store.saveQuickLink(event);
    if (saved) {
      this.store.links.closeSaveModal();
    }
  }

  async onCreateDefaultLinksBoardFromModal(): Promise<void> {
    const created = await this.store.createDefaultLinksBoard();
    if (created) {
      this.saveLinkModal()?.syncCreatedDefaultBoard(created.slug);
    }
  }

  onOpenLinksBoardFromSettings(slug: string): void {
    this.appSettingsOpen.set(false);
    this.onSelectBoard(slug);
  }

  onOpenSavedLinkBoard(slug: string): void {
    this.store.links.dismissSavedBoardAction();
    this.onSelectBoard(slug);
  }

  openExternal(url: string, event?: Event): void {
    event?.preventDefault();
    void this.mobile.openExternalUrl(url);
  }
}
