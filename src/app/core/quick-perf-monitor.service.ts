import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { EnvironmentService } from './environment.service';

const PERF_STORAGE_KEY = 'lemon-quick:perf';
const MAX_SAMPLES = 250;
const MAX_TRACE_EVENTS = 120;

interface PerfBucketState {
  calls: number;
  totalMs: number;
  maxMs: number;
  totalBytes: number;
  samples: number[];
}

export interface PerfBucketReport {
  bucket: string;
  calls: number;
  callsPerMin: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
  totalMs: number;
  totalKB: number;
}

export interface PerfTraceEvent {
  atSec: number;
  bucket: string;
  durationMs: number;
  detail?: string;
}

export interface PerfSnapshotReport {
  app: 'lemon-quick';
  enabled: boolean;
  elapsedSec: number;
  cdCycles: number;
  cdPerMin: number;
  domNodes: number;
  imgCount: number;
  longTasks: {
    count: number;
    maxMs: number;
    totalBlockingMs: number;
  };
  buckets: PerfBucketReport[];
  recentEvents: PerfTraceEvent[];
}

interface CaptureBookmark {
  label: string;
  startedAt: number;
  cdCycles: number;
  longTaskCount: number;
  longTaskBlockingMs: number;
  buckets: Map<string, { calls: number; totalMs: number; totalBytes: number }>;
  traceOffset: number;
}

export interface QuickPerfCaptureResult {
  label: string;
  durationSec: number;
  cdCycles: number;
  cdPerSec: number;
  longTasks: number;
  longTaskBlockingMs: number;
  domNodes: number;
  imgCount: number;
  buckets: Record<string, { calls: number; totalMs: number; totalKB: number }>;
  events: PerfTraceEvent[];
}

interface WindowQuickPerfApi {
  readonly enabled: boolean;
  enable: () => void;
  disable: () => void;
  reset: () => void;
  snapshot: () => PerfSnapshotReport;
  report: () => PerfSnapshotReport;
  saveToServer: (label?: string) => Promise<{ saved: boolean; filename?: string; reason?: string }>;
  downloadReport: (label?: string) => void;
  startCapture: (label?: string) => void;
  stopCapture: () => QuickPerfCaptureResult | null;
}

declare global {
  interface Window {
    __lemonQuickPerf?: WindowQuickPerfApi;
  }
}

