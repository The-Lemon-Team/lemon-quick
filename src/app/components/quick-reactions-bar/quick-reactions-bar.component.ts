import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { BoardActor, NoteReactionSummary } from '@lemon/boards-sdk';
import { ActorAvatarComponent } from '@lemon/universe-ui';
import { QuickNoteView } from '../../core/chat-types';
import { EnvironmentService } from '../../core/environment.service';
import { QuickSocialUiService } from '../../core/quick-social-ui.service';

@Component({
  selector: 'app-quick-reactions-bar',
  standalone: true,
  imports: [ActorAvatarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './quick-reactions-bar.component.html',
})
export class QuickReactionsBarComponent {
  readonly social = inject(QuickSocialUiService);
  private readonly env = inject(EnvironmentService);

  readonly note = input.required<QuickNoteView>();
  readonly compact = input(false);
  readonly mobileMode = input(false);
  readonly maxPills = input(8);

  readonly activeActor = computed<BoardActor | null>(() => this.social.activeLikeActor());
  readonly isActorMenuOpen = computed(() => Boolean(this.social.actorMenu()));
  readonly likeBusy = computed(() => this.social.likeBusy());
  readonly reactions = computed(() => this.note().reactionsSummary ?? []);
  readonly visibleReactions = computed(() => this.reactions().slice(0, this.maxPills()));
  readonly hiddenCount = computed(() =>
    Math.max(0, this.reactions().length - this.visibleReactions().length),
  );
  readonly uniqueCommentEmotions = computed<string[]>(() => {
    const out: string[] = [];
    for (const c of this.note().commentsPreview ?? []) {
      if (c.emotionEmoji && !out.includes(c.emotionEmoji)) {
        out.push(c.emotionEmoji);
      }
      if (out.length >= 3) break;
    }
    return out;
  });

  readonly actorsMap = computed(() => new Map(this.social.actors().map((a) => [a.id, a])));

  actorImageUrl(actorId: string): string | null {
    const actor = this.actorsMap().get(actorId);
    if (!actor?.avatarImageUrl) return null;
    if (/^(?:https?:|data:|blob:)/i.test(actor.avatarImageUrl)) return actor.avatarImageUrl;
    const base = this.env.current().heroesAssetsBase.replace(/\/+$/, '');
    const p = actor.avatarImageUrl.startsWith('/') ? actor.avatarImageUrl : `/${actor.avatarImageUrl}`;
    return base ? `${base}${p}` : p;
  }

  pillTitle(reaction: NoteReactionSummary): string {
    const actorsText = reaction.actors
      .map((a) => `${a.actorName}${a.count > 1 ? ` ×${a.count}` : ''}`)
      .join(', ');
    return actorsText
      ? `${reaction.emoji} ${reaction.count} · ${actorsText} (нажмите, чтобы добавить от имени персонажа)`
      : `${reaction.emoji} ${reaction.count} (нажмите, чтобы добавить от имени персонажа)`;
  }

  onActorClick(event: MouseEvent): void {
    event.stopPropagation();
    const el = event.currentTarget as HTMLElement | null;
    this.social.openActorMenu(el?.getBoundingClientRect());
  }

  onPillClick(event: MouseEvent, emoji: string): void {
    event.stopPropagation();
    const el = event.currentTarget as HTMLElement | null;
    this.social.openQuickLike(this.note(), el?.getBoundingClientRect(), emoji);
  }

  onAddClick(event: MouseEvent): void {
    event.stopPropagation();
    const el = event.currentTarget as HTMLElement | null;
    this.social.openQuickLike(this.note(), el?.getBoundingClientRect());
  }

  onHistoryClick(event: MouseEvent): void {
    event.stopPropagation();
    void this.social.openHistory(this.note());
  }

  onCommentsClick(event: MouseEvent): void {
    event.stopPropagation();
    void this.social.openComments(this.note());
  }
}
