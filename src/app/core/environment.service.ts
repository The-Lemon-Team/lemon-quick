import { Injectable, computed, signal } from '@angular/core';
import { getNetworkStatus, isMobileShellRuntime, storageSet } from '@lemon/mobile-shell';
import { ServerEnvKey, ServerEnvOption } from './chat-types';

const STORAGE_KEY = 'lemon_timelines_chat_env';

export const isDesktopOrMobileShell = (): boolean => {
  if (typeof window === 'undefined') return false;
  const hasTauri = Boolean((window as unknown as { __TAURI__?: unknown }).__TAURI__);
  return hasTauri || isMobileShellRuntime();
};

export const SERVER_ENV_OPTIONS: readonly ServerEnvOption[] = [
  {
    key: 'proxy',
    label: 'Dev Proxy (LAN)',
    shortLabel: 'Proxy · LAN',
    boardsApiBase: '/api',
    boardsWebBase: 'http://192.168.1.100:4260',
    busApiBase: '/bus-api',
    mediaApiBase: '',
    heroesAssetsBase: '/heroes-assets',
  },
  {
    key: 'lan',
    label: 'Prod LAN (192.168.1.100)',
    shortLabel: 'Prod LAN',
    boardsApiBase: 'http://192.168.1.100:3060/api',
    boardsWebBase: 'http://192.168.1.100:4260',
    busApiBase: 'http://192.168.1.100:3000/api/bus',
    mediaApiBase: 'http://192.168.1.100:3005',
    heroesAssetsBase: 'http://192.168.1.100:4250',
  },
  {
    key: 'tailscale',
    label: 'Tailscale (100.72.50.18)',
    shortLabel: 'Tailscale',
    boardsApiBase: 'http://100.72.50.18:3060/api',
    boardsWebBase: 'http://100.72.50.18:4260',
    busApiBase: 'http://100.72.50.18:3000/api/bus',
    mediaApiBase: 'http://100.72.50.18:3005',
    heroesAssetsBase: 'http://100.72.50.18:4250',
  },
  {
    key: 'local',
    label: 'Localhost (127.0.0.1)',
    shortLabel: 'Local Dev',
    boardsApiBase: 'http://127.0.0.1:3060/api',
    boardsWebBase: 'http://127.0.0.1:4260',
    busApiBase: 'http://127.0.0.1:3000/api/bus',
    mediaApiBase: 'http://127.0.0.1:3005',
    heroesAssetsBase: 'http://127.0.0.1:4250',
  },
];

@Injectable({ providedIn: 'root' })
export class EnvironmentService {
  readonly isShell = isDesktopOrMobileShell();
  readonly options: readonly ServerEnvOption[] = this.isShell
    ? SERVER_ENV_OPTIONS.filter((opt) => opt.key !== 'proxy')
    : SERVER_ENV_OPTIONS;

  private readonly envKey = signal<ServerEnvKey>(this.restore());

  readonly activeKey = this.envKey.asReadonly();
  readonly current = computed<ServerEnvOption>(
    () => this.options.find((opt) => opt.key === this.envKey()) ?? this.options[0],
  );
  readonly boardsApiBase = computed(() => this.current().boardsApiBase);
  readonly boardsWebBase = computed(() => {
    const opt = this.current();
    if (
      opt.key === 'proxy' &&
      typeof window !== 'undefined' &&
      window.location.hostname &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      return `http://${window.location.hostname}:4260`;
    }
    return opt.boardsWebBase;
  });
  readonly busApiBase = computed(() => this.current().busApiBase);
  readonly mediaApiBase = computed(() => this.current().mediaApiBase);

  setEnv(key: ServerEnvKey): void {
    if (!this.options.some((opt) => opt.key === key)) return;
    this.envKey.set(key);
    void storageSet(STORAGE_KEY, key);
  }

  /** On cellular networks, auto-switch from LAN to Tailscale if no explicit non-LAN env is set. */
  async autoAdjustForNetwork(): Promise<boolean> {
    if (!this.isShell) return false;
    const status = await getNetworkStatus();
    if (status.connectionType === 'cellular' && this.envKey() === 'lan') {
      this.setEnv('tailscale');
      return true;
    }
    return false;
  }

  private restore(): ServerEnvKey {
    const fallback: ServerEnvKey = this.isShell ? 'lan' : 'proxy';
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as ServerEnvKey | null;
      if (saved && this.options.some((opt) => opt.key === saved)) {
        if (this.isShell && saved === 'proxy') return 'lan';
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return fallback;
  }
}
