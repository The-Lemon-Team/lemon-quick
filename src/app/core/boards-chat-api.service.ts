import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  BoardActor,
  BoardCommentReactionsSummaryView,
  BoardFolderView,
  BoardNoteCommentView,
  BoardNoteCommentsResponse,
  BoardNoteLikeEventView,
  BoardNoteLikesSummaryView,
  BoardNoteMedia,
  BoardNoteSort,
  BoardNoteView,
  BoardView,
  CreateBoardFolderInput,
  CreateBoardInput,
  CreateNoteCommentInput,
  CreateNoteLikeInput,
  CreateNoteInput,
  CreateQuestTemplateInput,
  CreateTaskFromQuestInput,
  LinkQuestToTaskInput,
  QuestDailyRunView,
  QuestDayBundleView,
  QuestStepRunView,
  QuestTemplateView,
  ToggleCommentReactionInput,
  ToggleQuestRunInput,
  TransferNoteInput,
  TransferNoteResult,
  UpdateBoardFolderInput,
  UpdateBoardInput,
  UpdateNoteCommentInput,
  UpdateNoteInput,
  UpdateQuestStepRunInput,
  UpdateQuestTemplateInput,
} from '@lemon/boards-sdk';
import { EnvironmentService } from './environment.service';
import { isQuickPerfEnabled, perfRecordDuration } from './quick-perf-monitor.service';

export interface QuickNoteLikeMutationResult {
  like: BoardNoteLikeEventView;
  summary: BoardNoteLikesSummaryView;
  note: BoardNoteView;
}

export interface QuickNoteLikeDeleteResult {
  deleted: boolean;
  summary: BoardNoteLikesSummaryView;
  note: BoardNoteView;
}

export interface QuickNoteCommentMutationResult {
  comment: BoardNoteCommentView;
  emotionsSummary: Array<{ emoji: string; count: number }>;
  commentsCount: number;
  note: BoardNoteView;
}

export interface QuickCommentReactionMutationResult {
  reacted: boolean;
  reactionId: string | null;
  summary: BoardCommentReactionsSummaryView;
  comment: BoardNoteCommentView;
  note: BoardNoteView;
}

export interface QuickCommentReactionDeleteResult {
  deleted: boolean;
  reactionId: string;
  summary: BoardCommentReactionsSummaryView;
  comment: BoardNoteCommentView;
  note: BoardNoteView;
}

export interface QuickNoteCommentDeleteResult {
  deleted: boolean;
  emotionsSummary: Array<{ emoji: string; count: number }>;
  commentsCount: number;
  note: BoardNoteView;
}

export interface BoardNotesPageResult {
  notes: BoardNoteView[];
  total: number;
  hasMore: boolean;
}

export interface QuestSyncTasksResult {
  reachable: boolean;
  updatedLinks: number;
  bundle: QuestDayBundleView;
}

export interface QuestCreateTaskResult {
  task: unknown | null;
  reachable: boolean;
  bundle: QuestDayBundleView;
}

function isQuestDayBundle(value: unknown): value is QuestDayBundleView {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<QuestDayBundleView>;
  return (
    Array.isArray(candidate.routines) &&
    Array.isArray(candidate.checklists) &&
    Array.isArray(candidate.habits) &&
    Boolean(candidate.summary)
  );
}

function unwrapQuestBundle(payload: unknown): QuestDayBundleView | null {
  if (isQuestDayBundle(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const nested = (payload as { bundle?: unknown }).bundle;
    if (isQuestDayBundle(nested)) return nested;
  }
  return null;
}

export function toApiErrorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const payload = err.error as { message?: unknown; error?: unknown } | null;
    if (typeof payload?.message === 'string') return payload.message;
    if (Array.isArray(payload?.message)) return payload.message.map(String).join('; ');
    if (typeof payload?.error === 'string') return payload.error;
    if (err.status === 0) return 'API недоступен. Проверьте подключение к lemon-boards (:3060).';
    return `Ошибка API (${err.status})`;
  }
  return err instanceof Error ? err.message : String(err);
}

@Injectable({ providedIn: 'root' })
export class BoardsChatApiService {
  private readonly http = inject(HttpClient);
  private readonly env = inject(EnvironmentService);

