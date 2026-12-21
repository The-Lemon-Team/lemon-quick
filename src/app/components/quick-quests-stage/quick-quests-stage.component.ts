import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  CreateQuestTemplateInput,
  QuestDailyRunView,
  QuestDaySlot,
  QuestExecutionMode,
  QuestKind,
  QuestStepConfig,
  QuestStepRunView,
} from '@lemon/boards-sdk';
import { BoardsChatApiService } from '../../core/boards-chat-api.service';
import { MobileBridgeService } from '../../core/mobile-bridge.service';
import { perfMarkAction } from '../../core/quick-perf-monitor.service';
import {
  QuestWorkspaceStore,
  TasksBridgeBoardSummary,
  TasksBridgeTaskSummary,
  todayLocalDateKey,
} from '../../core/quest-workspace.store';

interface RoutineSlotGroup {
  slot: QuestDaySlot;
  icon: string;
  label: string;
  runs: QuestDailyRunView[];
  doneCount: number;
}

const SLOT_ORDER: readonly { slot: QuestDaySlot; icon: string; label: string }[] = [
  { slot: 'MORNING', icon: '🌅', label: 'Утро' },
  { slot: 'DAY', icon: '☀️', label: 'День' },
  { slot: 'EVENING', icon: '🌙', label: 'Вечер' },
  { slot: 'ANYTIME', icon: '✨', label: 'В любое время' },
];

const QUEST_EMOJI_PRESETS: Record<QuestKind, readonly string[]> = {
  ROUTINE: ['⏰', '🦷', '🍳', '🥗', '🚿', '🚶', '💊', '🌙'],
  CHECKLIST: ['🧭', '✅', '📊', '🧪', '🚀', '📋', '🔍', '🤖'],
  HABIT_TREND: ['💻', '📚', '🏃', '🧘', '🎸', '💧', '✍️', '🔥'],
};

const WEEKDAY_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const MONTH_RU = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

@Component({
  selector: 'app-quick-quests-stage',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './quick-quests-stage.component.html',
})
export class QuickQuestsStageComponent implements OnDestroy {
  readonly quests = inject(QuestWorkspaceStore);
  private readonly api = inject(BoardsChatApiService);
  private readonly mobile = inject(MobileBridgeService);
  private readonly unsubBack: () => void;

  constructor() {
    this.unsubBack = this.mobile.registerPriorityBackHandler(() => {
      if (this.taskModalRun()) {
        this.closeTaskModal();
        return true;
      }
      if (this.createOpen()) {
        this.closeCreateModal();
        return true;
      }
      return false;
    }, 110);
  }

