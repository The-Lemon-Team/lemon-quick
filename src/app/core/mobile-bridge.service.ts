import { Injectable, OnDestroy, computed, signal } from '@angular/core';
import {
  CapacitorPluginListenerHandle,
  dismissKeyboard as shellDismissKeyboard,
  getCapacitor,
  getMobilePlatform,
  isCapacitorNative,
  isNarrowViewport as shellIsNarrowViewport,
  notifyHaptic as shellNotifyHaptic,
  openExternalUrl as shellOpenExternalUrl,
  registerBackHandler as shellRegisterBackHandler,
  subscribeNarrowViewport,
  subscribeNetworkStatus,
  syncStatusBar as shellSyncStatusBar,
  tapHaptic as shellTapHaptic,
} from '@lemon/mobile-shell';
import { ThemeMode, ThemePaletteId, getThemeTokens } from '@lemon/themes';
import { MobileView } from './chat-types';

export type NativeNotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unavailable';

export interface NativeUpdateNotificationPayload {
  title: string;
  body: string;
  count: number;
  boardSlug?: string;
  lines?: string[];
}

interface LemonNotificationsPlugin {
  checkNotificationPermission(): Promise<{ display?: string }>;
  requestNotificationPermission(): Promise<{ display?: string }>;
  notifyUpdates(payload: NativeUpdateNotificationPayload): Promise<{ posted?: boolean; reason?: string }>;
  clearAll(): Promise<void>;
}

@Injectable({ providedIn: 'root' })
export class MobileBridgeService implements OnDestroy {
  readonly isNative = isCapacitorNative();
  readonly platform = getMobilePlatform();
  readonly isNarrowViewport = signal(shellIsNarrowViewport());
  readonly mobileView = signal<MobileView>('boards');

  /** Active whenever running inside Capacitor native shell or on a phone-sized viewport. */
  readonly isMobileMode = computed(() => this.isNative || this.isNarrowViewport());

  private readonly unsubViewport: () => void;
  private readonly unsubBack: () => void;
  private customBackHandler: (() => boolean) | null = null;

  constructor() {
    this.unsubViewport = subscribeNarrowViewport((narrow) => {
      this.isNarrowViewport.set(narrow);
    });

    this.unsubBack = shellRegisterBackHandler(() => {
      if (this.customBackHandler?.()) {
        return true;
      }
      if (this.mobileView() === 'chat') {
        this.mobileView.set('boards');
        return true;
      }
      return false;
    }, 30);
  }

  setView(view: MobileView): void {
    this.mobileView.set(view);
  }

  registerBackHandler(handler: () => boolean): void {
    this.customBackHandler = handler;
  }

  registerPriorityBackHandler(handler: () => boolean, priority = 100): () => void {
    return shellRegisterBackHandler(handler, priority);
  }

  async syncStatusBar(palette: ThemePaletteId, mode: ThemeMode): Promise<void> {
    const tokens = getThemeTokens(palette, mode);
    await shellSyncStatusBar({
      theme: mode,
      backgroundColor: tokens.surfaces.platform,
    });
  }

  async tapHaptic(style: 'light' | 'medium' = 'light'): Promise<void> {
    await shellTapHaptic(style);
  }

  async notifyHaptic(type: 'success' | 'warning' | 'error' = 'success'): Promise<void> {
    await shellNotifyHaptic(type);
  }

  async dismissKeyboard(): Promise<void> {
    await shellDismissKeyboard();
  }

  async openExternalUrl(url: string): Promise<void> {
    await shellOpenExternalUrl(url);
  }