  private get base(): string {
    return this.env.boardsApiBase();
  }

  listBoards(): Promise<BoardView[]> {
    const params = new HttpParams().set('includeArchived', 'false');
    return this.request<BoardView[]>('GET', '/boards', undefined, params);
  }

  getBoard(slug: string): Promise<BoardView> {
    return this.request<BoardView>('GET', `/boards/${encodeURIComponent(slug)}`);
  }

  createBoard(input: CreateBoardInput): Promise<BoardView> {
    return this.request<BoardView>('POST', '/boards', input);
  }

  updateBoard(slug: string, input: UpdateBoardInput): Promise<BoardView> {
    return this.request<BoardView>('PATCH', `/boards/${encodeURIComponent(slug)}`, input);
  }

  favoriteBoard(slug: string, favorite?: boolean): Promise<BoardView> {
    return this.request<BoardView>('PATCH', `/boards/${encodeURIComponent(slug)}/favorite`, {
      favorite,
    });
  }

  setBoardFolder(slug: string, folderId: string | null): Promise<BoardView> {
    return this.request<BoardView>('PATCH', `/boards/${encodeURIComponent(slug)}/folder`, {
      folderId,
    });
  }

  setBoardFolders(slug: string, folderIds: string[]): Promise<BoardView> {
    return this.request<BoardView>('PATCH', `/boards/${encodeURIComponent(slug)}/folder`, {
      folderIds,
    });
  }

  listFolders(): Promise<BoardFolderView[]> {
    return this.request<BoardFolderView[]>('GET', '/board-folders');
  }

  createFolder(input: CreateBoardFolderInput): Promise<BoardFolderView> {
    return this.request<BoardFolderView>('POST', '/board-folders', input);
  }

  updateFolder(id: string, input: UpdateBoardFolderInput): Promise<BoardFolderView> {
    return this.request<BoardFolderView>('PATCH', `/board-folders/${encodeURIComponent(id)}`, input);
  }

  deleteFolder(id: string): Promise<{ deleted: boolean }> {
    return this.request<{ deleted: boolean }>('DELETE', `/board-folders/${encodeURIComponent(id)}`);
  }

