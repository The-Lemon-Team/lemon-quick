export type ServerEnvKey = 'proxy' | 'lan' | 'local' | 'tailscale';

export type MobileView = 'boards' | 'chat';

/** 'ALL' | '__none__' (uncategorized) | specific folder id */
export type BoardFolderFilter = 'ALL' | '__none__' | (string & {});

export interface ServerEnvOption {
  key: ServerEnvKey;
  label: string;
  shortLabel: string;
  boardsApiBase: string;
  boardsWebBase: string;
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

export interface QuickNoteSimpleBoardRef {
  id: string;
  title: string;
  icon: string;
}

export interface PendingGeoLocation {
  lat: number;
  lon: number;
  label?: string | null;
  country?: string | null;
  accuracy?: number | null;
  provider?: string | null;
  cached?: boolean;
}

export interface QuickNoteEditPayload {
  noteId: string;
  content: string;
  actorId: string | null;
  tags: string[];
  media: import('@lemon/boards-sdk').BoardNoteMedia[];
  geo?: import('@lemon/boards-sdk').NoteGeoLocation | null;
}

export interface QuickNoteView {
  id: string;
  style: string;
  content: string;
  createdAt: string;
  formattedTime: string;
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
  geo: import('@lemon/boards-sdk').NoteGeoLocation | null;
  media: QuickMediaItem[];
  rawMedia: import('@lemon/boards-sdk').BoardNoteMedia[];
  simpleBoards: QuickNoteSimpleBoardRef[];
  todoItems: QuickTodoItem[];
  todoCompletedCount: number;
  likesCount: number;
  reactionsSummary: import('@lemon/boards-sdk').NoteReactionSummary[];
  commentsCount: number;
  commentsPreview: import('@lemon/boards-sdk').BoardNoteCommentPreview[];
}

export interface LightboxImage {
  url: string;
  caption: string;
  thumbUrl?: string | null;
}

export type UpdateSyncReason = 'init' | 'resume' | 'poll' | 'manual' | 'reconnect';

export interface BoardDeltaEntry {
  boardSlug: string;
  boardTitle: string;
  boardIcon: string;
  boardAccent: string;
  prevNotesCount: number;
  currentNotesCount: number;
  newNotesCount: number;
  newNoteIds: string[];
  latestNoteAt: string;
  latestPreview: string;
  latestActorName: string;
}

export interface UpdateNotificationItem {
  id: string;
  noteId: string;
  boardSlug: string;
  boardTitle: string;
  boardIcon: string;
  boardAccent: string;
  actorId: string | null;
  actorName: string;
  actorAvatar: string | null;
  actorImageUrl: string | null;
  actorAccent: string;
  preview: string;
  style: string;
  tags: string[];
  mediaCount: number;
  todoCount: number;
  createdAt: string;
  detectedAt: string;
  reason: UpdateSyncReason;
  read: boolean;
}

export interface ResumeUpdateBanner {
  id: string;
  newCount: number;
  boardsCount: number;
  primaryBoardSlug: string | null;
  primaryBoardTitle: string | null;
  preview: string;
  checkedAt: string;
}

export interface UpdateSyncStatus {
  checking: boolean;
  lastCheckedAt: string | null;
  lastReason: UpdateSyncReason | null;
  lastNewCount: number;
  lastBoardsChecked: number;
  lastError: string | null;
  awayDurationMs: number | null;
}
