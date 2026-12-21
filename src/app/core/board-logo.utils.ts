import { BoardView } from '@lemon/boards-sdk';

export function resolveHeroThumbUrl(
  rawUrl: string | null | undefined,
  base: string,
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^(?:data:|blob:)/i.test(trimmed)) return trimmed;
  const thumbPath = trimmed
    .replace(/(\/api\/media\/[^/?#]+\/file\/)(?:full|original|auto)([?#].*)?$/i, '$1thumb$2')
    .replace(/(\/api\/media\/[^/?#]+\/file)([?#].*)?$/i, '$1/thumb$2');
  if (/^https?:\/\//i.test(thumbPath)) return thumbPath;
  const cleanBase = base.replace(/\/+$/, '');
  const cleanPath = thumbPath.startsWith('/') ? thumbPath : `/${thumbPath}`;
  return cleanBase ? `${cleanBase}${cleanPath}` : cleanPath;
}

export function resolveBoardAssetUrl(
  rawUrl: string | null | undefined,
  boardsApiBase: string,
  mediaApiBase: string,
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^(?:https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (cleanPath.startsWith('/api/')) {
    const boardsOrigin = boardsApiBase.replace(/\/api\/?$/i, '').replace(/\/+$/, '');
    return boardsOrigin ? `${boardsOrigin}${cleanPath}` : cleanPath;
  }
  const cleanMediaBase = mediaApiBase.replace(/\/+$/, '');
  return cleanMediaBase ? `${cleanMediaBase}${cleanPath}` : cleanPath;
}

export function resolveBoardLogoUrl(
  board: BoardView | null | undefined,
  boardsApiBase: string,
  mediaApiBase: string,
): string | null {
  return resolveBoardAssetUrl(board?.style?.logoUrl, boardsApiBase, mediaApiBase);
}

export function isQuestsCapableBoard(board: BoardView | null | undefined): boolean {
  if (!board) return false;
  if (board.boardMode === 'QUESTS') return true;
  const desktopWidgets = board.desktopConfig?.widgets;
  if (Array.isArray(desktopWidgets) && desktopWidgets.some((w) => String(w?.kind ?? '').startsWith('QUEST_'))) {
    return true;
  }
  const simpleBoards = board.simpleBoards;
  if (
    Array.isArray(simpleBoards) &&
    simpleBoards.some((tab) => Array.isArray(tab?.widgets) && tab.widgets.some((w) => String(w?.kind ?? '').startsWith('QUEST_')))
  ) {
    return true;
  }
  return false;
}

export function resolveBoardLogoIcon(board: BoardView | null | undefined): string {
  if (!board) return '🧩';
  const explicit = board.style?.icon?.trim();
  if (explicit) return explicit;
  const title = board.title.trim();
  const first = Array.from(title)[0] ?? '';
  if (first && /\p{Extended_Pictographic}/u.test(first)) return first;
  if (isQuestsCapableBoard(board)) return '🎯';
  switch (board.boardMode) {
    case 'HORIZONTAL_TIMELINE':
      return '🌍';
    case 'VERTICAL_TIMELINE':
      return '💨';
    case 'DIARY':
      return '📓';
    case 'DESKTOP':
      return '🖥️';
    case 'QUESTS':
      return '🎯';
    default:
      return '🧩';
  }
}

export function resolveBoardAccent(board: BoardView | null | undefined): string {
  if (board?.style?.accent && /^#[0-9a-f]{3,8}$/i.test(board.style.accent)) {
    return board.style.accent;
  }
  switch (board?.boardMode) {
    case 'HORIZONTAL_TIMELINE':
      return '#38bdf8';
    case 'VERTICAL_TIMELINE':
      return '#a78bfa';
    case 'DIARY':
      return '#fb923c';
    case 'DESKTOP':
      return '#10b981';
    case 'QUESTS':
      return '#f59e0b';
    default:
      return '#7c3aed';
  }
}

export function resolveBoardModeLabel(board: BoardView | null | undefined): string {
  if (!board) return 'Доска';
  switch (board.boardMode) {
    case 'HORIZONTAL_TIMELINE':
      return 'Земля';
    case 'VERTICAL_TIMELINE':
      return 'Воздух';
    case 'DIARY':
      return 'Дневник';
    case 'DESKTOP':
      return 'Стол';
    case 'QUESTS':
      return 'Квесты';
    default:
      return 'Доска';
  }
}
