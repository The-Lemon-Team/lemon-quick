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
  ToggleCommentReactionInput,
  TransferNoteInput,
  TransferNoteResult,
  UpdateBoardFolderInput,
  UpdateBoardInput,
  UpdateNoteCommentInput,
  UpdateNoteInput,
} from '@lemon/boards-sdk';
import { EnvironmentService } from './environment.service';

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

  listNotes(slug: string, _limit?: number): Promise<BoardNoteView[]> {
    return this.request<BoardNoteView[]>('GET', `/boards/${encodeURIComponent(slug)}/notes`);
  }

  listRecentNotes(slug: string, limit = 40, sort: BoardNoteSort = 'recent'): Promise<BoardNoteView[]> {
    const params = new HttpParams()
      .set('limit', String(Math.max(1, Math.min(200, Math.floor(limit)))))
      .set('sort', sort);
    return this.request<BoardNoteView[]>('GET', `/boards/${encodeURIComponent(slug)}/notes`, undefined, params);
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

  async uploadMedia(file: File): Promise<BoardNoteMedia> {
    const form = new FormData();
    form.append('file', file);
    form.append('folderPath', 'boards');
    try {
      return await firstValueFrom(this.http.post<BoardNoteMedia>(`${this.base}/media/upload`, form));
    } catch (err) {
      throw new Error(toApiErrorMessage(err));
    }
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    params?: HttpParams,
  ): Promise<T> {
    const url = `${this.base}${path}`;
    const options = params ? { params } : {};
    try {
      const obs =
        method === 'GET'
          ? this.http.get<T>(url, options)
          : method === 'DELETE'
            ? this.http.delete<T>(url, options)
            : method === 'POST'
              ? this.http.post<T>(url, body ?? {}, options)
              : this.http.patch<T>(url, body ?? {}, options);
      return await firstValueFrom(obs);
    } catch (err) {
      throw new Error(toApiErrorMessage(err));
    }
  }
}
