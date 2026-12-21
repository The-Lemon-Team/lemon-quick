import { ChangeDetectionStrategy, Component, NgZone, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { MobileBridgeService } from '../../core/mobile-bridge.service';
import { QuickPerfMonitorService } from '../../core/quick-perf-monitor.service';

interface PerfHudSummary {
  cdCycles: number;
  longTasks: number;
  domNodes: number;
  imgCount: number;
  apiCalls: number;
  actions: number;
  modals: number;
}

@Component({
  selector: 'app-perf-hud',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './perf-hud.component.html',
})
export class PerfHudComponent implements OnInit, OnDestroy {
  readonly perf = inject(QuickPerfMonitorService);
  readonly mobile = inject(MobileBridgeService);
  private readonly ngZone = inject(NgZone);
  private timer: ReturnType<typeof setInterval> | null = null;

  readonly saving = signal(false);
  readonly statusText = signal('');
  readonly collapsed = signal(this.mobile.isMobileMode());
  readonly summary = signal<PerfHudSummary>({
    cdCycles: 0,
    longTasks: 0,
    domNodes: 0,
    imgCount: 0,
    apiCalls: 0,
    actions: 0,
    modals: 0,
  });

  ngOnInit(): void {
    this.refreshSummary();
    this.ngZone.runOutsideAngular(() => {
      this.timer = setInterval(() => {
        const next = this.readSummary();
        const cur = this.summary();
        if (
          next.cdCycles !== cur.cdCycles ||
          next.longTasks !== cur.longTasks ||
          next.domNodes !== cur.domNodes ||
          next.imgCount !== cur.imgCount ||
          next.apiCalls !== cur.apiCalls ||
          next.actions !== cur.actions ||
          next.modals !== cur.modals
        ) {
          this.ngZone.run(() => this.summary.set(next));
        }
      }, 1500);
    });
  }

  ngOnDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  toggleCollapsed(): void {
    this.collapsed.update((v) => !v);
  }

  async saveReport(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      const res = await this.perf.saveToServer('quick-walkthrough');
      if (res.saved && res.filename) {
        this.statusText.set(`✓ ${res.filename}`);
      } else if (this.mobile.isNative) {
        const json = JSON.stringify(this.perf.snapshot(), null, 2);
        try {
          await navigator.clipboard?.writeText(json);
          this.statusText.set('✓ JSON в буфере');
        } catch {
          this.statusText.set('✓ В console');
          this.perf.snapshot();
        }
      } else {
        this.perf.downloadReport('walkthrough');
        this.statusText.set('✓ JSON скачан');
      }
    } finally {
      this.saving.set(false);
    }
  }

  async resetCounters(): Promise<void> {
    await this.perf.resetAll();
    this.statusText.set('сброшено');
    this.refreshSummary();
  }

  private refreshSummary(): void {
    this.summary.set(this.readSummary());
  }

  private readSummary(): PerfHudSummary {
    const snap = this.perf.snapshot();
    let apiCalls = 0;
    let actions = 0;
    let modals = 0;
    for (const b of snap.buckets) {
      if (b.bucket.startsWith('api.')) apiCalls += b.calls;
      else if (b.bucket.startsWith('ui.') || b.bucket.startsWith('store.selectBoard')) actions += b.calls;
      else if (b.bucket.startsWith('modal.') || b.bucket.startsWith('lightbox.')) modals += b.calls;
    }
    return {
      cdCycles: snap.cdCycles,
      longTasks: snap.longTasks.count,
      domNodes: snap.domNodes,
      imgCount: snap.imgCount,
      apiCalls,
      actions,
      modals,
    };
  }
}
