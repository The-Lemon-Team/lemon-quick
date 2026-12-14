export type ServerEnvKey = 'proxy' | 'lan' | 'local' | 'tailscale';

export type MobileView = 'boards' | 'chat' | 'tube';

export interface ServerEnvOption {
  key: ServerEnvKey;
  label: string;
  shortLabel: string;
  boardsApiBase: string;
  busApiBase: string;
  mediaApiBase: string;
  heroesAssetsBase: string;
}

export type CosmicDomainKind =
  | 'tasks'
  | 'economy'
  | 'boards'
  | 'media'
  | 'ai'
  | 'scheduler'
  | 'core';

export interface StackBusEnvelope {
  eventId: string;
  seq: number;
  topic: string;
  projectSlug: string;
  domain: string;
  event: string;
  sourceApp: string;
  timestamp: string;
  correlationId?: string;
  dedupKey?: string;
  tags?: string[];
  payload?: Record<string, unknown>;
}

export interface StackBusStatus {
  driver: string;
  connected: boolean;
  streamName: string;
  natsUrl?: string;
  totalPublished: number;
  totalDelivered: number;
  bufferedCount: number;
}

export interface CosmicEventItem {
  id: string;
  topic: string;
  projectSlug: string;
  domainKind: CosmicDomainKind;
  title: string;
  subtitle: string;
  timestampMs: number;
  scheduled: boolean;
  noisy: boolean;
  badgeText?: string;
  actorName?: string;
  raw?: StackBusEnvelope;
}

export interface ProjectedCosmicChip {
  event: CosmicEventItem;
  /** Vertical position inside the 8h tube (0 = +2h top, 25 = NOW ring, 100 = -6h bottom). */
  yPercent: number;
  /** Deterministic chaotic horizontal position inside the tube (14..84%). */
  xPercent: number;
  /** Subtle playful cartoon tilt in degrees (-3.6..+3.6). */
  tiltDeg: number;
  /** Depth scale (0.88..1.05). */
  scale: number;
  /** Depth z-index (1..4). */
  layer: number;
  /** Fade near the bottom/top rim of the 8h flight window. */
  opacity: number;
  /** True when the chip is passing through the active NOW portal band. */
  isActiveMoment: boolean;
  /** Compact relative time label ("сейчас", "12м назад", "через 35м"). */
  timeLabel: string;
  icon: string;
  accentHex: string;
  domainLabel: string;
}
