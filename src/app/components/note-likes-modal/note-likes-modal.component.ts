import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import {
  BOARD_REACTION_PRESETS,
  BoardActor,
  BoardNoteLikeEventView,
  BoardNoteLikesSummaryView,
  DEFAULT_REACTION_EMOJI,
  NoteLikeCadence,
  normalizeReactionEmoji,
} from '@lemon/boards-sdk';
import { ActorAvatarComponent, CloudSelectOption, CloudThemedSelectComponent } from '@lemon/universe-ui';
import { QuickNoteView } from '../../core/chat-types';
import { EnvironmentService } from '../../core/environment.service';

export interface QuickCadenceMeta {
  id: NoteLikeCadence;
  icon: string;
  label: string;
  hint: string;
}

export const QUICK_CADENCE_META: Record<NoteLikeCadence, QuickCadenceMeta> = {
  none: { id: 'none', icon: '🤍', label: 'Без лайков', hint: 'Ещё не лайкали' },
  once: { id: 'once', icon: '✨', label: 'Один день', hint: 'Лайкнуто в течение одного дня' },
  daily: { id: 'daily', icon: '🔥', label: 'Каждый день', hint: 'Серия ежедневных лайков' },
  weekly: { id: 'weekly', icon: '📅', label: 'Раз в неделю', hint: 'Регулярно возвращалась раз в неделю' },
  persistent: { id: 'persistent', icon: '💎', label: 'Долгожитель', hint: 'Идея держалась в фокусе 14+ дней' },
  recurring: { id: 'recurring', icon: '🔁', label: 'Повторялась', hint: 'Повторялась в разные дни' },
};

@Component({
  selector: 'app-note-likes-modal',
  standalone: true,
  imports: [ActorAvatarComponent, CloudThemedSelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './note-likes-modal.component.html',
})
export class NoteLikesModalComponent {
  private readonly env = inject(EnvironmentService);

  readonly note = input.required<QuickNoteView>();
  readonly summary = input<BoardNoteLikesSummaryView | null>(null);
  readonly loading = input(false);
  readonly busy = input(false);
  readonly actors = input<BoardActor[]>([]);
  readonly activeActorId = input<string>('actor-alexey');

  readonly addLike = output<{ actorId: string; reactionEmoji: string; noteText: string | null }>();
  readonly removeLike = output<string>();
  readonly actorChange = output<string>();
  readonly closed = output<void>();

  readonly draftEmoji = signal<string>(DEFAULT_REACTION_EMOJI);
  readonly draftComment = signal('');
  readonly filterActorId = signal<string | null>(null);
  readonly filterReactionEmoji = signal<string | null>(null);
  readonly cadenceMeta = QUICK_CADENCE_META;
  readonly reactionPresets = BOARD_REACTION_PRESETS;
  private lastNoteId = '';

  readonly actorOptions = computed<CloudSelectOption<string>[]>(() =>
    this.actors().map((actor) => ({
      value: actor.id,
      label: actor.name,
      subtitle: actor.title || undefined,
      avatarIcon: actor.avatarIcon || actor.id,
      imageUrl: actor.avatarImageUrl ?? null,
    })),
  );

  readonly notePreview = computed(() => {
    const raw = (this.note().content || 'Сообщение').replace(/\s+/g, ' ').trim();
    return raw.length > 96 ? `${raw.slice(0, 95)}…` : raw;
  });

  readonly activeCadence = computed(() => {
    const cadence = this.summary()?.cadence ?? 'none';
    return QUICK_CADENCE_META[cadence] ?? QUICK_CADENCE_META.none;
  });

  readonly totalLikes = computed(() => this.summary()?.likesCount ?? this.note().likesCount);
  readonly likedDays = computed(() => this.summary()?.likedDaysCount ?? 0);
  readonly spanDays = computed(() => this.summary()?.spanDays ?? 0);
  readonly byActor = computed(() => this.summary()?.byActor ?? []);
  readonly byDay = computed(() => this.summary()?.byDay ?? []);
  readonly byReaction = computed(() => {
    const fromSummary = this.summary()?.byReaction;
    if (fromSummary?.length) return fromSummary;
    return (this.note().reactionsSummary ?? []).map((r) => ({ emoji: r.emoji, count: r.count }));
  });

  readonly filteredItems = computed<BoardNoteLikeEventView[]>(() => {
    let items = this.summary()?.items ?? [];
    const actorFilter = this.filterActorId();
    const emojiFilter = this.filterReactionEmoji();
    if (actorFilter) items = items.filter((i) => i.actorId === actorFilter);
    if (emojiFilter) items = items.filter((i) => normalizeReactionEmoji(i.reactionEmoji) === emojiFilter);
    return items;
  });

  constructor() {
    effect(
      () => {
        const id = this.note().id;
        if (id !== this.lastNoteId) {
          this.lastNoteId = id;
          this.filterActorId.set(null);
          this.filterReactionEmoji.set(null);
          this.draftEmoji.set(DEFAULT_REACTION_EMOJI);
          this.draftComment.set('');
        }
      },
      { allowSignalWrites: true },
    );

    effect(
      () => {
        const summary = this.summary();
        if (!summary) return;
        const emojiFilter = this.filterReactionEmoji();
        if (
          emojiFilter &&
          !(summary.byReaction ?? []).some((r) => r.emoji === emojiFilter && r.count > 0)
        ) {
          this.filterReactionEmoji.set(null);
        }
        const actorFilter = this.filterActorId();
        if (actorFilter && !summary.byActor.some((a) => a.actorId === actorFilter && a.totalLikes > 0)) {
          this.filterActorId.set(null);
        }
      },
      { allowSignalWrites: true },
    );
  }

  resolveAvatarUrl(rawUrl?: string | null): string | null {
    if (!rawUrl) return null;
    if (/^(?:https?:|data:|blob:)/i.test(rawUrl)) return rawUrl;
    const base = this.env.current().heroesAssetsBase.replace(/\/+$/, '');
    const p = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    return base ? `${base}${p}` : p;
  }

  submitLike(): void {
    if (this.busy()) return;
    const text = this.draftComment().trim() || null;
    this.addLike.emit({
      actorId: this.activeActorId(),
      reactionEmoji: normalizeReactionEmoji(this.draftEmoji()),
      noteText: text,
    });
    this.draftComment.set('');
  }

  setCustomDraftEmoji(raw: string): void {
    const cleaned = raw.trim().slice(0, 16);
    if (cleaned) this.draftEmoji.set(normalizeReactionEmoji(cleaned));
  }

  toggleActorFilter(actorId: string): void {
    this.filterActorId.update((curr) => (curr === actorId ? null : actorId));
  }

  toggleReactionFilter(emoji: string): void {
    this.filterReactionEmoji.update((curr) => (curr === emoji ? null : emoji));
  }

  formatTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
