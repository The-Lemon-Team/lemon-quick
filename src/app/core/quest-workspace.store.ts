import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  CreateQuestTemplateInput,
  CreateTaskFromQuestInput,
  LinkQuestToTaskInput,
  QuestDailyRunView,
  QuestDayBundleView,
  QuestExecutionMode,
  QuestKind,
  QuestStatus,
  QuestStepRunView,
} from '@lemon/boards-sdk';
import { BoardsChatApiService } from './boards-chat-api.service';
import { EnvironmentService } from './environment.service';
import { MobileBridgeService } from './mobile-bridge.service';
import { perfMarkAction } from './quick-perf-monitor.service';

export interface QuestBoardProgressChip {
  dateKey: string;
  overallPercent: number;
  needsReview: number;
  totalItems: number;
  doneItems: number;
}

export interface TasksBridgeBoardSummary {
  id: string;
  title: string;
  keyPrefix?: string;
}

export interface TasksBridgeTaskSummary {
  id: string;
  key: string;
  boardId: string;
  title: string;
  status: string;
  todoItems?: Array<{ id: string; title: string; completed: boolean; itemStatus?: string }>;
}

const CACHE_PREFIX = 'lemon_quick_quests_day_v1:';
const SUMMARIES_KEY = 'lemon_quick_quests_summaries_v1';

export function todayLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftLocalDateKey(dateKey: string, deltaDays: number): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return todayLocalDateKey();
  }
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + deltaDays);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function summarizeBundle(bundle: QuestDayBundleView): QuestBoardProgressChip {
  const totalItems =
    bundle.summary.routineTotal +
    bundle.summary.checklistStepsTotal +
    bundle.summary.habitTotal;
  const doneItems =
    bundle.summary.routineCompleted +
    bundle.summary.checklistStepsCompleted +
    bundle.summary.habitCompletedToday;
  return {
    dateKey: bundle.dateKey,
    overallPercent: bundle.summary.overallPercent,
    needsReview: bundle.summary.checklistNeedsReview,
    totalItems,
    doneItems,
  };
}

@Injectable({ providedIn: 'root' })
export class QuestWorkspaceStore implements OnDestroy {
  private readonly api = inject(BoardsChatApiService);
  private readonly env = inject(EnvironmentService);
  private readonly mobile = inject(MobileBridgeService);

  private readonly unsubs: Array<() => void> = [];
  private loadSeq = 0;

  readonly activeSlug = signal<string | null>(null);
  readonly dateKey = signal<string>(todayLocalDateKey());
  readonly bundle = signal<QuestDayBundleView | null>(null);
  readonly loading = signal(false);
  readonly syncingTasks = signal(false);
  readonly creating = signal(false);
  readonly seedingPreset = signal(false);
  readonly busyIds = signal<ReadonlySet<string>>(new Set());
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly kindFilter = signal<'ALL' | QuestKind>('ALL');
  readonly boardSummaries = signal<Record<string, QuestBoardProgressChip>>(this.loadSummaries());

  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  readonly isToday = computed(() => this.dateKey() === todayLocalDateKey());

  readonly hasAnyQuests = computed(() => {
    const b = this.bundle();
    if (!b) return false;
    return b.routines.length + b.checklists.length + b.habits.length > 0;
  });

  readonly totalQuestsCount = computed(() => {
    const b = this.bundle();
    if (!b) return 0;
    return b.routines.length + b.checklists.length + b.habits.length;
  });

  readonly needsReviewCount = computed(() => this.bundle()?.summary.checklistNeedsReview ?? 0);

  constructor() {
    this.unsubs.push(
      this.mobile.subscribeAppLifecycle((isActive) => {
        if (isActive && this.activeSlug()) {
          void this.refresh(true);
        }
      }),
      this.mobile.subscribeNetworkReconnect(() => {
        if (this.activeSlug()) {
          void this.refresh(true);
        }
      }),
    );
  }

  ngOnDestroy(): void {
    for (const fn of this.unsubs) fn();
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
  }

  getBoardSummary(slug: string): QuestBoardProgressChip | null {
    const entry = this.boardSummaries()[slug];
    if (!entry) return null;
    if (entry.dateKey !== todayLocalDateKey()) return null;
    return entry;
  }

  async openBoard(slug: string, dateKey?: string): Promise<void> {
    const targetDate = dateKey || this.dateKey() || todayLocalDateKey();
    const changedSlug = this.activeSlug() !== slug;
    this.activeSlug.set(slug);
    this.dateKey.set(targetDate);
    this.error.set(null);
    perfMarkAction('quests.openBoard', `${slug}@${targetDate}`);

    const cached = this.readDayCache(slug, targetDate);
    if (cached) {
      this.bundle.set(cached);
    } else if (changedSlug) {
      this.bundle.set(null);
    }

    await this.fetchDay(slug, targetDate, !cached);
  }