let perfEnabled = false;
let startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
let cdCycles = 0;
let longTaskCount = 0;
let longTaskMaxMs = 0;
let longTaskBlockingMs = 0;
const buckets = new Map<string, PerfBucketState>();
const traceEvents: PerfTraceEvent[] = [];
let activeCapture: CaptureBookmark | null = null;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function getOrCreateBucket(name: string): PerfBucketState {
  let state = buckets.get(name);
  if (!state) {
    state = { calls: 0, totalMs: 0, maxMs: 0, totalBytes: 0, samples: [] };
    buckets.set(name, state);
  }
  return state;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function pushTrace(bucket: string, durationMs: number, detail?: string): void {
  traceEvents.push({
    atSec: Number(((nowMs() - startedAt) / 1000).toFixed(2)),
    bucket,
    durationMs: Number(durationMs.toFixed(2)),
    ...(detail ? { detail } : {}),
  });
  if (traceEvents.length > MAX_TRACE_EVENTS) {
    traceEvents.shift();
  }
}

export function isQuickPerfEnabled(): boolean {
  return perfEnabled;
}

export function perfCount(bucket: string, delta = 1, extraBytes = 0, detail?: string): void {
  if (!perfEnabled) return;
  const state = getOrCreateBucket(bucket);
  state.calls += delta;
  state.totalBytes += extraBytes;
  if (detail) {
    pushTrace(bucket, 0, detail);
  }
}

export function perfRecordDuration(
  bucket: string,
  durationMs: number,
  extraBytes = 0,
  detail?: string,
): void {
  if (!perfEnabled) return;
  const state = getOrCreateBucket(bucket);
  state.calls += 1;
  state.totalMs += durationMs;
  if (durationMs > state.maxMs) state.maxMs = durationMs;
  state.totalBytes += extraBytes;
  state.samples.push(durationMs);
  if (state.samples.length > MAX_SAMPLES) state.samples.shift();
  pushTrace(bucket, durationMs, detail);
}

export function perfMeasure<T>(bucket: string, fn: () => T, detail?: string): T {
  if (!perfEnabled) return fn();
  const t0 = nowMs();
  try {
    return fn();
  } finally {
    perfRecordDuration(bucket, nowMs() - t0, 0, detail);
  }
}

export async function perfMeasureAsync<T>(
  bucket: string,
  fn: () => Promise<T>,
  detail?: string,
  estimateBytes?: (result: T) => number,
): Promise<T> {
  if (!perfEnabled) return fn();
  const t0 = nowMs();
  try {
    const res = await fn();
    const bytes = estimateBytes ? estimateBytes(res) : 0;
    perfRecordDuration(bucket, nowMs() - t0, bytes, detail);
    return res;
  } catch (err) {
    perfRecordDuration(`${bucket}.error`, nowMs() - t0, 0, detail);
    throw err;
  }
}

export function perfMarkAction(bucket: string, detail?: string): void {
  if (!perfEnabled) return;
  perfCount(bucket, 1, 0, detail);
}

export function buildQuickPerfSnapshot(): PerfSnapshotReport {
  const elapsedSec = Math.max(0.001, (nowMs() - startedAt) / 1000);
  const perMinFactor = 60 / elapsedSec;
  const rows: PerfBucketReport[] = Array.from(buckets.entries())
    .map(([bucket, state]) => {
      const sorted = [...state.samples].sort((a, b) => a - b);
      const timedCount = state.samples.length;
      return {
        bucket,
        calls: state.calls,
        callsPerMin: Number((state.calls * perMinFactor).toFixed(1)),
        avgMs: timedCount > 0 ? Number((state.totalMs / state.calls).toFixed(2)) : 0,
        p95Ms: percentile(sorted, 95),
        maxMs: Number(state.maxMs.toFixed(2)),
        totalMs: Number(state.totalMs.toFixed(2)),
        totalKB: Number((state.totalBytes / 1024).toFixed(1)),
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs || b.calls - a.calls);

  const domNodes = typeof document !== 'undefined' ? document.querySelectorAll('*').length : 0;
  const imgCount = typeof document !== 'undefined' ? document.querySelectorAll('img').length : 0;

  return {
    app: 'lemon-quick',
    enabled: perfEnabled,
    elapsedSec: Number(elapsedSec.toFixed(1)),
    cdCycles,
    cdPerMin: Number((cdCycles * perMinFactor).toFixed(1)),
    domNodes,
    imgCount,
    longTasks: {
      count: longTaskCount,
      maxMs: Number(longTaskMaxMs.toFixed(1)),
      totalBlockingMs: Number(longTaskBlockingMs.toFixed(1)),
    },
    buckets: rows,
    recentEvents: traceEvents.slice(-40),
  };
}

function resetCounters(): void {
  startedAt = nowMs();
  cdCycles = 0;
  longTaskCount = 0;
  longTaskMaxMs = 0;
  longTaskBlockingMs = 0;
  buckets.clear();
  traceEvents.length = 0;
  activeCapture = null;
}

@Injectable({ providedIn: 'root' })
export class QuickPerfMonitorService implements OnDestroy {
  private readonly ngZone = inject(NgZone);
  private readonly env = inject(EnvironmentService);
  private zoneSub: Subscription | null = null;
  private longTaskObserver: PerformanceObserver | null = null;

  readonly enabled = signal(false);

  constructor() {
    if (typeof window === 'undefined') return;
    const shouldEnable = this.resolveInitialEnabled();
    this.exposeWindowApi();
    if (shouldEnable) {
      this.enable(false);
    }
  }

  private resolveInitialEnabled(): boolean {
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('perf');
      if (q === '1' || q === 'true') {
        window.localStorage.setItem(PERF_STORAGE_KEY, '1');
        return true;
      }
      if (q === '0' || q === 'false') {
        window.localStorage.removeItem(PERF_STORAGE_KEY);
        return false;
      }
      return window.localStorage.getItem(PERF_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private exposeWindowApi(): void {
    window.__lemonQuickPerf = {
      get enabled() {
        return perfEnabled;
      },
      enable: () => this.enable(true),
      disable: () => this.disable(),
      reset: () => resetCounters(),
      snapshot: () => buildQuickPerfSnapshot(),
      report: () => this.printReport(),
      saveToServer: (label?: string) => this.saveToServer(label),
      downloadReport: (label?: string) => this.downloadReport(label),
      startCapture: (label = 'capture') => this.startCapture(label),
      stopCapture: () => this.stopCapture(),
    };
  }

  enable(persist = true): void {
    if (persist) {
      try {
        window.localStorage.setItem(PERF_STORAGE_KEY, '1');
      } catch {
        // ignore storage restrictions
      }
    }
    if (perfEnabled) return;
    perfEnabled = true;
    this.enabled.set(true);
    resetCounters();
    this.attachObservers();
    console.info('[LemonQuick Perf] Telemetry enabled. Run window.__lemonQuickPerf.report() to inspect.');
  }

  disable(): void {
    perfEnabled = false;
    this.enabled.set(false);
    this.detachObservers();
    try {
      window.localStorage.removeItem(PERF_STORAGE_KEY);
    } catch {
      // ignore storage restrictions
    }
  }

  reset(): void {
    resetCounters();
  }

  snapshot(): PerfSnapshotReport {
    return buildQuickPerfSnapshot();
  }

  async saveToServer(label = 'quick-walkthrough'): Promise<{ saved: boolean; filename?: string; reason?: string }> {
    const frontend = buildQuickPerfSnapshot();
    const url = typeof window !== 'undefined' ? window.location.href : null;
    const base = this.env.boardsApiBase().replace(/\/+$/, '');
    try {
      const resp = await fetch(`${base}/health/perf/dump`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, url, frontend }),
      });
      if (!resp.ok) {
        return { saved: false, reason: `HTTP ${resp.status}` };
      }
      return (await resp.json()) as { saved: boolean; filename?: string; reason?: string };
    } catch (err) {
      return { saved: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  downloadReport(label = 'quick-perf'): void {
    if (typeof document === 'undefined') return;
    const snap = buildQuickPerfSnapshot();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `lemon-quick-${label}-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2_000);
  }

  async resetAll(): Promise<void> {
    resetCounters();
    const base = this.env.boardsApiBase().replace(/\/+$/, '');
    try {
      await fetch(`${base}/health/perf/reset`, { method: 'POST' });
    } catch {
      // ignore backend reset failure
    }
  }

  private attachObservers(): void {
    this.detachObservers();
    this.ngZone.runOutsideAngular(() => {
      this.zoneSub = this.ngZone.onMicrotaskEmpty.subscribe(() => {
        if (!perfEnabled) return;
        cdCycles += 1;
      });
      if (typeof PerformanceObserver !== 'undefined') {
        try {
          this.longTaskObserver = new PerformanceObserver((list) => {
            if (!perfEnabled) return;
            for (const entry of list.getEntries()) {
              longTaskCount += 1;
              if (entry.duration > longTaskMaxMs) longTaskMaxMs = entry.duration;
              longTaskBlockingMs += Math.max(0, entry.duration - 50);
            }
          });
          this.longTaskObserver.observe({ type: 'longtask', buffered: true });
        } catch {
          this.longTaskObserver = null;
        }
      }
    });
  }

  private detachObservers(): void {
    this.zoneSub?.unsubscribe();
    this.zoneSub = null;
    this.longTaskObserver?.disconnect();
    this.longTaskObserver = null;
  }

  private startCapture(label: string): void {
    if (!perfEnabled) this.enable(false);
    const snapBuckets = new Map<string, { calls: number; totalMs: number; totalBytes: number }>();
    for (const [k, v] of buckets.entries()) {
      snapBuckets.set(k, { calls: v.calls, totalMs: v.totalMs, totalBytes: v.totalBytes });
    }
    activeCapture = {
      label,
      startedAt: nowMs(),
      cdCycles,
      longTaskCount,
      longTaskBlockingMs,
      buckets: snapBuckets,
      traceOffset: traceEvents.length,
    };
  }

  private stopCapture(): QuickPerfCaptureResult | null {
    if (!activeCapture) return null;
    const cap = activeCapture;
    activeCapture = null;
    const durationSec = Math.max(0.001, (nowMs() - cap.startedAt) / 1000);
    const deltaCd = cdCycles - cap.cdCycles;
    const deltaLongTasks = longTaskCount - cap.longTaskCount;
    const deltaLongBlocking = longTaskBlockingMs - cap.longTaskBlockingMs;
    const deltaBuckets: Record<string, { calls: number; totalMs: number; totalKB: number }> = {};
    for (const [k, v] of buckets.entries()) {
      const prev = cap.buckets.get(k);
      const calls = v.calls - (prev?.calls ?? 0);
      const totalMs = v.totalMs - (prev?.totalMs ?? 0);
      const totalBytes = v.totalBytes - (prev?.totalBytes ?? 0);
      if (calls > 0 || totalMs > 0 || totalBytes > 0) {
        deltaBuckets[k] = {
          calls,
          totalMs: Number(totalMs.toFixed(2)),
          totalKB: Number((totalBytes / 1024).toFixed(1)),
        };
      }
    }
    const result: QuickPerfCaptureResult = {
      label: cap.label,
      durationSec: Number(durationSec.toFixed(2)),
      cdCycles: deltaCd,
      cdPerSec: Number((deltaCd / durationSec).toFixed(2)),
      longTasks: deltaLongTasks,
      longTaskBlockingMs: Number(deltaLongBlocking.toFixed(1)),
      domNodes: typeof document !== 'undefined' ? document.querySelectorAll('*').length : 0,
      imgCount: typeof document !== 'undefined' ? document.querySelectorAll('img').length : 0,
      buckets: deltaBuckets,
      events: traceEvents.slice(cap.traceOffset),
    };
    console.info(`[LemonQuick Perf] Capture "${result.label}" (${result.durationSec}s):`, result);
    return result;
  }

  private printReport(): PerfSnapshotReport {
    const snap = buildQuickPerfSnapshot();
    console.group(
      `[LemonQuick Perf] ${snap.elapsedSec}s | CD: ${snap.cdCycles} (${snap.cdPerMin}/min) | DOM: ${snap.domNodes} (${snap.imgCount} img) | LongTasks: ${snap.longTasks.count} (TBT ${snap.longTasks.totalBlockingMs}ms, max ${snap.longTasks.maxMs}ms)`,
    );
    if (snap.buckets.length) console.table(snap.buckets);
    console.groupEnd();
    return snap;
  }

  ngOnDestroy(): void {
    this.detachObservers();
  }
}
