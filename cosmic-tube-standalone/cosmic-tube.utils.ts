import {
  CosmicDomainKind,
  CosmicEventItem,
  ProjectedCosmicChip,
  StackBusEnvelope,
} from './cosmic-tube.types';

/** Total Cosmic Tube read-only flight window: 8 hours (2h active/scheduled + 6h past drift). */
export const COSMIC_FUTURE_MS = 2 * 60 * 60 * 1000;
export const COSMIC_PAST_MS = 6 * 60 * 60 * 1000;
export const COSMIC_NOW_Y_PERCENT = 26;

export interface CosmicDomainMeta {
  kind: CosmicDomainKind;
  label: string;
  icon: string;
  accentHex: string;
}

export const COSMIC_DOMAIN_META: Record<CosmicDomainKind, CosmicDomainMeta> = {
  tasks: { kind: 'tasks', label: 'Р—Р°РґР°С‡Рё', icon: 'вњ…', accentHex: '#34d399' },
  economy: { kind: 'economy', label: 'Р­РєРѕРЅРѕРјРёРєР°', icon: 'рџЄ™', accentHex: '#facc15' },
  boards: { kind: 'boards', label: 'Р”РѕСЃРєРё', icon: 'рџ’¬', accentHex: '#a78bfa' },
  media: { kind: 'media', label: 'РњРµРґРёР°', icon: 'рџЋ¬', accentHex: '#fb7185' },
  ai: { kind: 'ai', label: 'РР-Р°РіРµРЅС‚С‹', icon: 'вњЁ', accentHex: '#38bdf8' },
  scheduler: { kind: 'scheduler', label: 'РџР»Р°РЅ (+2С‡)', icon: 'вЏі', accentHex: '#fb923c' },
  core: { kind: 'core', label: 'РЁРёРЅР°', icon: 'вљЎ', accentHex: '#a3e635' },
};

export interface CosmicRulerTick {
  label: string;
  yPercent: number;
  isNow?: boolean;
}

/** Smooth non-linear projection so recent/upcoming minutes stay airy while still spanning 8 hours. */
export function deltaMsToTubeY(deltaMs: number): number {
  if (deltaMs >= 0) {
    const ratio = Math.min(1, deltaMs / COSMIC_FUTURE_MS);
    const curved = Math.pow(ratio, 0.72);
    return Math.max(3, COSMIC_NOW_Y_PERCENT - curved * (COSMIC_NOW_Y_PERCENT - 4));
  }
  const ratio = Math.min(1, Math.abs(deltaMs) / COSMIC_PAST_MS);
  const curved = Math.pow(ratio, 0.56);
  return Math.min(96, COSMIC_NOW_Y_PERCENT + curved * (95 - COSMIC_NOW_Y_PERCENT));
}

export const COSMIC_RULER_TICKS: readonly CosmicRulerTick[] = [
  { label: '+2С‡', yPercent: deltaMsToTubeY(2 * 60 * 60 * 1000) },
  { label: '+45Рј', yPercent: deltaMsToTubeY(45 * 60 * 1000) },
  { label: 'РЎР•Р™Р§РђРЎ', yPercent: COSMIC_NOW_Y_PERCENT, isNow: true },
  { label: '-15Рј', yPercent: deltaMsToTubeY(-15 * 60 * 1000) },
  { label: '-1С‡', yPercent: deltaMsToTubeY(-60 * 60 * 1000) },
  { label: '-3С‡', yPercent: deltaMsToTubeY(-3 * 60 * 60 * 1000) },
  { label: '-6С‡', yPercent: deltaMsToTubeY(-6 * 60 * 60 * 1000) },
];