  ngOnDestroy(): void {
    this.unsubBack();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.taskModalRun()) {
      this.closeTaskModal();
      return;
    }
    if (this.createOpen()) {
      this.closeCreateModal();
      return;
    }
    if (this.confirmDeleteId()) {
      this.confirmDeleteId.set(null);
    }
  }

  readonly compact = input(false);
  readonly mobileMode = input(false);
  readonly boardWebUrl = input<string | null>(null);

  readonly notePublished = output<void>();
  readonly switchToChat = output<void>();

  readonly collapsedChecklists = signal<ReadonlySet<string>>(new Set());
  readonly confirmDeleteId = signal<string | null>(null);

  // Create Quest Modal state
  readonly createOpen = signal(false);
  readonly draftKind = signal<QuestKind>('ROUTINE');
  readonly draftTitle = signal('');
  readonly draftDescription = signal('');
  readonly draftIcon = signal('⏰');
  readonly draftSlot = signal<QuestDaySlot>('MORNING');
  readonly draftTime = signal('09:00');
  readonly draftWeeklyTarget = signal(5);
  readonly draftExecMode = signal<QuestExecutionMode>('MANUAL');
  readonly draftStepsText = signal('');

  // Link / Create Lemon Tasks Modal state
  readonly taskModalRun = signal<QuestDailyRunView | null>(null);
  readonly taskModalTab = signal<'link' | 'create'>('link');
  readonly taskSearch = signal('');
  readonly taskSearchLoading = signal(false);
  readonly taskSearchResults = signal<TasksBridgeTaskSummary[]>([]);
  readonly taskBridgeBoards = signal<TasksBridgeBoardSummary[]>([]);
  readonly taskBridgeReachable = signal(true);
  readonly newTaskBoardId = signal('');
  readonly newTaskTitle = signal('');
  readonly taskModalBusy = signal(false);

  readonly emojiPresets = computed(() => QUEST_EMOJI_PRESETS[this.draftKind()]);

  readonly formattedDateLabel = computed(() => {
    const dk = this.quests.dateKey();
    const parts = dk.split('-').map(Number);
    if (parts.length !== 3) return dk;
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    const dayNum = dt.getDate();
    const mon = MONTH_RU[dt.getMonth()] ?? '';
    const wd = WEEKDAY_RU[dt.getDay()] ?? '';
    const today = todayLocalDateKey();
    if (dk === today) return `Сегодня, ${dayNum} ${mon}`;
    return `${wd}, ${dayNum} ${mon}`;
  });

  readonly routineGroups = computed<RoutineSlotGroup[]>(() => {
    const routines = this.quests.bundle()?.routines ?? [];
    if (!routines.length) return [];
    const bySlot = new Map<QuestDaySlot, QuestDailyRunView[]>();
    for (const run of routines) {
      const slot = run.template.daySlot || 'ANYTIME';
      const arr = bySlot.get(slot) ?? [];
      arr.push(run);
      bySlot.set(slot, arr);
    }
    const groups: RoutineSlotGroup[] = [];
    for (const meta of SLOT_ORDER) {
      const list = bySlot.get(meta.slot);
      if (list && list.length) {
        const sorted = [...list].sort((a, b) => {
          const ta = a.template.scheduledTime || '99:99';
          const tb = b.template.scheduledTime || '99:99';
          if (ta !== tb) return ta.localeCompare(tb);
          return a.template.sortOrder - b.template.sortOrder;
        });
        groups.push({
          slot: meta.slot,
          icon: meta.icon,
          label: meta.label,
          runs: sorted,
          doneCount: sorted.filter((r) => r.status === 'DONE').length,
        });
      }
    }
    return groups;
  });

  readonly showRoutines = computed(() => {
    const f = this.quests.kindFilter();
    return (f === 'ALL' || f === 'ROUTINE') && (this.quests.bundle()?.routines.length ?? 0) > 0;
  });

  readonly showChecklists = computed(() => {
    const f = this.quests.kindFilter();
    return (f === 'ALL' || f === 'CHECKLIST') && (this.quests.bundle()?.checklists.length ?? 0) > 0;
  });

  readonly showHabits = computed(() => {
    const f = this.quests.kindFilter();
    return (f === 'ALL' || f === 'HABIT_TREND') && (this.quests.bundle()?.habits.length ?? 0) > 0;
  });

  readonly filteredEmpty = computed(() => {
    if (!this.quests.hasAnyQuests()) return false;
    return !this.showRoutines() && !this.showChecklists() && !this.showHabits();
  });

  isChecklistCollapsed(runId: string): boolean {
    return this.collapsedChecklists().has(runId);
  }

  toggleChecklistCollapse(runId: string): void {
    perfMarkAction('ui.questChecklistToggle', runId);
    this.collapsedChecklists.update((set) => {
      const next = new Set(set);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }

  toggleRoutine(run: QuestDailyRunView): void {
    void this.quests.toggleRunStatus(run, run.status === 'DONE' ? 'OPEN' : 'DONE');
  }

  toggleRoutineSkip(run: QuestDailyRunView, event: Event): void {
    event.stopPropagation();
    void this.quests.toggleRunStatus(run, run.status === 'SKIPPED' ? 'OPEN' : 'SKIPPED');
  }

  toggleHabit(run: QuestDailyRunView): void {
    void this.quests.toggleRunStatus(run, run.status === 'DONE' ? 'OPEN' : 'DONE');
  }

  toggleChecklistStep(run: QuestDailyRunView, step: QuestStepRunView): void {
    const nextStatus = step.status === 'DONE' ? 'OPEN' : 'DONE';
    void this.quests.updateStep(run, step, { status: nextStatus });
  }

  confirmChecklistStep(run: QuestDailyRunView, step: QuestStepRunView, event: Event): void {
    event.stopPropagation();
    void this.quests.updateStep(run, step, { status: 'DONE' });
  }

  cycleStepMode(run: QuestDailyRunView, step: QuestStepRunView, event: Event): void {
    event.stopPropagation();
    const order: QuestExecutionMode[] = ['MANUAL', 'ASSISTED', 'DELEGATED'];
    const idx = order.indexOf(step.executionMode);
    const nextMode = order[(idx + 1) % order.length];
    const nextStatus =
      nextMode === 'DELEGATED' && step.status === 'OPEN'
        ? 'DELEGATED'
        : nextMode !== 'DELEGATED' && step.status === 'DELEGATED'
          ? 'OPEN'
          : undefined;
    void this.quests.updateStep(run, step, {
      executionMode: nextMode,
      ...(nextStatus ? { status: nextStatus } : {}),
    });
  }

  stepModeBadge(mode: QuestExecutionMode): { icon: string; label: string } {
    switch (mode) {
      case 'DELEGATED':
        return { icon: '🤖', label: 'Агенту' };
      case 'ASSISTED':
        return { icon: '🤝', label: 'Ассист.' };
      default:
        return { icon: '👤', label: 'Вручную' };
    }
  }

  habitTrendMeta(trend: 'UP' | 'STEADY' | 'DOWN'): { icon: string; label: string; cls: string } {
    switch (trend) {
      case 'UP':
        return { icon: '↗', label: 'Рост', cls: 'text-emerald-500' };
      case 'DOWN':
        return { icon: '↘', label: 'Спад', cls: 'text-amber-500' };
      default:
        return { icon: '→', label: 'Ровно', cls: 'chat-muted' };
    }
  }

  async onPublishRun(run: QuestDailyRunView, event: Event): Promise<void> {
    event.stopPropagation();
    const ok = await this.quests.publishRunToFeed(run);
    if (ok) {
      this.notePublished.emit();
    }
  }

  askDelete(templateId: string, event: Event): void {
    event.stopPropagation();
    this.confirmDeleteId.update((curr) => (curr === templateId ? null : templateId));
  }

  confirmDelete(run: QuestDailyRunView, event: Event): void {
    event.stopPropagation();
    this.confirmDeleteId.set(null);
    void this.quests.deleteQuest(run.templateId, run.template.title);
  }

  openExternal(url: string | null | undefined, event?: Event): void {
    if (!url) return;
    event?.stopPropagation();
    event?.preventDefault();
    void this.mobile.openExternalUrl(url);
  }

  /* ───────────────────── Create Quest Modal ───────────────────── */

  openCreateModal(kind?: QuestKind): void {
    const chosen = kind ?? (this.quests.kindFilter() === 'ALL' ? 'ROUTINE' : (this.quests.kindFilter() as QuestKind));
    this.draftKind.set(chosen);
    this.draftTitle.set('');
    this.draftDescription.set('');
    this.draftIcon.set(QUEST_EMOJI_PRESETS[chosen][0]);
    this.draftSlot.set('MORNING');
    this.draftTime.set('09:00');
    this.draftWeeklyTarget.set(5);
    this.draftExecMode.set('MANUAL');
    this.draftStepsText.set('');
    this.createOpen.set(true);
    perfMarkAction('modal.open', `quest-create:${chosen}`);
  }

  selectDraftKind(kind: QuestKind): void {
    this.draftKind.set(kind);
    this.draftIcon.set(QUEST_EMOJI_PRESETS[kind][0]);
  }

  closeCreateModal(): void {
    this.createOpen.set(false);
  }

  async submitCreateQuest(): Promise<void> {
    const title = this.draftTitle().trim();
    if (!title || this.quests.creating()) return;
    const kind = this.draftKind();

    const input: CreateQuestTemplateInput = {
      kind,
      title,
      description: this.draftDescription().trim() || null,
      icon: this.draftIcon().trim() || QUEST_EMOJI_PRESETS[kind][0],
      defaultExecutionMode: this.draftExecMode(),
    };

    if (kind === 'ROUTINE') {
      input.daySlot = this.draftSlot();
      input.scheduledTime = this.draftTime().trim() || null;
      input.accentColor = '#f59e0b';
    } else if (kind === 'CHECKLIST') {
      const lines = this.draftStepsText()
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const steps: QuestStepConfig[] = (lines.length ? lines : ['Шаг 1']).map((line, index) => ({
        id: `step-${index + 1}`,
        title: line,
        executionMode: this.draftExecMode(),
        sortOrder: index,
      }));
      input.stepsConfig = steps;
      input.accentColor = '#7c3aed';
    } else {
      input.weeklyTargetDays = Math.max(1, Math.min(7, this.draftWeeklyTarget()));
      input.accentColor = '#10b981';
    }

    const ok = await this.quests.createQuest(input);
    if (ok) {
      this.createOpen.set(false);
    }
  }

  /* ───────────────────── Lemon Tasks Bridge Modal ───────────────────── */

  async openTaskModal(run: QuestDailyRunView, event: Event): Promise<void> {
    event.stopPropagation();
    this.taskModalRun.set(run);
    this.taskModalTab.set('link');
    this.taskSearch.set('');
    this.newTaskTitle.set(run.template.title);
    perfMarkAction('modal.open', `quest-tasks-bridge:${run.templateId}`);
    await this.loadTasksBridgeData('');
  }

  closeTaskModal(): void {
    this.taskModalRun.set(null);
  }

  async loadTasksBridgeData(searchQuery: string): Promise<void> {
    this.taskSearchLoading.set(true);
    try {
      const [boardsRes, tasksRes] = await Promise.all([
        this.api.listTasksBridgeBoards(),
        this.api.searchTasksBridge(searchQuery),
      ]);
      this.taskBridgeReachable.set(Boolean(boardsRes.reachable || tasksRes.reachable));
      this.taskBridgeBoards.set(boardsRes.boards ?? []);
      this.taskSearchResults.set(tasksRes.tasks ?? []);
      if (!this.newTaskBoardId() && boardsRes.boards?.length) {
        this.newTaskBoardId.set(boardsRes.boards[0].id);
      }
    } catch {
      this.taskBridgeReachable.set(false);
      this.taskSearchResults.set([]);
    } finally {
      this.taskSearchLoading.set(false);
    }
  }

  onTaskSearchInput(event: Event): void {
    const val = (event.target as HTMLInputElement).value;
    this.taskSearch.set(val);
  }

  runTaskSearch(): void {
    void this.loadTasksBridgeData(this.taskSearch());
  }

  async pickTaskToLink(task: TasksBridgeTaskSummary): Promise<void> {
    const run = this.taskModalRun();
    if (!run || this.taskModalBusy()) return;
    this.taskModalBusy.set(true);
    try {
      const ok = await this.quests.linkTask({
        templateId: run.templateId,
        dateKey: this.quests.dateKey(),
        taskId: task.id,
        taskKey: task.key,
        boardId: task.boardId,
        title: task.title,
      });
      if (ok) this.closeTaskModal();
    } finally {
      this.taskModalBusy.set(false);
    }
  }

  async submitCreateLinkedTask(): Promise<void> {
    const run = this.taskModalRun();
    const boardId = this.newTaskBoardId().trim();
    const title = this.newTaskTitle().trim();
    if (!run || !boardId || !title || this.taskModalBusy()) return;
    this.taskModalBusy.set(true);
    try {
      const ok = await this.quests.createAndLinkTask({
        templateId: run.templateId,
        dateKey: this.quests.dateKey(),
        tasksBoardId: boardId,
        title,
        description: run.template.description || undefined,
        includeStepsAsTodos: run.template.kind === 'CHECKLIST',
      });
      if (ok) this.closeTaskModal();
    } finally {
      this.taskModalBusy.set(false);
    }
  }
}