  async setDate(nextDateKey: string): Promise<void> {
    const slug = this.activeSlug();
    this.dateKey.set(nextDateKey);
    if (!slug) return;
    const cached = this.readDayCache(slug, nextDateKey);
    if (cached) {
      this.bundle.set(cached);
    }
    await this.fetchDay(slug, nextDateKey, !cached);
  }

  async shiftDate(deltaDays: number): Promise<void> {
    await this.setDate(shiftLocalDateKey(this.dateKey(), deltaDays));
  }

  async goToday(): Promise<void> {
    await this.setDate(todayLocalDateKey());
  }

  async refresh(silent = false): Promise<void> {
    const slug = this.activeSlug();
    if (!slug) return;
    await this.fetchDay(slug, this.dateKey(), !silent);
  }

  async applyStarterPreset(): Promise<void> {
    const slug = this.activeSlug();
    if (!slug || this.seedingPreset()) return;
    this.seedingPreset.set(true);
    this.error.set(null);
    try {
      const next = await this.api.applyQuestStarterPreset(slug, this.dateKey());
      this.applyBundle(next);
      void this.mobile.notifyHaptic('success');
      this.showNotice('Стартовый набор квестов добавлен');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.seedingPreset.set(false);
    }
  }

  async createQuest(input: CreateQuestTemplateInput): Promise<boolean> {
    const slug = this.activeSlug();
    if (!slug || this.creating()) return false;
    this.creating.set(true);
    this.error.set(null);
    try {
      await this.api.createQuestTemplate(slug, input);
      await this.fetchDay(slug, this.dateKey(), false);
      void this.mobile.notifyHaptic('success');
      this.showNotice(`Квест «${input.title}» создан`);
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.creating.set(false);
    }
  }

  async deleteQuest(templateId: string, title?: string): Promise<void> {
    const slug = this.activeSlug();
    if (!slug) return;
    this.setBusy(templateId, true);
    this.error.set(null);
    try {
      await this.api.deleteQuestTemplate(slug, templateId);
      await this.fetchDay(slug, this.dateKey(), false);
      void this.mobile.tapHaptic('medium');
      this.showNotice(title ? `Квест «${title}» удалён` : 'Квест удалён');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.setBusy(templateId, false);
    }
  }

  async toggleRunStatus(
    run: QuestDailyRunView,
    explicitStatus?: QuestStatus,
  ): Promise<void> {
    const slug = this.activeSlug();
    if (!slug) return;
    const nextStatus: QuestStatus =
      explicitStatus ?? (run.status === 'DONE' ? 'OPEN' : 'DONE');
    perfMarkAction('quests.toggleRun', `${run.templateId}:${nextStatus}`);

    // Optimistic UI update
    const prevBundle = this.bundle();
    if (prevBundle) {
      this.bundle.set(this.patchRunStatusLocal(prevBundle, run.templateId, nextStatus));
    }
    this.setBusy(run.templateId, true);
    this.error.set(null);
    void this.mobile.tapHaptic(nextStatus === 'DONE' ? 'medium' : 'light');

    try {
      const res = await this.api.toggleQuestRun(slug, run.templateId, {
        dateKey: this.dateKey(),
        status: nextStatus,
      });
      await this.applyReturnedBundleOrFetch(res, slug);
      if (nextStatus === 'DONE' && this.bundle()?.summary.overallPercent === 100) {
        void this.mobile.notifyHaptic('success');
      }
    } catch (err) {
      if (prevBundle) this.bundle.set(prevBundle);
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.setBusy(run.templateId, false);
    }
  }

  async updateStep(
    run: QuestDailyRunView,
    step: QuestStepRunView,
    patch: { status?: QuestStatus; executionMode?: QuestExecutionMode; artifactNote?: string | null },
  ): Promise<void> {
    const slug = this.activeSlug();
    if (!slug) return;
    const busyKey = `${run.id}:${step.stepId}`;
    perfMarkAction('quests.updateStep', `${step.stepId}:${patch.status || patch.executionMode || 'note'}`);

    // Optimistic step patch
    const prevBundle = this.bundle();
    if (prevBundle) {
      this.bundle.set(this.patchStepLocal(prevBundle, run.id, step.stepId, patch));
    }
    this.setBusy(busyKey, true);
    this.error.set(null);
    void this.mobile.tapHaptic(patch.status === 'DONE' ? 'medium' : 'light');

    try {
      const res = await this.api.updateQuestStepRun(slug, run.id, step.stepId, patch);
      await this.applyReturnedBundleOrFetch(res, slug);
      const updatedRun = this.bundle()?.checklists.find((c) => c.id === run.id);
      if (patch.status === 'DONE' && updatedRun && updatedRun.progress.percent === 100) {
        void this.mobile.notifyHaptic('success');
      }
    } catch (err) {
      if (prevBundle) this.bundle.set(prevBundle);
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.setBusy(busyKey, false);
    }
  }

