import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  LEMON_THEME_LIST,
  ThemeMode,
  ThemePaletteDefinition,
  ThemePaletteId,
  ThemeState,
  ThemeVariantTokens,
  applyThemeToDocument,
  getThemeDefinition,
  getThemeTokens,
  loadThemeState,
  saveThemeState,
} from '@lemon/themes';

interface TauriGlobal {
  core?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
}

@Injectable({ providedIn: 'root' })
export class ThemeModeService {
  private readonly document = inject(DOCUMENT);

  private readonly state = signal<ThemeState>(
    loadThemeState({
      defaultPalette: 'atom',
      defaultMode: 'dark',
    }),
  );

  readonly palette = computed<ThemePaletteId>(() => this.state().palette);
  readonly mode = computed<ThemeMode>(() => this.state().mode);
  readonly isDark = computed<boolean>(() => this.state().mode === 'dark');
  readonly paletteDefinition = computed<ThemePaletteDefinition>(() =>
    getThemeDefinition(this.state().palette),
  );
  readonly tokens = computed<ThemeVariantTokens>(() =>
    getThemeTokens(this.state().palette, this.state().mode),
  );
  readonly availablePalettes = LEMON_THEME_LIST;

  readonly compact = signal(false);
  readonly alwaysOnTop = signal(false);

  constructor() {
    effect(() => {
      const current = this.state();
      if (typeof document !== 'undefined') {
        applyThemeToDocument(current, this.document);
      }
      saveThemeState(current);
    });
  }

  setPalette(palette: ThemePaletteId): void {
    this.state.update((prev) => ({ ...prev, palette }));
  }

  togglePalette(): void {
    this.state.update((prev) => ({
      ...prev,
      palette: prev.palette === 'atom' ? 'slate' : 'atom',
    }));
  }

  setMode(mode: ThemeMode): void {
    this.state.update((prev) => ({ ...prev, mode }));
  }

  toggleMode(): void {
    this.state.update((prev) => ({
      ...prev,
      mode: prev.mode === 'dark' ? 'light' : 'dark',
    }));
  }

  toggleCompact(): void {
    const next = !this.compact();
    this.compact.set(next);
    void this.invokeTauri('set_compact_mode', { compact: next });
  }

  toggleAlwaysOnTop(): void {
    const next = !this.alwaysOnTop();
    this.alwaysOnTop.set(next);
    void this.invokeTauri('set_always_on_top', { enabled: next });
  }

  private async invokeTauri(cmd: string, args: Record<string, unknown>): Promise<void> {
    if (typeof window === 'undefined') return;
    const tauri = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
    if (!tauri?.core?.invoke) return;
    try {
      await tauri.core.invoke(cmd, args);
    } catch {
      // safe no-op outside Tauri or if command fails
    }
  }
}
