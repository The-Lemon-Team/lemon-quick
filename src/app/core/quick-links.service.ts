import { Injectable, inject, signal } from '@angular/core';
import { storageGet, storageSet } from '@lemon/mobile-shell';
import { MobileBridgeService } from './mobile-bridge.service';

const DEFAULT_LINKS_BOARD_KEY = 'lemon_quick_default_links_board_slug_v1';
const INSTANT_SAVE_KEY = 'lemon_quick_links_instant_save_v1';

export interface ExtractedLinkInfo {
  url: string | null;
  title: string;
  comment: string;
}

export interface QuickLinkTagPreset {
  tag: string;
  icon: string;
  label: string;
}

export const QUICK_LINK_TAG_PRESETS: readonly QuickLinkTagPreset[] = [
  { tag: 'link', icon: '🔗', label: '#link' },
  { tag: 'read', icon: '📖', label: '#read' },
  { tag: 'watch', icon: '🎬', label: '#watch' },
  { tag: 'idea', icon: '💡', label: '#idea' },
  { tag: 'dev', icon: '💻', label: '#dev' },
  { tag: 'buy', icon: '🛒', label: '#buy' },
];

const URL_REGEX = /https?:\/\/[^\s<>"']+/i;

function trimTrailingPunctuation(rawUrl: string): string {
  return rawUrl.replace(/[),.;:!?\]}>"'»]+$/g, '');
}

export function extractFirstUrl(text: string): { url: string; remainder: string } | null {
  const match = text.match(URL_REGEX);
  if (!match || !match[0]) return null;
  const url = trimTrailingPunctuation(match[0]);
  if (!/^https?:\/\/[^/\s]+/i.test(url)) return null;
  const remainder = `${text.slice(0, match.index ?? 0)} ${text.slice((match.index ?? 0) + url.length)}`
    .replace(/\s+/g, ' ')
    .trim();
  return { url, remainder };
}

export function formatUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const label = `${host}${path}`;
    return label.length > 64 ? `${label.slice(0, 61)}…` : label;
  } catch {
    return url.length > 64 ? `${url.slice(0, 61)}…` : url;
  }
}

export function extractLinkFromShare(rawText: string, rawSubject = ''): ExtractedLinkInfo {
  const text = (rawText || '').trim();
  const subject = (rawSubject || '').trim();

  const fromText = extractFirstUrl(text);
  const fromSubject = !fromText && subject ? extractFirstUrl(subject) : null;
  const extracted = fromText ?? fromSubject;

  if (extracted) {
    const cleanSubject = subject && subject !== extracted.url ? subject : '';
    const title = cleanSubject || extracted.remainder || '';
    const comment =
      cleanSubject && extracted.remainder && extracted.remainder !== cleanSubject
        ? extracted.remainder
        : '';
    return {
      url: extracted.url,
      title,
      comment,
    };
  }

  return {
    url: null,
    title: subject,
    comment: text,
  };
}

export interface SaveLinkModalDraft {
  url: string;
  title: string;
  comment: string;
  tags: string[];
  boardSlug: string | null;
  fromShare: boolean;
}

@Injectable({ providedIn: 'root' })
export class QuickLinksService {
  private readonly mobile = inject(MobileBridgeService);

  readonly defaultBoardSlug = signal<string | null>(this.readLocal(DEFAULT_LINKS_BOARD_KEY));
  readonly instantSave = signal<boolean>(this.readLocal(INSTANT_SAVE_KEY) === '1');
  readonly prefsLoaded = signal<boolean>(false);

  readonly saveModalOpen = signal<boolean>(false);
  readonly saveModalDraft = signal<SaveLinkModalDraft>({
    url: '',
    title: '',
    comment: '',
    tags: [],
    boardSlug: null,
    fromShare: false,
  });

  readonly lastSavedToastAction = signal<{ boardSlug: string; boardTitle: string } | null>(null);
  private toastActionTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    void this.syncFromNativeStorage();
  }

  async syncFromNativeStorage(): Promise<void> {
    try {
      const [savedSlug, savedInstant] = await Promise.all([
        storageGet(DEFAULT_LINKS_BOARD_KEY),
        storageGet(INSTANT_SAVE_KEY),
      ]);
      if (savedSlug !== null) {
        const clean = savedSlug.trim() || null;
        this.defaultBoardSlug.set(clean);
      }
      if (savedInstant !== null) {
        this.instantSave.set(savedInstant === '1');
      }
    } catch {
      // keep localStorage values
    } finally {
      this.prefsLoaded.set(true);
    }
  }

  setDefaultBoardSlug(slug: string | null): void {
    const clean = slug?.trim() || null;
    this.defaultBoardSlug.set(clean);
    void storageSet(DEFAULT_LINKS_BOARD_KEY, clean ?? '');
  }

  setInstantSave(enabled: boolean): void {
    this.instantSave.set(enabled);
    void storageSet(INSTANT_SAVE_KEY, enabled ? '1' : '0');
  }

  openSaveModal(draft?: Partial<SaveLinkModalDraft>, fallbackBoardSlug?: string | null): void {
    const preferredSlug = draft?.boardSlug ?? this.defaultBoardSlug() ?? fallbackBoardSlug ?? null;
    this.saveModalDraft.set({
      url: draft?.url ?? '',
      title: draft?.title ?? '',
      comment: draft?.comment ?? '',
      tags: draft?.tags ? [...draft.tags] : [],
      boardSlug: preferredSlug,
      fromShare: Boolean(draft?.fromShare),
    });
    this.saveModalOpen.set(true);
    void this.mobile.tapHaptic('light');
  }

  closeSaveModal(): void {
    this.saveModalOpen.set(false);
  }

  showSavedBoardAction(boardSlug: string, boardTitle: string): void {
    if (this.toastActionTimer) {
      clearTimeout(this.toastActionTimer);
    }
    this.lastSavedToastAction.set({ boardSlug, boardTitle });
    this.toastActionTimer = setTimeout(() => {
      this.lastSavedToastAction.set(null);
      this.toastActionTimer = null;
    }, 5_000);
  }

  dismissSavedBoardAction(): void {
    if (this.toastActionTimer) {
      clearTimeout(this.toastActionTimer);
      this.toastActionTimer = null;
    }
    this.lastSavedToastAction.set(null);
  }

  private readLocal(key: string): string | null {
    try {
      const val = localStorage.getItem(key);
      return val && val.trim() ? val.trim() : null;
    } catch {
      return null;
    }
  }
}