  async publishRunToFeed(run: QuestDailyRunView): Promise<boolean> {
    const slug = this.activeSlug();
    if (!slug) return false;
    const key = `pub:${run.id}`;
    this.setBusy(key, true);
    this.error.set(null);
    try {
      await this.api.publishQuestRunToNote(slug, run.id);
      await this.fetchDay(slug, this.dateKey(), false);
      void this.mobile.notifyHaptic('success');
      this.showNotice('Сводка квеста опубликована в ленту');
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.setBusy(key, false);
    }
  }

  async syncTasks(): Promise<void> {
    const slug = this.activeSlug();
    if (!slug || this.syncingTasks()) return;
    this.syncingTasks.set(true);
    this.error.set(null);
    perfMarkAction('quests.syncTasks', slug);
    try {
      const res = await this.api.syncQuestTasks(slug, this.dateKey());
      this.applyBundle(res.bundle);
      if (!res.reachable) {
        this.showNotice('Lemon Tasks недоступен — показаны сохранённые статусы');
      } else if (res.updatedLinks > 0) {
        this.showNotice(`Синхронизировано связей Lemon Tasks: ${res.updatedLinks}`);
      } else {
        this.showNotice('Статусы Lemon Tasks актуальны');
      }
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.syncingTasks.set(false);
    }
  }

