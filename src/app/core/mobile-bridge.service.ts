import { Injectable, OnDestroy, computed, signal } from '@angular/core';
import {
  dismissKeyboard as shellDismissKeyboard,
  getMobilePlatform,
  isCapacitorNative,
  isNarrowViewport as shellIsNarrowViewport,
  openExternalUrl as shellOpenExternalUrl,
  registerBackHandler as shellRegisterBackHandler,
  subscribeNarrowViewport,
  syncStatusBar as shellSyncStatusBar,
  tapHaptic as shellTapHaptic,
} from '@lemon/mobile-shell';
import { ThemeMode, ThemePaletteId, getThemeTokens } from '@lemon/themes';
import { MobileView } from './chat-types';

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

  async dismissKeyboard(): Promise<void> {
    await shellDismissKeyboard();
  }

  async openExternalUrl(url: string): Promise<void> {
    await shellOpenExternalUrl(url);
  }

  ngOnDestroy(): void {
    this.unsubViewport();
    this.unsubBack();
  }
}