export function hashString(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function isNoisyBusEvent(env: StackBusEnvelope): boolean {
  const full = `${env.topic} ${env.event}`.toLowerCase();
  return (
    full.includes('heartbeat') ||
    full.includes('shard.metrics') ||
    full.includes('timer_tick')
  );
}

export function classifyBusDomain(env: StackBusEnvelope): CosmicDomainKind {
  const full = `${env.projectSlug} ${env.domain} ${env.event} ${env.topic}`.toLowerCase();
  if (full.includes('sched') || full.includes('timer') || full.includes('cron')) return 'scheduler';
  if (full.includes('task') || full.includes('comment')) return 'tasks';
  if (full.includes('econom') || full.includes('ledger') || full.includes('bounty') || full.includes('reward')) {
    return 'economy';
  }
  if (full.includes('board') || full.includes('timeline') || full.includes('note') || full.includes('season')) {
    return 'boards';
  }
  if (full.includes('media')) return 'media';
  if (full.includes('ai') || full.includes('agent')) return 'ai';
  return 'core';
}

function readStringField(payload: Record<string, unknown> | undefined, keys: string[]): string | null {
  if (!payload) return null;
  for (const key of keys) {
    const val = payload[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return null;
}

export function envelopeToCosmicEvent(env: StackBusEnvelope): CosmicEventItem {
  const domainKind = classifyBusDomain(env);
  const payload = env.payload;
  const titleFromPayload = readStringField(payload, [
    'title',
    'taskTitle',
    'flowName',
    'boardTitle',
    'filename',
    'message',
    'name',
  ]);
  const taskKey = readStringField(payload, ['key', 'taskKey']);
  const actorName = readStringField(payload, ['actorName', 'authorName', 'displayName']) ?? undefined;

  const shortEvent = env.event.split('.').slice(-1)[0]?.replace(/_/g, ' ') || env.event;
  const title = taskKey && titleFromPayload
    ? `${taskKey}: ${titleFromPayload}`
    : titleFromPayload || `${env.projectSlug} В· ${shortEvent}`;

  const timestampMs = Date.parse(env.timestamp) || Date.now();
  return {
    id: env.eventId || `${env.seq}-${env.topic}`,
    topic: env.topic,
    projectSlug: env.projectSlug || env.sourceApp || 'lemon',
    domainKind,
    title: title.length > 44 ? `${title.slice(0, 42)}вЂ¦` : title,
    subtitle: `${env.projectSlug} В· ${shortEvent}`,
    timestampMs,
    scheduled: timestampMs > Date.now() + 15_000,
    noisy: isNoisyBusEvent(env),
    badgeText: taskKey ?? undefined,
    actorName,
    raw: env,
  };
}

export function formatRelativeFlightTime(deltaMs: number): string {
  const absSec = Math.round(Math.abs(deltaMs) / 1000);
  if (absSec < 45) return 'СЃРµР№С‡Р°СЃ';
  const mins = Math.round(absSec / 60);
  if (mins < 60) return deltaMs > 0 ? `С‡РµСЂРµР· ${mins}Рј` : `${mins}Рј РЅР°Р·Р°Рґ`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  const body = rem > 0 ? `${hrs}С‡ ${rem}Рј` : `${hrs}С‡`;
  return deltaMs > 0 ? `С‡РµСЂРµР· ${body}` : `${body} РЅР°Р·Р°Рґ`;
}

export function projectCosmicChip(event: CosmicEventItem, nowMs: number): ProjectedCosmicChip | null {
  const deltaMs = event.timestampMs - nowMs;
  if (deltaMs > COSMIC_FUTURE_MS || deltaMs < -COSMIC_PAST_MS) return null;

  const h1 = hashString(event.id);
  const h2 = hashString(`${event.id}:tilt`);
  const h3 = hashString(`${event.id}:depth`);

  const yPercent = deltaMsToTubeY(deltaMs);
  // Keep chaotic spread safely inside the glass cylinder while leaving room for the right time ruler
  const xPercent = 31 + (h1 % 26);
  const tiltDeg = (((h2 % 61) - 30) / 10);
  const layer = (h3 % 3) + 1; // 1 = back, 2 = mid, 3 = front
  const scale = layer === 3 ? 1.02 : layer === 2 ? 0.96 : 0.91;

  const pastRatio = deltaMs < 0 ? Math.abs(deltaMs) / COSMIC_PAST_MS : 0;
  const futureRatio = deltaMs > 0 ? deltaMs / COSMIC_FUTURE_MS : 0;
  const edgeFade = Math.max(0.42, 1 - pastRatio * 0.45 - futureRatio * 0.2);

  const meta = COSMIC_DOMAIN_META[event.domainKind];
  return {
    event,
    yPercent,
    xPercent,
    tiltDeg,
    scale,
    layer,
    opacity: Number(edgeFade.toFixed(2)),
    isActiveMoment: Math.abs(deltaMs) <= 4 * 60 * 1000,
    timeLabel: formatRelativeFlightTime(deltaMs),
    icon: meta.icon,
    accentHex: meta.accentHex,
    domainLabel: meta.label,
  };
}

/** Projects events into the 8h tube and gently separates chips that land on top of each other. */
export function projectCosmicChips(
  events: readonly CosmicEventItem[],
  nowMs: number,
  maxChips = 32,
): ProjectedCosmicChip[] {
  const raw: ProjectedCosmicChip[] = [];
  for (const item of events) {
    const projected = projectCosmicChip(item, nowMs);
    if (projected) raw.push(projected);
    if (raw.length >= maxChips) break;
  }

  raw.sort((a, b) => a.yPercent - b.yPercent);
  for (let i = 1; i < raw.length; i += 1) {
    const prev = raw[i - 1];
    const curr = raw[i];
    if (curr.yPercent - prev.yPercent < 7.2) {
      curr.yPercent = Math.min(94, prev.yPercent + 7.2);
      curr.xPercent = prev.xPercent > 44 ? 32 + (i * 5) % 10 : 47 + (i * 5) % 9;
    }
  }
  return raw;
}