  /**
   * Subscribes to native Capacitor App lifecycle (`appStateChange`, `resume`, `pause`)
   * as well as DOM `visibilitychange` / `pageshow` so background->foreground transitions
   * are detected reliably on Android, Tauri desktop, and web browsers.
   */
  subscribeAppLifecycle(listener: (isActive: boolean) => void): () => void {
    let disposed = false;
    const handles: CapacitorPluginListenerHandle[] = [];

    const onVisibility = () => {
      if (typeof document === 'undefined') return;
      listener(!document.hidden);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted || (typeof document !== 'undefined' && !document.hidden)) {
        listener(true);
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', onPageShow);
    }

    if (this.isNative) {
      const appPlugin = getCapacitor()?.Plugins?.['App'];
      if (appPlugin?.addListener) {
        void Promise.all([
          appPlugin.addListener('appStateChange', (state: { isActive?: boolean }) => {
            listener(Boolean(state?.isActive));
          }),
          appPlugin.addListener('resume', () => listener(true)),
          appPlugin.addListener('pause', () => listener(false)),
        ])
          .then((resolved) => {
            if (disposed) {
              for (const h of resolved) void h?.remove?.();
              return;
            }
            handles.push(...resolved);
          })
          .catch(() => {
            // fallback to visibilitychange already attached
          });
      }
    }

    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('pageshow', onPageShow);
      }
      for (const h of handles) {
        void h?.remove?.();
      }
    };
  }

  subscribeNetworkReconnect(onReconnect: () => void): () => void {
    let disposed = false;
    let wasConnected = true;
    let unsub: (() => void) | null = null;

    void subscribeNetworkStatus((status) => {
      if (status.connected && !wasConnected) {
        onReconnect();
      }
      wasConnected = status.connected;
    }).then((fn) => {
      if (disposed) {
        fn();
        return;
      }
      unsub = fn;
    });

    return () => {
      disposed = true;
      unsub?.();
    };
  }

  subscribeNotificationOpen(onBoardSlug: (slug: string) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ boardSlug?: string }>).detail;
      const slug = detail?.boardSlug?.trim();
      if (slug) onBoardSlug(slug);
    };
    window.addEventListener('lemonOpenBoardFromNotification', handler);
    return () => window.removeEventListener('lemonOpenBoardFromNotification', handler);
  }

  async checkNotificationPermission(): Promise<NativeNotificationPermissionState> {
    if (!this.isNative) {
      if (typeof Notification === 'undefined') return 'unavailable';
      return Notification.permission === 'granted'
        ? 'granted'
        : Notification.permission === 'denied'
          ? 'denied'
          : 'prompt';
    }
    const plugin = this.getNotificationsPlugin();
    if (!plugin) return 'unavailable';
    try {
      const res = await plugin.checkNotificationPermission();
      return this.normalizePermission(res?.display);
    } catch {
      return 'unavailable';
    }
  }

  async requestNotificationPermission(): Promise<NativeNotificationPermissionState> {
    if (!this.isNative) {
      if (typeof Notification === 'undefined') return 'unavailable';
      try {
        const res = await Notification.requestPermission();
        return res === 'granted' ? 'granted' : res === 'denied' ? 'denied' : 'prompt';
      } catch {
        return 'unavailable';
      }
    }
    const plugin = this.getNotificationsPlugin();
    if (!plugin) return 'unavailable';
    try {
      const res = await plugin.requestNotificationPermission();
      return this.normalizePermission(res?.display);
    } catch {
      return 'unavailable';
    }
  }

  async postNativeUpdateNotification(payload: NativeUpdateNotificationPayload): Promise<boolean> {
    if (this.isNative) {
      const plugin = this.getNotificationsPlugin();
      if (!plugin) return false;
      try {
        const res = await plugin.notifyUpdates(payload);
        return Boolean(res?.posted);
      } catch {
        return false;
      }
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(payload.title, { body: payload.body });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async clearNativeNotifications(): Promise<void> {
    if (!this.isNative) return;
    const plugin = this.getNotificationsPlugin();
    if (!plugin) return;
    try {
      await plugin.clearAll();
    } catch {
      // safe no-op
    }
  }

  private getNotificationsPlugin(): LemonNotificationsPlugin | null {
    return (getCapacitor()?.Plugins?.['LemonNotifications'] as LemonNotificationsPlugin | undefined) ?? null;
  }

  private normalizePermission(raw: string | undefined): NativeNotificationPermissionState {
    if (raw === 'granted') return 'granted';
    if (raw === 'denied') return 'denied';
    if (raw === 'prompt' || raw === 'prompt-with-rationale') return 'prompt';
    return 'unavailable';
  }

  ngOnDestroy(): void {
    this.unsubViewport();
    this.unsubBack();
  }
}