  async linkTask(input: LinkQuestToTaskInput): Promise<boolean> {
    const slug = this.activeSlug();
    if (!slug) return false;
    this.error.set(null);
    try {
      const res = await this.api.linkQuestToTask(slug, input);
      await this.applyReturnedBundleOrFetch(res, slug);
      void this.mobile.notifyHaptic('success');
      this.showNotice(`Привязана задача ${input.taskKey}`);
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async createAndLinkTask(input: CreateTaskFromQuestInput): Promise<boolean> {
    const slug = this.activeSlug();
    if (!slug) return false;
    this.error.set(null);
    try {
      const res = await this.api.createAndLinkQuestTask(slug, input);
      const maybeBundle =
        res && typeof res === 'object' && 'bundle' in res
          ? (res as { bundle?: unknown }).bundle
          : res;
      await this.applyReturnedBundleOrFetch(maybeBundle, slug);
      void this.mobile.notifyHaptic('success');
      this.showNotice('Задача создана в Lemon Tasks и привязана');
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  isBusy(key: string): boolean {
    return this.busyIds().has(key);
  }

  showNotice(msg: string): void {
    this.notice.set(msg);
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      if (this.notice() === msg) this.notice.set(null);
    }, 2600);
  }

  private async fetchDay(slug: string, dateKey: string, showSpinner: boolean): Promise<void> {
    const seq = ++this.loadSeq;
    if (showSpinner) this.loading.set(true);
    try {
      const data = await this.api.getQuestDay(slug, dateKey, false);
      if (seq !== this.loadSeq || this.activeSlug() !== slug || this.dateKey() !== dateKey) {
        return;
      }
      this.applyBundle(data);
    } catch (err) {
      if (seq === this.loadSeq) {
        this.error.set(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === this.loadSeq) this.loading.set(false);
    }
  }

  private async applyReturnedBundleOrFetch(candidate: unknown, slug: string): Promise<void> {
    const b = candidate as Partial<QuestDayBundleView> | null | undefined;
    if (
      b &&
      typeof b === 'object' &&
      Array.isArray(b.routines) &&
      Array.isArray(b.checklists) &&
      Array.isArray(b.habits) &&
      b.summary
    ) {
      this.applyBundle(b as QuestDayBundleView);
      return;
    }
    await this.fetchDay(slug, this.dateKey(), false);
  }

  private applyBundle(data: QuestDayBundleView): void {
    if (
      !data ||
      !Array.isArray(data.routines) ||
      !Array.isArray(data.checklists) ||
      !Array.isArray(data.habits) ||
      !data.summary
    ) {
      return;
    }
    this.bundle.set(data);
    this.writeDayCache(data.boardSlug, data.dateKey, data);
    if (data.dateKey === todayLocalDateKey()) {
      const next = {
        ...this.boardSummaries(),
        [data.boardSlug]: summarizeBundle(data),
      };
      this.boardSummaries.set(next);
      this.saveSummaries(next);
    }
  }

  private setBusy(key: string, busy: boolean): void {
    this.busyIds.update((curr) => {
      const next = new Set(curr);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  private patchRunStatusLocal(
    b: QuestDayBundleView,
    templateId: string,
    status: QuestStatus,
  ): QuestDayBundleView {
    const updateList = (list: QuestDailyRunView[]) =>
      list.map((r) =>
        r.templateId === templateId
          ? {
              ...r,
              status,
              progress: {
                ...r.progress,
                completed: status === 'DONE' ? r.progress.total : 0,
                percent: status === 'DONE' ? 100 : 0,
              },
            }
          : r,
      );
    const routines = updateList(b.routines);
    const habits = updateList(b.habits);
    const routineCompleted = routines.filter((r) => r.status === 'DONE').length;
    const habitCompletedToday = habits.filter((h) => h.status === 'DONE').length;
    const total = b.summary.routineTotal + b.summary.checklistStepsTotal + b.summary.habitTotal;
    const done = routineCompleted + b.summary.checklistStepsCompleted + habitCompletedToday;
    return {
      ...b,
      routines,
      habits,
      summary: {
        ...b.summary,
        routineCompleted,
        habitCompletedToday,
        overallPercent: total > 0 ? Math.round((done / total) * 100) : 0,
      },
    };
  }

  private patchStepLocal(
    b: QuestDayBundleView,
    runId: string,
    stepId: string,
    patch: { status?: QuestStatus; executionMode?: QuestExecutionMode; artifactNote?: string | null },
  ): QuestDayBundleView {
    const checklists = b.checklists.map((run) => {
      if (run.id !== runId) return run;
      const steps = run.steps.map((s) =>
        s.stepId === stepId
          ? {
              ...s,
              ...(patch.status ? { status: patch.status } : {}),
              ...(patch.executionMode ? { executionMode: patch.executionMode } : {}),
              ...(patch.artifactNote !== undefined ? { artifactNote: patch.artifactNote } : {}),
            }
          : s,
      );
      const completed = steps.filter((s) => s.status === 'DONE').length;
      const needsReview = steps.filter((s) => s.status === 'NEEDS_REVIEW').length;
      const delegated = steps.filter((s) => s.status === 'DELEGATED').length;
      const total = steps.length;
      return {
        ...run,
        steps,
        progress: {
          total,
          completed,
          needsReview,
          delegated,
          percent: total > 0 ? Math.round((completed / total) * 100) : 0,
        },
      };
    });
    const checklistStepsTotal = checklists.reduce((acc, c) => acc + c.progress.total, 0);
    const checklistStepsCompleted = checklists.reduce((acc, c) => acc + c.progress.completed, 0);
    const checklistNeedsReview = checklists.reduce((acc, c) => acc + c.progress.needsReview, 0);
    const total = b.summary.routineTotal + checklistStepsTotal + b.summary.habitTotal;
    const done = b.summary.routineCompleted + checklistStepsCompleted + b.summary.habitCompletedToday;
    return {
      ...b,
      checklists,
      summary: {
        ...b.summary,
        checklistStepsTotal,
        checklistStepsCompleted,
        checklistNeedsReview,
        overallPercent: total > 0 ? Math.round((done / total) * 100) : 0,
      },
    };
  }

  private cacheKey(slug: string, dateKey: string): string {
    return `${CACHE_PREFIX}${this.env.activeKey()}:${slug}:${dateKey}`;
  }

  private readDayCache(slug: string, dateKey: string): QuestDayBundleView | null {
    try {
      const raw = localStorage.getItem(this.cacheKey(slug, dateKey));
      return raw ? (JSON.parse(raw) as QuestDayBundleView) : null;
    } catch {
      return null;
    }
  }

  private writeDayCache(slug: string, dateKey: string, data: QuestDayBundleView): void {
    try {
      localStorage.setItem(this.cacheKey(slug, dateKey), JSON.stringify(data));
    } catch {
      // ignore storage quota
    }
  }

  private loadSummaries(): Record<string, QuestBoardProgressChip> {
    try {
      const raw = localStorage.getItem(SUMMARIES_KEY);
      return raw ? (JSON.parse(raw) as Record<string, QuestBoardProgressChip>) : {};
    } catch {
      return {};
    }
  }

  private saveSummaries(data: Record<string, QuestBoardProgressChip>): void {
    try {
      localStorage.setItem(SUMMARIES_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }
}
