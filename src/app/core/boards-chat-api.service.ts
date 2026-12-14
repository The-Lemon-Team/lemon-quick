import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  BoardActor,
  BoardNoteMedia,
  BoardNoteView,
  BoardView,
  CreateNoteInput,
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

  favoriteBoard(slug: string, favorite?: boolean): Promise<BoardView> {
    return this.request<BoardView>('PATCH', `/boards/${encodeURIComponent(slug)}/favorite`, {
      favorite,
    });
  }

  listNotes(slug: string, _limit?: number): Promise<BoardNoteView[]> {
    return this.request<BoardNoteView[]>('GET', `/boards/${encodeURIComponent(slug)}/notes`);
  }

  createNote(slug: string, input: CreateNoteInput): Promise<BoardNoteView> {
    return this.request<BoardNoteView>('POST', `/boards/${encodeURIComponent(slug)}/notes`, input);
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
    method: 'GET' | 'POST' | 'PATCH',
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
          : method === 'POST'
            ? this.http.post<T>(url, body ?? {}, options)
            : this.http.patch<T>(url, body ?? {}, options);
      return await firstValueFrom(obs);
    } catch (err) {
      throw new Error(toApiErrorMessage(err));
    }
  }
}
