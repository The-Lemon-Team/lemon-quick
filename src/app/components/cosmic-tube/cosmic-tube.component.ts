import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CosmicDomainKind, CosmicEventItem, ProjectedCosmicChip } from '../../core/chat-types';
import {
  COSMIC_DOMAIN_META,
  COSMIC_NOW_Y_PERCENT,
  COSMIC_RULER_TICKS,
} from '../../core/cosmic-tube.utils';

@Component({
  selector: 'app-cosmic-tube',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cosmic-tube.component.html',
})
export class CosmicTubeComponent {
  readonly chips = input<ProjectedCosmicChip[]>([]);
  readonly connected = input(false);
  readonly slim = input(false);
  readonly paused = input(false);
  readonly showNoisy = input(false);
  readonly activeDomain = input<CosmicDomainKind | 'all'>('all');
  readonly selectedEvent = input<CosmicEventItem | null>(null);
  readonly totalPublished = input(0);
  readonly mobileMode = input(false);

  readonly togglePause = output<void>();
  readonly toggleNoisy = output<void>();
  readonly spawnSample = output<void>();
  readonly domainChange = output<CosmicDomainKind | 'all'>();
  readonly selectChip = output<string | null>();
  readonly back = output<void>();

  readonly rulerTicks = COSMIC_RULER_TICKS;
  readonly nowYPercent = COSMIC_NOW_Y_PERCENT;

  readonly domainFilters = Object.values(COSMIC_DOMAIN_META);

  readonly selectedPayloadPreview = computed(() => {
    const ev = this.selectedEvent();
    if (!ev?.raw?.payload) return null;
    try {
      const text = JSON.stringify(ev.raw.payload, null, 2);
      return text.length > 360 ? `${text.slice(0, 356)}…` : text;
    } catch {
      return null;
    }
  });

  formatAbsoluteTime(ms: number): string {
    try {
      return new Intl.DateTimeFormat('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(ms));
    } catch {
      return '';
    }
  }
}
