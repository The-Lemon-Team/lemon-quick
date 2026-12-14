import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { BoardView, WorkstationUser } from '@lemon/boards-sdk';
import { ServerEnvKey, ServerEnvOption } from '../../core/chat-types';
import { ChatThemeKind } from '../../core/theme-mode.service';

@Component({
  selector: 'app-board-sidebar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './board-sidebar.component.html',
})
export class BoardSidebarComponent {
  readonly boards = input<BoardView[]>([]);
  readonly activeSlug = input<string | null>(null);
  readonly search = input('');
  readonly favoritesOnly = input(false);
  readonly loading = input(false);
  readonly workstation = input<WorkstationUser>('ПК-1');
  readonly workstations = input<readonly WorkstationUser[]>(['ПК-1', 'ПК-2', 'ПК-3']);
  readonly envKey = input<ServerEnvKey>('proxy');
  readonly envOptions = input<readonly ServerEnvOption[]>([]);
  readonly mobileMode = input(false);
  readonly theme = input<ChatThemeKind>('cosmic');

  readonly selectBoard = output<string>();
  readonly toggleFavorite = output<BoardView>();
  readonly searchChange = output<string>();
  readonly favoritesOnlyToggle = output<void>();
  readonly workstationChange = output<WorkstationUser>();
  readonly envChange = output<ServerEnvKey>();
  readonly reload = output<void>();
  readonly toggleTheme = output<void>();

  boardIcon(board: BoardView): string {
    const title = board.title.trim();
    const first = Array.from(title)[0] ?? '';
    if (first && /\p{Extended_Pictographic}/u.test(first)) return first;
    switch (board.boardMode) {
      case 'HORIZONTAL_TIMELINE':
        return '🌍';
      case 'VERTICAL_TIMELINE':
        return '💨';
      case 'DIARY':
        return '📓';
      case 'DESKTOP':
        return '🖥️';
      default:
        return '🧩';
    }
  }

  boardModeLabel(board: BoardView): string {
    switch (board.boardMode) {
      case 'HORIZONTAL_TIMELINE':
        return 'Земля';
      case 'VERTICAL_TIMELINE':
        return 'Воздух';
      case 'DIARY':
        return 'Дневник';
      case 'DESKTOP':
        return 'Стол';
      default:
        return 'Доска';
    }
  }

  boardAccent(board: BoardView): string {
    if (board.style?.accent && board.style.accent.startsWith('#')) return board.style.accent;
    switch (board.boardMode) {
      case 'HORIZONTAL_TIMELINE':
        return '#38bdf8';
      case 'VERTICAL_TIMELINE':
        return '#a78bfa';
      case 'DIARY':
        return '#fb923c';
      default:
        return '#7c3aed';
    }
  }

  onSearchInput(event: Event): void {
    this.searchChange.emit((event.target as HTMLInputElement).value);
  }

  onEnvSelect(event: Event): void {
    this.envChange.emit((event.target as HTMLSelectElement).value as ServerEnvKey);
  }

  onFavoriteClick(event: Event, board: BoardView): void {
    event.stopPropagation();
    this.toggleFavorite.emit(board);
  }
}
