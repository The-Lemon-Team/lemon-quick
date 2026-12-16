import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  BoardActor,
  BoardFolderView,
  BoardNoteMedia,
  BoardNoteView,
  BoardView,
  CreateBoardFolderInput,
  CreateBoardInput,
  CreateNoteInput,
  UpdateBoardFolderInput,
  UpdateBoardInput,
  UpdateNoteInput,
} from '@lemon/boards-sdk';
import { EnvironmentService } from './environment.service';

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
