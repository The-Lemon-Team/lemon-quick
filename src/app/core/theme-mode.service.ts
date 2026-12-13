import { Injectable, effect, signal } from '@angular/core';

export type ChatThemeKind = 'cosmic' | 'pastel';

const THEME_KEY = 'lemon_timelines_chat_theme';

interface TauriGlobal {
  core?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
}

@Injectable({ providedIn: 'root' })
export class ThemeModeService {
  readonly theme = signal<ChatThemeKind>(this.restoreTheme());
  readonly compact = signal(false);
  readonly tubeOpen = signal(true);
  readonly alwaysOnTop = signal(false);

  constructor() {
    effect(() => {
      const current = this.theme();
      if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-chat-theme', current);
      }
      try {
        localStorage.setItem(THEME_KEY, current);
      } catch {
        // ignore storage errors
      }
    });
  }

  toggleTheme(): void {
    this.theme.update((t) => (t === 'cosmic' ? 'pastel' : 'cosmic'));
  }

  toggleCompact(): void {
    const next = !this.compact();
    this.compact.set(next);
    void this.invokeTauri('set_compact_mode', {
      compact: next,
      withTube: this.tubeOpen(),
    });
  }

  toggleTube(): void {
    const next = !this.tubeOpen();
    this.tubeOpen.set(next);
    if (this.compact()) {
      void this.invokeTauri('set_compact_mode', {
        compact: true,
        withTube: next,
      });
    }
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

  private restoreTheme(): ChatThemeKind {
    try {
      const raw = localStorage.getItem(THEME_KEY);
      if (raw === 'pastel' || raw === 'cosmic') return raw;
    } catch {
      // ignore
    }
    return 'cosmic';
  }
}
