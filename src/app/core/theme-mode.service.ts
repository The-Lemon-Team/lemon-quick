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

export type FolderLayoutMode = 'rail' | 'tabs';

const FOLDER_LAYOUT_KEY = 'lemon_quick_folder_layout';
const SIDEBAR_WIDTH_KEY = 'lemon_quick_sidebar_width';
export const DEFAULT_SIDEBAR_WIDTH = 320;
export const MIN_SIDEBAR_WIDTH = 228;
export const MAX_SIDEBAR_WIDTH = 620;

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
  readonly folderLayout = signal<FolderLayoutMode>(this.readFolderLayout());
  readonly sidebarWidth = signal<number>(this.readSidebarWidth());
  readonly isTauriDesktop =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { __TAURI__?: unknown }).__TAURI__);

  constructor() {
    effect(() => {
      const current = this.state();
      if (typeof document !== 'undefined') {
        applyThemeToDocument(current, this.document);
      }
      saveThemeState(current);
    });
  }

  setFolderLayout(layout: FolderLayoutMode): void {
    this.folderLayout.set(layout);
    this.writeStorage(FOLDER_LAYOUT_KEY, layout);
  }

  toggleFolderLayout(): void {
    this.setFolderLayout(this.folderLayout() === 'rail' ? 'tabs' : 'rail');
  }

  setSidebarWidth(width: number, persist = true): void {
    const clamped = Math.round(
      Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, width)),
    );
    this.sidebarWidth.set(clamped);
    if (persist) {
      this.writeStorage(SIDEBAR_WIDTH_KEY, String(clamped));
    }
  }

  resetSidebarWidth(): void {
    this.setSidebarWidth(DEFAULT_SIDEBAR_WIDTH, true);
  }

  private readFolderLayout(): FolderLayoutMode {
    try {
      const saved = localStorage.getItem(FOLDER_LAYOUT_KEY);
      return saved === 'tabs' ? 'tabs' : 'rail';
    } catch {
      return 'rail';
    }
  }

  private readSidebarWidth(): number {
    try {
      const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH && raw <= MAX_SIDEBAR_WIDTH) {
        return Math.round(raw);
      }
      return DEFAULT_SIDEBAR_WIDTH;
    } catch {
      return DEFAULT_SIDEBAR_WIDTH;
    }
  }

  private writeStorage(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // ignore storage quota errors
    }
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

  setCompact(compact: boolean): void {
    this.compact.set(compact);
    void this.invokeTauri('set_compact_mode', { compact });
  }

  toggleCompact(): void {
    this.setCompact(!this.compact());
  }

  exitCompact(): void {
    if (this.compact()) {
      this.setCompact(false);
    }
  }

  toggleAlwaysOnTop(): void {
    const next = !this.alwaysOnTop();
    this.alwaysOnTop.set(next);
    void this.invokeTauri('set_always_on_top', { enabled: next });
  }

  private async invokeTauri(cmd: string, args: Record<string, unknown>): Promise<void> {
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      __TAURI__?: TauriGlobal;
      __LEMON_SHELL__?: { invoke?: (command: string, payload?: Record<string, unknown>) => void };
    };
    if (win.__TAURI__?.core?.invoke) {
      try {
        await win.__TAURI__.core.invoke(cmd, args);
      } catch {
        // safe no-op if Tauri command fails
      }
      return;
    }
    if (typeof win.__LEMON_SHELL__?.invoke === 'function') {
      try {
        win.__LEMON_SHELL__.invoke(cmd, args);
      } catch {
        // safe no-op if Linux GTK shell bridge fails
      }
    }
  }
}