  listNotes(slug: string, limit?: number): Promise<BoardNoteView[]> {
    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
      return this.listRecentNotes(slug, limit, 'recent');
    }
    return this.request<BoardNoteView[]>('GET', `/boards/${encodeURIComponent(slug)}/notes`);
  }

  listRecentNotes(slug: string, limit = 40, sort: BoardNoteSort = 'recent'): Promise<BoardNoteView[]> {
    const params = new HttpParams()
      .set('limit', String(Math.max(1, Math.min(500, Math.floor(limit)))))
      .set('sort', sort);
    return this.request<BoardNoteView[]>('GET', `/boards/${encodeURIComponent(slug)}/notes`, undefined, params);
  }

  async listNotesPage(
    slug: string,
    limit = 60,
    offset = 0,
    sort: BoardNoteSort = 'recent',
  ): Promise<BoardNotesPageResult> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const safeOffset = Math.max(0, Math.floor(offset));
    const params = new HttpParams()
      .set('limit', String(safeLimit))
      .set('offset', String(safeOffset))
      .set('sort', sort);
    const url = `${this.base}/boards/${encodeURIComponent(slug)}/notes`;
    try {
      const t0 = isQuickPerfEnabled() ? performance.now() : 0;
      const resp = await firstValueFrom(
        this.http.get<BoardNoteView[]>(url, { params, observe: 'response' }),
      );
      const notes = Array.isArray(resp.body) ? resp.body : [];
      if (isQuickPerfEnabled()) {
        const bytes = JSON.stringify(notes).length;
        perfRecordDuration(
          safeOffset > 0 ? 'api.notesOlder' : 'api.notesPage',
          performance.now() - t0,
          bytes,
          `${slug} (${notes.length})`,
        );
      }
      const totalHeader = Number(resp.headers.get('X-Total-Count'));
      const hasMoreHeader = resp.headers.get('X-Has-More');
      const total = Number.isFinite(totalHeader) && totalHeader >= 0 ? totalHeader : safeOffset + notes.length;
      const hasMore =
        hasMoreHeader !== null
          ? hasMoreHeader === 'true'
          : safeOffset + notes.length < total;
      return { notes, total, hasMore };
    } catch (err) {
      throw new Error(toApiErrorMessage(err));
    }
  }

  createNote(slug: string, input: CreateNoteInput): Promise<BoardNoteView> {
    return this.request<BoardNoteView>('POST', `/boards/${encodeURIComponent(slug)}/notes`, input);
  }

  updateNote(noteId: string, input: UpdateNoteInput): Promise<BoardNoteView> {
    return this.request<BoardNoteView>('PATCH', `/notes/${encodeURIComponent(noteId)}`, input);
  }

  pinNote(noteId: string, pinned?: boolean): Promise<BoardNoteView> {
    return this.request<BoardNoteView>('PATCH', `/notes/${encodeURIComponent(noteId)}/pin`, {
      pinned,
    });
  }

  deleteNote(
    noteId: string,
    permanent = false,
  ): Promise<{ deleted: boolean; hidden?: boolean; seasonsDeleted: boolean; timelinesDeleted: boolean }> {
    const suffix = permanent ? '?permanent=true' : '';
    return this.request('DELETE', `/notes/${encodeURIComponent(noteId)}${suffix}`);
  }

  restoreNote(noteId: string): Promise<BoardNoteView> {
    return this.request<BoardNoteView>('POST', `/notes/${encodeURIComponent(noteId)}/restore`);
  }

  transferNote(noteId: string, input: TransferNoteInput): Promise<TransferNoteResult> {
    return this.request<TransferNoteResult>('POST', `/notes/${encodeURIComponent(noteId)}/transfer`, input);
  }

  getNoteLikes(noteId: string): Promise<BoardNoteLikesSummaryView> {
    return this.request<BoardNoteLikesSummaryView>('GET', `/notes/${encodeURIComponent(noteId)}/likes`);
  }

  addNoteLike(noteId: string, input: CreateNoteLikeInput): Promise<QuickNoteLikeMutationResult> {
    return this.request<QuickNoteLikeMutationResult>(
      'POST',
      `/notes/${encodeURIComponent(noteId)}/likes`,
      input,
    );
  }

  removeNoteLike(noteId: string, likeId: string): Promise<QuickNoteLikeDeleteResult> {
    return this.request<QuickNoteLikeDeleteResult>(
      'DELETE',
      `/notes/${encodeURIComponent(noteId)}/likes/${encodeURIComponent(likeId)}`,
    );
  }

  listNoteComments(noteId: string): Promise<BoardNoteCommentsResponse> {
    return this.request<BoardNoteCommentsResponse>(
      'GET',
      `/notes/${encodeURIComponent(noteId)}/comments`,
    );
  }

  addNoteComment(noteId: string, input: CreateNoteCommentInput): Promise<QuickNoteCommentMutationResult> {
    return this.request<QuickNoteCommentMutationResult>(
      'POST',
      `/notes/${encodeURIComponent(noteId)}/comments`,
      input,
    );
  }

  updateNoteComment(
    noteId: string,
    commentId: string,
    input: UpdateNoteCommentInput,
  ): Promise<QuickNoteCommentMutationResult> {
    return this.request<QuickNoteCommentMutationResult>(
      'PATCH',
      `/notes/${encodeURIComponent(noteId)}/comments/${encodeURIComponent(commentId)}`,
      input,
    );
  }

  deleteNoteComment(noteId: string, commentId: string): Promise<QuickNoteCommentDeleteResult> {
    return this.request<QuickNoteCommentDeleteResult>(
      'DELETE',
      `/notes/${encodeURIComponent(noteId)}/comments/${encodeURIComponent(commentId)}`,
    );
  }

  listCommentReactions(
    noteId: string,
    commentId: string,
  ): Promise<BoardCommentReactionsSummaryView> {
    return this.request<BoardCommentReactionsSummaryView>(
      'GET',
      `/notes/${encodeURIComponent(noteId)}/comments/${encodeURIComponent(commentId)}/reactions`,
    );
  }

  toggleCommentReaction(
    noteId: string,
    commentId: string,
    input: ToggleCommentReactionInput,
  ): Promise<QuickCommentReactionMutationResult> {
    return this.request<QuickCommentReactionMutationResult>(
      'POST',
      `/notes/${encodeURIComponent(noteId)}/comments/${encodeURIComponent(commentId)}/reactions`,
      input,
    );
  }

  removeCommentReaction(
    noteId: string,
    commentId: string,
    reactionId: string,
  ): Promise<QuickCommentReactionDeleteResult> {
    return this.request<QuickCommentReactionDeleteResult>(
      'DELETE',
      `/notes/${encodeURIComponent(noteId)}/comments/${encodeURIComponent(commentId)}/reactions/${encodeURIComponent(reactionId)}`,
    );
  }

  listActors(): Promise<BoardActor[]> {
    return this.request<BoardActor[]>('GET', '/actors');
  }

  /* ─────────────────────────── Lemon Quests API ────────────────────────── */

  getQuestDay(
    slug: string,
    dateKey?: string,
    checkTasks = false,
  ): Promise<QuestDayBundleView> {
    let params = new HttpParams();
    if (dateKey) params = params.set('date', dateKey);
    if (checkTasks) params = params.set('checkTasks', 'true');
    return this.request<QuestDayBundleView>(
      'GET',
      `/boards/${encodeURIComponent(slug)}/quests/day`,
      undefined,
      params,
    );
  }

  createQuestTemplate(slug: string, input: CreateQuestTemplateInput): Promise<QuestTemplateView> {
    return this.request<QuestTemplateView>(
      'POST',
      `/boards/${encodeURIComponent(slug)}/quests/templates`,
      input,
    );
  }

  updateQuestTemplate(
    slug: string,
    templateId: string,
    input: UpdateQuestTemplateInput,
  ): Promise<QuestTemplateView> {
    return this.request<QuestTemplateView>(
      'PATCH',
      `/boards/${encodeURIComponent(slug)}/quests/templates/${encodeURIComponent(templateId)}`,
      input,
    );
  }

  deleteQuestTemplate(slug: string, templateId: string): Promise<{ deleted: boolean }> {
    return this.request<{ deleted: boolean }>(
      'DELETE',
      `/boards/${encodeURIComponent(slug)}/quests/templates/${encodeURIComponent(templateId)}`,
    );
  }

  async applyQuestStarterPreset(slug: string, dateKey?: string): Promise<QuestDayBundleView> {
    let params = new HttpParams();
    if (dateKey) params = params.set('date', dateKey);
    const res = await this.request<{ createdCount?: number; bundle?: QuestDayBundleView } | QuestDayBundleView>(
      'POST',
      `/boards/${encodeURIComponent(slug)}/quests/preset/starter`,
      {},
      params,
    );
    const bundle = unwrapQuestBundle(res);
    if (!bundle) {
      throw new Error('Некорректный ответ сервера при создании стартового набора квестов');
    }
    return bundle;
  }

  async toggleQuestRun(
    slug: string,
    templateId: string,
    input: ToggleQuestRunInput,
  ): Promise<QuestDayBundleView | QuestDailyRunView> {
    return this.request<QuestDayBundleView | QuestDailyRunView>(
      'PATCH',
      `/boards/${encodeURIComponent(slug)}/quests/runs/${encodeURIComponent(templateId)}/toggle`,
      input,
    );
  }

  async updateQuestStepRun(
    slug: string,
    runId: string,
    stepId: string,
    input: UpdateQuestStepRunInput,
  ): Promise<QuestDayBundleView | QuestStepRunView> {
    return this.request<QuestDayBundleView | QuestStepRunView>(
      'PATCH',
      `/boards/${encodeURIComponent(slug)}/quests/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}`,
      input,
    );
  }

  publishQuestRunToNote(
    slug: string,
    runId: string,
  ): Promise<{ noteId: string; run: QuestDailyRunView }> {
    return this.request<{ noteId: string; run: QuestDailyRunView }>(
      'POST',
      `/boards/${encodeURIComponent(slug)}/quests/runs/${encodeURIComponent(runId)}/publish-note`,
      {},
    );
  }

  async syncQuestTasks(slug: string, dateKey?: string): Promise<QuestSyncTasksResult> {
    let params = new HttpParams();
    if (dateKey) params = params.set('date', dateKey);
    const res = await this.request<Partial<QuestSyncTasksResult> | QuestDayBundleView>(
      'POST',
      `/boards/${encodeURIComponent(slug)}/quests/tasks/sync`,
      {},
      params,
    );
    const bundle = unwrapQuestBundle(res);
    if (!bundle) {
      throw new Error('Некорректный ответ сервера при синхронизации Lemon Tasks');
    }
    const meta = res as Partial<QuestSyncTasksResult>;
    return {
      reachable: meta.reachable ?? bundle.tasksBridgeReachable ?? true,
      updatedLinks: typeof meta.updatedLinks === 'number' ? meta.updatedLinks : 0,
      bundle,
    };
  }

  listTasksBridgeBoards(): Promise<{ reachable: boolean; boards: Array<{ id: string; title: string; keyPrefix?: string }> }> {
    return this.request('GET', '/quests/tasks-bridge/boards');
  }

  searchTasksBridge(
    search?: string,
    boardId?: string,
  ): Promise<{
    reachable: boolean;
    tasks: Array<{
      id: string;
      key: string;
      boardId: string;
      title: string;
      status: string;
      todoItems?: Array<{ id: string; title: string; completed: boolean; itemStatus?: string }>;
    }>;
  }> {
    let params = new HttpParams();
    if (search?.trim()) params = params.set('search', search.trim());
    if (boardId?.trim()) params = params.set('boardId', boardId.trim());
    return this.request('GET', '/quests/tasks-bridge/search', undefined, params);
  }

  linkQuestToTask(slug: string, input: LinkQuestToTaskInput): Promise<QuestDayBundleView | QuestTemplateView> {
    return this.request<QuestDayBundleView | QuestTemplateView>(
      'POST',
      `/boards/${encodeURIComponent(slug)}/quests/tasks/link`,
      input,
    );
  }

  async createAndLinkQuestTask(
    slug: string,
    input: CreateTaskFromQuestInput,
  ): Promise<QuestCreateTaskResult | QuestTemplateView> {
    return this.request<QuestCreateTaskResult | QuestTemplateView>(
      'POST',
      `/boards/${encodeURIComponent(slug)}/quests/tasks/create`,
      input,
    );
  }

  async uploadMedia(file: File): Promise<BoardNoteMedia> {
    const form = new FormData();
    form.append('file', file);
    form.append('folderPath', 'boards');
    const t0 = isQuickPerfEnabled() ? performance.now() : 0;
    try {
      const res = await firstValueFrom(this.http.post<BoardNoteMedia>(`${this.base}/media/upload`, form));
      if (isQuickPerfEnabled()) {
        perfRecordDuration('api.mediaUpload', performance.now() - t0, file.size, file.name);
      }
      return res;
    } catch (err) {
      throw new Error(toApiErrorMessage(err));
    }
  }

  private classifyApiBucket(path: string): string {
    if (path.includes('/quests')) return 'api.quests';
    if (path.includes('/likes') || path.includes('/comments') || path.includes('/reactions')) {
      return 'api.social';
    }
    if (path.includes('/notes')) return 'api.notes';
    if (path.startsWith('/board-folders')) return 'api.folders';
    if (path.startsWith('/actors')) return 'api.actors';
    if (path.startsWith('/boards')) return 'api.boards';
    return 'api.other';
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    params?: HttpParams,
  ): Promise<T> {
    const url = `${this.base}${path}`;
    const options = params ? { params } : {};
    const t0 = isQuickPerfEnabled() ? performance.now() : 0;
    try {
      const obs =
        method === 'GET'
          ? this.http.get<T>(url, options)
          : method === 'DELETE'
            ? this.http.delete<T>(url, options)
            : method === 'POST'
              ? this.http.post<T>(url, body ?? {}, options)
              : this.http.patch<T>(url, body ?? {}, options);
      const res = await firstValueFrom(obs);
      if (isQuickPerfEnabled()) {
        const bytes = res ? JSON.stringify(res).length : 0;
        perfRecordDuration(this.classifyApiBucket(path), performance.now() - t0, bytes, `${method} ${path}`);
      }
      return res;
    } catch (err) {
      throw new Error(toApiErrorMessage(err));
    }
  }
}
