import { Injectable, computed, inject, signal } from '@angular/core';
import {
  BOARD_COMMENT_EMOTION_PRESETS,
  BOARD_REACTION_PRESETS,
  BoardActor,
  BoardCommentReactionsSummaryView,
  BoardNoteCommentView,
  BoardNoteLikesSummaryView,
  DEFAULT_REACTION_EMOJI,
  UpdateNoteCommentInput,
  normalizeEmotionEmoji,
  normalizeReactionEmoji,
} from '@lemon/boards-sdk';
import { BoardsChatApiService } from './boards-chat-api.service';
import { resolveHeroThumbUrl } from './board-logo.utils';
import { QuickNoteView } from './chat-types';
import { ChatWorkspaceStore } from './chat-workspace.store';
import { EnvironmentService } from './environment.service';
import { MobileBridgeService } from './mobile-bridge.service';
import { perfMarkAction } from './quick-perf-monitor.service';

const LIKE_ACTOR_KEY = 'lemon_quick_like_actor_id';
const COMMENT_ACTOR_KEY = 'lemon_quick_comment_actor_id';

function readStoredId(key: string): string | null {
  try {
    const val = localStorage.getItem(key);
    return val?.trim() || null;
  } catch {
    return null;
  }
}

function writeStoredId(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

@Injectable({ providedIn: 'root' })
export class QuickSocialUiService {
  private readonly api = inject(BoardsChatApiService);
  private readonly store = inject(ChatWorkspaceStore);
  private readonly env = inject(EnvironmentService);
  private readonly mobile = inject(MobileBridgeService);

  private readonly chosenLikeActorId = signal<string | null>(readStoredId(LIKE_ACTOR_KEY));
  private readonly chosenCommentActorId = signal<string | null>(readStoredId(COMMENT_ACTOR_KEY));

  readonly actors = computed<BoardActor[]>(() => {
    const heroesBase = this.env.current().heroesAssetsBase;
    return this.store.actors().map((actor) => ({
      ...actor,
      avatarImageUrl: resolveHeroThumbUrl(actor.avatarImageUrl, heroesBase),
    }));
  });

  readonly likeActorId = computed<string>(() => this.resolveActorId(this.chosenLikeActorId()));
  readonly commentActorId = computed<string>(() => this.resolveActorId(this.chosenCommentActorId()));

  readonly activeLikeActor = computed<BoardActor | null>(
    () => this.actors().find((a) => a.id === this.likeActorId()) ?? null,
  );

  // Likes & Reactions state
  readonly reactionPresets = BOARD_REACTION_PRESETS;
  readonly emotionPresets = BOARD_COMMENT_EMOTION_PRESETS;
  readonly likeBusy = signal(false);
  readonly actorMenu = signal<{ left: number; top: number } | null>(null);
  readonly actorMenuSearch = signal('');
  readonly quickLike = signal<{ note: QuickNoteView; left: number; top: number } | null>(null);
  readonly quickLikeEmoji = signal<string>(DEFAULT_REACTION_EMOJI);
  readonly quickLikeComment = signal('');

  readonly historyNote = signal<QuickNoteView | null>(null);
  readonly historySummary = signal<BoardNoteLikesSummaryView | null>(null);
  readonly historyLoading = signal(false);

  // Comments & Emotions state
  readonly commentsNote = signal<QuickNoteView | null>(null);
  readonly comments = signal<BoardNoteCommentView[]>([]);
  readonly emotionsSummary = signal<Array<{ emoji: string; count: number }>>([]);
  readonly commentLoading = signal(false);
  readonly commentBusy = signal(false);
  readonly emotionFilter = signal<string | null>(null);
  readonly replyToComment = signal<BoardNoteCommentView | null>(null);
  readonly commentReactionHistoryId = signal<string | null>(null);
  readonly commentReactionHistory = signal<BoardCommentReactionsSummaryView | null>(null);
  readonly commentReactionHistoryLoading = signal(false);

  readonly filteredMenuActors = computed<BoardActor[]>(() => {
    const q = this.actorMenuSearch().trim().toLowerCase();
    const list = this.actors();
    if (!q) return list;
    return list.filter(
      (a) => a.name.toLowerCase().includes(q) || (a.title ?? '').toLowerCase().includes(q),
    );
  });

  selectLikeActor(actorId: string): void {
    const clean = actorId.trim();
    if (!clean) return;
    this.chosenLikeActorId.set(clean);
    writeStoredId(LIKE_ACTOR_KEY, clean);
  }

  selectCommentActor(actorId: string): void {
    const clean = actorId.trim();
    if (!clean) return;
    this.chosenCommentActorId.set(clean);
    writeStoredId(COMMENT_ACTOR_KEY, clean);
  }

  openActorMenu(rect?: DOMRect): void {
    this.closeQuickLike();
    this.actorMenuSearch.set('');
    this.actorMenu.set(this.clampPopoverRect(rect, 268, 300));
    perfMarkAction('modal.open', 'reactionActorMenu');
  }

  closeActorMenu(): void {
    this.actorMenu.set(null);
    this.actorMenuSearch.set('');
  }

  openQuickLike(note: QuickNoteView, rect?: DOMRect, initialEmoji?: string): void {
    this.closeActorMenu();
    const pos = this.clampPopoverRect(rect, 316, 268);
    this.quickLikeEmoji.set(normalizeReactionEmoji(initialEmoji));
    this.quickLikeComment.set('');
    this.quickLike.set({ note, ...pos });
    perfMarkAction('modal.open', `quickLike:${initialEmoji ?? 'picker'}`);
  }

  closeQuickLike(): void {
    this.quickLike.set(null);
    this.quickLikeEmoji.set(DEFAULT_REACTION_EMOJI);
    this.quickLikeComment.set('');
  }

  setQuickLikeEmoji(emoji: string): void {
    this.quickLikeEmoji.set(normalizeReactionEmoji(emoji));
  }

  setCustomQuickEmoji(raw: string): void {
    const cleaned = raw.trim().slice(0, 16);
    if (cleaned) {
      this.quickLikeEmoji.set(normalizeReactionEmoji(cleaned));
    }
  }

  async submitQuickLike(): Promise<void> {
    const target = this.quickLike();
    if (!target || this.likeBusy()) return;
    const comment = this.quickLikeComment().trim() || null;
    const ok = await this.likeNote(target.note.id, {
      actorId: this.likeActorId(),
      reactionEmoji: this.quickLikeEmoji(),
      noteText: comment,
    });
    if (ok) {
      this.closeQuickLike();
    }
  }

  async likeNote(
    noteId: string,
    opts?: { actorId?: string; reactionEmoji?: string; noteText?: string | null },
  ): Promise<boolean> {
    const actorId = (opts?.actorId || this.likeActorId()).trim();
    const reactionEmoji = normalizeReactionEmoji(opts?.reactionEmoji);
    this.likeBusy.set(true);
    try {
      const res = await this.api.addNoteLike(noteId, {
        actorId,
        reactionEmoji,
        noteText: opts?.noteText?.trim() || null,
        simpleBoardId: this.store.selectedSimpleBoardId() || null,
      });
      this.store.applyUpdatedNote(res.note);
      if (this.historyNote()?.id === noteId) {
        const refreshed = this.store.quickNotes().find((n) => n.id === noteId);
        if (refreshed) this.historyNote.set(refreshed);
        this.historySummary.set(res.summary);
      }
      void this.mobile.tapHaptic('light');
      const actorName = res.like.actorMeta?.name || actorId;
      this.store.notifyToast(`${reactionEmoji} Реакция от ${actorName}`);
      return true;
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.likeBusy.set(false);
    }
  }

  async openHistory(note: QuickNoteView): Promise<void> {
    this.closeQuickLike();
    this.closeActorMenu();
    this.historyNote.set(note);
    this.historySummary.set(null);
    this.historyLoading.set(true);
    perfMarkAction('modal.open', `likesHistory:${note.id}`);
    try {
      const summary = await this.api.getNoteLikes(note.id);
      if (this.historyNote()?.id === note.id) {
        this.historySummary.set(summary);
      }
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.historyLoading.set(false);
    }
  }

  closeHistory(): void {
    this.historyNote.set(null);
    this.historySummary.set(null);
  }

  async removeLike(noteId: string, likeId: string): Promise<void> {
    if (this.likeBusy()) return;
    this.likeBusy.set(true);
    try {
      const res = await this.api.removeNoteLike(noteId, likeId);
      this.store.applyUpdatedNote(res.note);
      if (this.historyNote()?.id === noteId) {
        const refreshed = this.store.quickNotes().find((n) => n.id === noteId);
        if (refreshed) this.historyNote.set(refreshed);
        this.historySummary.set(res.summary);
      }
      void this.mobile.tapHaptic('light');
      this.store.notifyToast('Лайк удалён из истории');
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.likeBusy.set(false);
    }
  }

  async openComments(note: QuickNoteView): Promise<void> {
    this.closeQuickLike();
    this.closeActorMenu();
    this.commentsNote.set(note);
    this.comments.set([]);
    this.emotionsSummary.set([]);
    this.emotionFilter.set(null);
    this.replyToComment.set(null);
    this.commentLoading.set(true);
    perfMarkAction('modal.open', `comments:${note.id}`);
    try {
      const res = await this.api.listNoteComments(note.id);
      if (this.commentsNote()?.id === note.id) {
        this.comments.set(res.comments);
        this.emotionsSummary.set(res.emotionsSummary);
      }
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.commentLoading.set(false);
    }
  }

  closeComments(): void {
    this.commentsNote.set(null);
    this.comments.set([]);
    this.emotionsSummary.set([]);
    this.emotionFilter.set(null);
    this.replyToComment.set(null);
    this.closeCommentReactionHistory();
  }

  async openCommentReactionHistory(commentId: string): Promise<void> {
    const note = this.commentsNote();
    if (!note) return;
    if (this.commentReactionHistoryId() === commentId) {
      this.closeCommentReactionHistory();
      return;
    }
    this.commentReactionHistoryId.set(commentId);
    this.commentReactionHistory.set(null);
    this.commentReactionHistoryLoading.set(true);
    try {
      const summary = await this.api.listCommentReactions(note.id, commentId);
      if (this.commentReactionHistoryId() === commentId) {
        this.commentReactionHistory.set(summary);
      }
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.commentReactionHistoryLoading.set(false);
    }
  }

  closeCommentReactionHistory(): void {
    this.commentReactionHistoryId.set(null);
    this.commentReactionHistory.set(null);
  }

  setEmotionFilter(emoji: string | null): void {
    this.emotionFilter.set(emoji === this.emotionFilter() ? null : emoji);
  }

  setReplyTarget(comment: BoardNoteCommentView | null): void {
    this.replyToComment.set(comment);
  }

  async addComment(
    content: string,
    emotionEmoji?: string | null,
    parentCommentId?: string | null,
  ): Promise<boolean> {
    const note = this.commentsNote();
    const clean = content.trim();
    if (!note || !clean || this.commentBusy()) return false;
    this.commentBusy.set(true);
    try {
      const res = await this.api.addNoteComment(note.id, {
        actorId: this.commentActorId(),
        content: clean,
        emotionEmoji: normalizeEmotionEmoji(emotionEmoji),
        parentCommentId: parentCommentId ?? this.replyToComment()?.id ?? null,
      });
      this.store.applyUpdatedNote(res.note);
      const refreshed = this.store.quickNotes().find((n) => n.id === note.id);
      if (refreshed) this.commentsNote.set(refreshed);
      this.comments.update((list) => [...list, res.comment]);
      this.emotionsSummary.set(res.emotionsSummary);
      this.replyToComment.set(null);
      void this.mobile.tapHaptic('light');
      return true;
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.commentBusy.set(false);
    }
  }

  async updateComment(commentId: string, patch: UpdateNoteCommentInput): Promise<boolean> {
    const note = this.commentsNote();
    if (!note || this.commentBusy()) return false;
    this.commentBusy.set(true);
    try {
      const res = await this.api.updateNoteComment(note.id, commentId, patch);
      this.store.applyUpdatedNote(res.note);
      const refreshed = this.store.quickNotes().find((n) => n.id === note.id);
      if (refreshed) this.commentsNote.set(refreshed);
      this.comments.update((list) => list.map((c) => (c.id === commentId ? res.comment : c)));
      this.emotionsSummary.set(res.emotionsSummary);
      return true;
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.commentBusy.set(false);
    }
  }

  async deleteComment(commentId: string): Promise<boolean> {
    const note = this.commentsNote();
    if (!note || this.commentBusy()) return false;
    this.commentBusy.set(true);
    try {
      const res = await this.api.deleteNoteComment(note.id, commentId);
      this.store.applyUpdatedNote(res.note);
      const refreshed = this.store.quickNotes().find((n) => n.id === note.id);
      if (refreshed) this.commentsNote.set(refreshed);
      this.comments.update((list) =>
        list.filter((c) => c.id !== commentId && c.parentCommentId !== commentId),
      );
      this.emotionsSummary.set(res.emotionsSummary);
      if (this.replyToComment()?.id === commentId) {
        this.replyToComment.set(null);
      }
      void this.mobile.tapHaptic('light');
      return true;
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      this.commentBusy.set(false);
    }
  }

  async toggleCommentReaction(
    commentId: string,
    reactionEmoji: string,
    opts?: { actorId?: string; mode?: 'add' | 'toggle' },
  ): Promise<void> {
    const note = this.commentsNote();
    if (!note || this.commentBusy()) return;
    this.commentBusy.set(true);
    try {
      const res = await this.api.toggleCommentReaction(note.id, commentId, {
        actorId: (opts?.actorId || this.commentActorId()).trim(),
        reactionEmoji,
        mode: opts?.mode ?? 'add',
      });
      this.store.applyUpdatedNote(res.note);
      this.comments.update((list) => list.map((c) => (c.id === commentId ? res.comment : c)));
      if (this.commentReactionHistoryId() === commentId) {
        this.commentReactionHistory.set(res.summary);
      }
      void this.mobile.tapHaptic('light');
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.commentBusy.set(false);
    }
  }

  async removeCommentReaction(commentId: string, reactionId: string): Promise<void> {
    const note = this.commentsNote();
    if (!note || this.commentBusy()) return;
    this.commentBusy.set(true);
    try {
      const res = await this.api.removeCommentReaction(note.id, commentId, reactionId);
      this.store.applyUpdatedNote(res.note);
      this.comments.update((list) => list.map((c) => (c.id === commentId ? res.comment : c)));
      if (this.commentReactionHistoryId() === commentId) {
        this.commentReactionHistory.set(res.summary);
      }
      void this.mobile.tapHaptic('light');
      this.store.notifyToast('Реакция удалена');
    } catch (err) {
      this.store.notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      this.commentBusy.set(false);
    }
  }

  closeAllOverlays(): boolean {
    if (this.actorMenu()) {
      this.closeActorMenu();
      return true;
    }
    if (this.quickLike()) {
      this.closeQuickLike();
      return true;
    }
    if (this.commentsNote()) {
      this.closeComments();
      return true;
    }
    if (this.historyNote()) {
      this.closeHistory();
      return true;
    }
    return false;
  }

  private resolveActorId(chosen: string | null): string {
    const list = this.actors();
    if (chosen && list.some((a) => a.id === chosen)) return chosen;
    const selected = this.store.selectedActorId();
    if (selected && list.some((a) => a.id === selected)) return selected;
    const def = this.store.activeBoard()?.defaultActorId;
    if (def && list.some((a) => a.id === def)) return def;
    return list[0]?.id ?? chosen ?? 'actor-alexey';
  }

  private clampPopoverRect(
    rect: DOMRect | undefined,
    width: number,
    height: number,
  ): { left: number; top: number } {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1060;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 760;
    const isNarrow = vw <= 480;
    const rawLeft = isNarrow
      ? (vw - Math.min(width, vw - 24)) / 2
      : rect
        ? rect.left
        : (vw - width) / 2;
    const rawTop = rect ? rect.bottom + 6 : (vh - height) / 2;
    const clampedTop =
      rawTop + height > vh - 12 && rect && rect.top - height - 6 >= 12
        ? rect.top - height - 6
        : Math.max(12, Math.min(rawTop, vh - height - 12));
    return {
      left: Math.max(12, Math.min(rawLeft, vw - Math.min(width, vw - 24) - 12)),
      top: clampedTop,
    };
  }
}
