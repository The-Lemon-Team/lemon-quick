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
import { normalizeNoteGeo } from '@lemon/boards-sdk';
import { MobileView, PendingGeoLocation } from './chat-types';

export type NativeNotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unavailable';

export interface NativeUpdateNotificationPayload {
  title: string;
  body: string;
  count: number;
  boardSlug?: string;
  lines?: string[];
}

export interface NativeSharePayload {
  hasShare: boolean;
  text: string;
  subject: string;
  receivedAt?: number;
}

interface LemonNotificationsPlugin {
  checkNotificationPermission(): Promise<{ display?: string }>;
  requestNotificationPermission(): Promise<{ display?: string }>;
  notifyUpdates(payload: NativeUpdateNotificationPayload): Promise<{ posted?: boolean; reason?: string }>;
  clearAll(): Promise<void>;
  consumePendingBoardSlug?(): Promise<{ boardSlug?: string }>;
}

interface LemonSystemUiPlugin {
  setSystemBars(options: { theme: ThemeMode; backgroundColor: string }): Promise<void>;
}

interface LemonSharePlugin {
  consumePendingShare(): Promise<NativeSharePayload>;
  readClipboardText(): Promise<{ text?: string }>;
}

interface LemonLocationPlugin {
  checkLocationPermission(): Promise<{ location?: string; servicesEnabled?: boolean }>;
  requestLocationPermission(): Promise<{ location?: string; servicesEnabled?: boolean }>;
  getCurrentPosition(options?: {
    timeoutMs?: number;
    forceFresh?: boolean;
    reverseGeocode?: boolean;
  }): Promise<{
    lat: number;
    lon: number;
    accuracy?: number;
    provider?: string;
    label?: string;
    country?: string;
    timestamp?: number;
    cached?: boolean;
  }>;
  reverseGeocode(options: { lat: number; lon: number }): Promise<{ label?: string; country?: string }>;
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
    const bg = tokens.surfaces.platform;
    await shellSyncStatusBar({
      theme: mode,
      backgroundColor: bg,
    });
    if (this.isNative) {
      const sysUi = getCapacitor()?.Plugins?.['LemonSystemUi'] as LemonSystemUiPlugin | undefined;
      if (sysUi?.setSystemBars) {
        try {
          await sysUi.setSystemBars({ theme: mode, backgroundColor: bg });
        } catch {
          // safe no-op
        }
      }
    }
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
      if (event.persisted) {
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
    if (this.isNative) {
      const plugin = this.getNotificationsPlugin();
      if (plugin?.consumePendingBoardSlug) {
        void plugin
          .consumePendingBoardSlug()
          .then((res) => {
            const slug = res?.boardSlug?.trim();
            if (slug) onBoardSlug(slug);
          })
          .catch(() => {
            // safe no-op
          });
      }
    }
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

  subscribeSharedLink(onReceived: () => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = () => onReceived();
    window.addEventListener('lemonSharedLinkReceived', handler);
    return () => window.removeEventListener('lemonSharedLinkReceived', handler);
  }

  async consumePendingShare(): Promise<NativeSharePayload | null> {
    if (!this.isNative) return null;
    const plugin = this.getSharePlugin();
    if (!plugin) return null;
    try {
      const res = await plugin.consumePendingShare();
      if (!res?.hasShare) return null;
      return {
        hasShare: true,
        text: (res.text ?? '').trim(),
        subject: (res.subject ?? '').trim(),
        receivedAt: res.receivedAt,
      };
    } catch {
      return null;
    }
  }

  async readClipboardText(): Promise<string> {
    if (this.isNative) {
      const plugin = this.getSharePlugin();
      if (plugin) {
        try {
          const res = await plugin.readClipboardText();
          const text = (res?.text ?? '').trim();
          if (text) return text;
        } catch {
          // fallback to web clipboard API
        }
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        return (await navigator.clipboard.readText()).trim();
      } catch {
        return '';
      }
    }
    return '';
  }

  async getCurrentLocation(options?: {
    forceFresh?: boolean;
    timeoutMs?: number;
    reverseGeocode?: boolean;
  }): Promise<PendingGeoLocation> {
    if (this.isNative) {
      const plugin = this.getLocationPlugin();
      if (!plugin) {
        throw new Error('Нативный модуль геолокации недоступен. Переустановите APK.');
      }
      const res = await plugin.getCurrentPosition({
        timeoutMs: options?.timeoutMs ?? 12_000,
        forceFresh: options?.forceFresh ?? false,
        reverseGeocode: options?.reverseGeocode ?? true,
      });
      const normalized = normalizeNoteGeo({
        lat: res.lat,
        lon: res.lon,
        label: res.label ?? null,
        country: res.country ?? null,
      });
      if (!normalized) {
        throw new Error('Получены некорректные GPS-координаты');
      }
      return {
        ...normalized,
        accuracy: typeof res.accuracy === 'number' ? Math.round(res.accuracy) : null,
        provider: res.provider ?? null,
        cached: Boolean(res.cached),
      };
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw new Error('Геолокация браузера недоступна — введите координаты или выберите город вручную');
    }

    const position = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: options?.timeoutMs ?? 10_000,
        maximumAge: options?.forceFresh ? 0 : 25_000,
      });
    }).catch((err: GeolocationPositionError | Error) => {
      if ('code' in err) {
        if (err.code === 1) throw new Error('Доступ к геолокации запрещён');
        if (err.code === 2) throw new Error('Не удалось определить местоположение');
        if (err.code === 3) throw new Error('Таймаут определения геолокации');
      }
      throw new Error(err.message || 'Не удалось получить геолокацию');
    });

    const normalized = normalizeNoteGeo({
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      label: null,
      country: null,
    });
    if (!normalized) {
      throw new Error('Получены некорректные координаты');
    }
    return {
      ...normalized,
      accuracy: Number.isFinite(position.coords.accuracy)
        ? Math.round(position.coords.accuracy)
        : null,
      provider: 'browser',
      cached: false,
    };
  }

  async reverseGeocodeLocation(
    lat: number,
    lon: number,
  ): Promise<{ label: string | null; country: string | null }> {
    if (!this.isNative) return { label: null, country: null };
    const plugin = this.getLocationPlugin();
    if (!plugin) return { label: null, country: null };
    try {
      const res = await plugin.reverseGeocode({ lat, lon });
      return {
        label: res?.label?.trim() || null,
        country: res?.country?.trim() || null,
      };
    } catch {
      return { label: null, country: null };
    }
  }
  private getNotificationsPlugin(): LemonNotificationsPlugin | null {
    return (getCapacitor()?.Plugins?.['LemonNotifications'] as LemonNotificationsPlugin | undefined) ?? null;
  }

  private getSharePlugin(): LemonSharePlugin | null {
    return (getCapacitor()?.Plugins?.['LemonShare'] as LemonSharePlugin | undefined) ?? null;
  }

  private getLocationPlugin(): LemonLocationPlugin | null {
    return (getCapacitor()?.Plugins?.['LemonLocation'] as LemonLocationPlugin | undefined) ?? null;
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
