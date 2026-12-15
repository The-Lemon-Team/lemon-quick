export type ServerEnvKey = 'proxy' | 'lan' | 'local' | 'tailscale';

export type MobileView = 'boards' | 'chat';

/** 'ALL' | '__none__' (uncategorized) | specific folder id */
export type BoardFolderFilter = 'ALL' | '__none__' | (string & {});

export interface ServerEnvOption {
  key: ServerEnvKey;
  label: string;
  shortLabel: string;
  boardsApiBase: string;
  busApiBase: string;
  mediaApiBase: string;
  heroesAssetsBase: string;
}

export interface QuickTagPreset {
  tag: string;
  icon: string;
  label: string;
  urgent?: boolean;
}

export const QUICK_TAG_PRESETS: readonly QuickTagPreset[] = [
  { tag: 'bug', icon: '🐛', label: '#bug', urgent: true },
  { tag: 'ux', icon: '✨', label: '#ux' },
  { tag: 'ui', icon: '🎨', label: '#ui' },
  { tag: 'api', icon: '⚡', label: '#api' },
  { tag: 'urgent', icon: '🔥', label: '#urgent', urgent: true },
  { tag: 'idea', icon: '💡', label: '#idea' },
];

export interface QuickMediaItem {
  id: string;
  kind: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT';
  fullUrl: string;
  thumbUrl: string;
  caption: string | null;
  filename: string | null;
}

export interface QuickTodoItem {
  id: string;
  title: string;
  completed: boolean;
  priority: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface QuickNoteView {
  id: string;
  style: string;
  content: string;
  createdAt: string;
  actorId: string | null;
  actorName: string;
  actorAvatar: string | null;
  actorImageUrl: string | null;
  actorAccent: string;
  meta: string | null;
  badge: string | null;
  pinned: boolean;
  editable: boolean;
  tags: string[];
  linkUrl: string | null;
  linkTitle: string | null;
  media: QuickMediaItem[];
  todoItems: QuickTodoItem[];
  todoCompletedCount: number;
}

export interface LightboxImage {
  url: string;
  caption: string;
}
