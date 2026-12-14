import { Injectable, OnDestroy, computed, signal } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { MobileView } from './chat-types';
import { ChatThemeKind } from './theme-mode.service';

const MOBILE_MEDIA_QUERY = '(max-width: 767px)';

@Injectable({ providedIn: 'root' })
export class MobileBridgeService implements OnDestroy {
  readonly isNative = Capacitor.isNativePlatform();
  readonly platform = Capacitor.getPlatform();
  readonly isNarrowViewport = signal(this.readNarrowViewport());
  readonly mobileView = signal<MobileView>('boards');

  /** Active whenever running inside Capacitor native shell or on a phone-sized viewport. */
  readonly isMobileMode = computed(() => this.isNative || this.isNarrowViewport());

  private mediaQuery: MediaQueryList | null = null;
  private backButtonHandle: PluginListenerHandle | null = null;
  private backHandler: (() => boolean) | null = null;

  private readonly onViewportChange = (ev: MediaQueryListEvent): void => {
    this.isNarrowViewport.set(ev.matches);
  };

  constructor() {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.mediaQuery = window.matchMedia(MOBILE_MEDIA_QUERY);
      this.mediaQuery.addEventListener('change', this.onViewportChange);
    }

    if (this.isNative) {
      void this.setupNativeListeners();
    }
  }

  setView(view: MobileView): void {
    this.mobileView.set(view);
  }

  registerBackHandler(handler: () => boolean): void {
    this.backHandler = handler;
  }

  async syncStatusBar(theme: ChatThemeKind): Promise<void> {
    if (typeof document !== 'undefined') {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (meta) {
        meta.content = theme === 'cosmic' ? '#13112d' : '#fefce8';
      }
    }

    if (!this.isNative) return;
    try {
      await StatusBar.setOverlaysWebView({ overlay: false });
      await StatusBar.setStyle({
        style: theme === 'cosmic' ? Style.Dark : Style.Light,
      });
      await StatusBar.setBackgroundColor({
        color: theme === 'cosmic' ? '#13112d' : '#fefce8',
      });
    } catch {
      // safe no-op if StatusBar plugin is unavailable on platform
    }
  }

  async tapHaptic(style: 'light' | 'medium' = 'light'): Promise<void> {
    if (!this.isNative) return;
    try {
      await Haptics.impact({
        style: style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
      });
    } catch {
      // ignore haptics error
    }
  }

  ngOnDestroy(): void {
    this.mediaQuery?.removeEventListener('change', this.onViewportChange);
    void this.backButtonHandle?.remove();
  }

  private async setupNativeListeners(): Promise<void> {
    try {
      this.backButtonHandle = await App.addListener('backButton', ({ canGoBack }) => {
        if (this.backHandler?.()) {
          return;
        }
        const current = this.mobileView();
        if (current === 'tube') {
          this.mobileView.set('chat');
          return;
        }
        if (current === 'chat') {
          this.mobileView.set('boards');
          return;
        }
        if (canGoBack) {
          window.history.back();
          return;
        }
        void App.minimizeApp();
      });
    } catch {
      // ignore if App plugin unavailable
    }
  }

  private readNarrowViewport(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
  }
}
