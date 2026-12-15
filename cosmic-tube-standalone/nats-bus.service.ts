import { HttpClient } from '@angular/common/http';
import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  CosmicDomainKind,
  CosmicEventItem,
  ProjectedCosmicChip,
  StackBusEnvelope,
  StackBusStatus,
} from './cosmic-tube.types';
import {
  COSMIC_PAST_MS,
  envelopeToCosmicEvent,
  projectCosmicChips,
} from './cosmic-tube.utils';
import { EnvironmentService } from '../src/app/core/environment.service';

@Injectable({ providedIn: 'root' })
export class NatsBusService implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly env = inject(EnvironmentService);

  private eventSource: EventSource | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;

  readonly nowMs = signal(Date.now());
  readonly connected = signal(false);
  readonly status = signal<StackBusStatus | null>(null);
  readonly showNoisyMetrics = signal(false);
  readonly paused = signal(false);
  readonly activeDomain = signal<CosmicDomainKind | 'all'>('all');
  readonly selectedChipId = signal<string | null>(null);

  private readonly eventsState = signal<CosmicEventItem[]>([]);

  readonly visibleEvents = computed(() => {
    const showNoisy = this.showNoisyMetrics();
    const filter = this.activeDomain();
    return this.eventsState().filter((ev) => {
      if (!showNoisy && ev.noisy) return false;
      if (filter !== 'all' && ev.domainKind !== filter) return false;
      return true;
    });
  });

  readonly projectedChips = computed<ProjectedCosmicChip[]>(() =>
    projectCosmicChips(this.visibleEvents(), this.nowMs(), 32),
  );

  readonly selectedEvent = computed<CosmicEventItem | null>(() => {
    const id = this.selectedChipId();
    if (!id) return null;
    return this.eventsState().find((ev) => ev.id === id) ?? null;
  });

  constructor() {
    this.clockTimer = setInterval(() => {
      if (!this.paused()) {
        this.nowMs.set(Date.now());
      }
    }, 5_000);
  }

  async connect(): Promise<void> {
    this.disconnectStream();
    const base = this.env.busApiBase();

    try {
      const [statusRes, replayRes] = await Promise.all([
        firstValueFrom(this.http.get<StackBusStatus>(`${base}/status`)).catch(() => null),
        firstValueFrom(this.http.get<StackBusEnvelope[]>(`${base}/replay?limit=120`)).catch(() => []),
      ]);
      this.status.set(statusRes);
      this.connected.set(Boolean(statusRes?.connected));

      const mapped = (replayRes ?? []).map(envelopeToCosmicEvent);
      const seededScheduled = this.buildProbableScheduledEvents();
      this.mergeEvents([...seededScheduled, ...mapped]);
    } catch {
      this.connected.set(false);
      this.mergeEvents(this.buildProbableScheduledEvents());
    }

    this.openSseStream(base);
  }

  /** Pushes a freshly posted board message directly into the Cosmic Tube so it flies past NOW. */
  pushLocalBoardMessage(boardTitle: string, actorName: string, snippet: string): void {
    const now = Date.now();
    const item: CosmicEventItem = {
      id: `local-chat-${now}-${Math.random().toString(36).slice(2, 6)}`,
      topic: 'lemon.lemon-boards.notes.created',
      projectSlug: 'lemon-boards',
      domainKind: 'boards',
      title: `${actorName}: ${snippet.slice(0, 32)}`,
      subtitle: boardTitle,
      timestampMs: now,
      scheduled: false,
      noisy: false,
      actorName,
    };
    this.mergeEvents([item]);
    this.nowMs.set(now);
  }

  /** Lets the user preview how a colorful cartoon chip flies through NOW during design iteration. */
  spawnSampleImpulse(): void {
    const now = Date.now();
    const samples: Array<Omit<CosmicEventItem, 'id' | 'timestampMs'>> = [
      {
        topic: 'lemon.lemon-tasks.tasks.task_updated',
        projectSlug: 'lemon-tasks',
        domainKind: 'tasks',
        title: 'GEN-9: РџСЂРѕС‚РѕС‚РёРї С‡Р°С‚Р° Р·Р°РїСѓС‰РµРЅ',
        subtitle: 'lemon-tasks В· updated',
        scheduled: false,
        noisy: false,
        badgeText: 'GEN-9',
      },
      {
        topic: 'lemon.lemon-economy.bounty.reward',
        projectSlug: 'lemon-economy',
        domainKind: 'economy',
        title: '+2200 AP В· timelines-chat',
        subtitle: 'lemon-economy В· bounty',
        scheduled: false,
        noisy: false,
      },
      {
        topic: 'lemon.lemon-ai-service.ai.job_completed',
        projectSlug: 'lemon-ai-service',
        domainKind: 'ai',
        title: 'РђР»РёСЃР° РїСЂРѕРІРµСЂРёР»Р° РїР°Р»РёС‚СЂСѓ С‡РёРїСЃРѕРІ',
        subtitle: 'lemon-ai В· completed',
        scheduled: false,
        noisy: false,
      },
      {
        topic: 'lemon.media-hub.media.ready',
        projectSlug: 'media-hub',
        domainKind: 'media',
        title: 'РќРѕРІР°СЏ РєР°СЂС‚РѕС‡РєР° РіРµСЂРѕСЏ РіРѕС‚РѕРІР°',
        subtitle: 'media-hub В· ready',
        scheduled: false,
        noisy: false,
      },
    ];
    const pick = samples[Math.floor(Math.random() * samples.length)];
    this.mergeEvents([
      {
        ...pick,
        id: `demo-impulse-${now}-${Math.random().toString(36).slice(2, 6)}`,
        timestampMs: now + Math.round((Math.random() - 0.3) * 60_000),
      },
    ]);
    this.nowMs.set(now);
  }

  toggleNoisy(): void {
    this.showNoisyMetrics.update((v) => !v);
  }

  togglePause(): void {
    this.paused.update((v) => !v);
  }

  setDomainFilter(domain: CosmicDomainKind | 'all'): void {
    this.activeDomain.set(domain);
  }

  selectChip(id: string | null): void {
    this.selectedChipId.set(this.selectedChipId() === id ? null : id);
  }

  ngOnDestroy(): void {
    this.disconnectStream();
    if (this.clockTimer) clearInterval(this.clockTimer);
  }

  private openSseStream(base: string): void {
    if (typeof EventSource === 'undefined') return;
    try {
      const es = new EventSource(`${base}/stream`);
      es.onopen = () => this.connected.set(true);
      es.onmessage = (msg) => {
        try {
          const envelope = JSON.parse(msg.data) as StackBusEnvelope;
          const item = envelopeToCosmicEvent(envelope);
          this.mergeEvents([item]);
        } catch {
          // ignore malformed frames
        }
      };
      es.onerror = () => {
        // Keep replay items visible even if SSE reconnects
      };
      this.eventSource = es;
    } catch {
      // ignore SSE errors
    }
  }

  private disconnectStream(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  private mergeEvents(incoming: CosmicEventItem[]): void {
    const cutoff = Date.now() - COSMIC_PAST_MS - 10 * 60 * 1000;
    const map = new Map<string, CosmicEventItem>();
    for (const existing of this.eventsState()) {
      if (existing.timestampMs >= cutoff) map.set(existing.id, existing);
    }
    for (const next of incoming) {
      if (next.timestampMs >= cutoff) map.set(next.id, next);
    }
    const sorted = Array.from(map.values()).sort((a, b) => b.timestampMs - a.timestampMs);
    this.eventsState.set(sorted.slice(0, 180));
  }

  /** Probable scheduled markers in the +2h top zone (demonstrating incoming scheduler notes). */
  private buildProbableScheduledEvents(): CosmicEventItem[] {
    const now = Date.now();
    return [
      {
        id: 'sched-seasons-sync',
        topic: 'lemon.lemon-seasons.scheduler.sync',
        projectSlug: 'lemon-seasons',
        domainKind: 'scheduler',
        title: 'РЎРёРЅРє Р»РµРЅС‚ Seasons В· РїРѕ СЂР°СЃРїРёСЃР°РЅРёСЋ',
        subtitle: 'scheduler В· РІРµСЂРѕСЏС‚РЅРѕРµ СЃРѕР±С‹С‚РёРµ',
        timestampMs: now + 32 * 60 * 1000,
        scheduled: true,
        noisy: false,
      },
      {
        id: 'sched-dna-brief',
        topic: 'lemon.lemon-boards.scheduler.daily_brief',
        projectSlug: 'lemon-boards',
        domainKind: 'scheduler',
        title: 'Р”Р°Р№РґР¶РµСЃС‚ DNA Р”РЅСЏ',
        subtitle: 'scheduler В· РІРµСЂРѕСЏС‚РЅРѕРµ СЃРѕР±С‹С‚РёРµ',
        timestampMs: now + 88 * 60 * 1000,
        scheduled: true,
        noisy: false,
      },
    ];
  }
}

