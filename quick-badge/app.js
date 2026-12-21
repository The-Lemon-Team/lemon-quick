const ENV_PRESETS = {
  proxy: {
    boards: '/api',
    boardsWeb: 'http://192.168.1.100:4260',
    media: '',
    heroesAvatars: '/local/heroes-avatars.json',
    heroes: '/heroes-assets',
  },
  lan: {
    boards: 'http://192.168.1.100:3060/api',
    boardsWeb: 'http://192.168.1.100:4260',
    media: 'http://192.168.1.100:3005',
    heroesAvatars: 'http://192.168.1.100:3050/api/heroes',
    heroes: 'http://192.168.1.100:4250',
  },
  local: {
    boards: 'http://127.0.0.1:3060/api',
    boardsWeb: 'http://127.0.0.1:4260',
    media: 'http://127.0.0.1:3005',
    heroesAvatars: 'http://127.0.0.1:3050/api/heroes',
    heroes: 'http://127.0.0.1:4250',
  },
  tailscale: {
    boards: 'http://100.72.50.18:3060/api',
    boardsWeb: 'http://100.72.50.18:4260',
    media: 'http://100.72.50.18:3005',
    heroesAvatars: 'http://100.72.50.18:3050/api/heroes',
    heroes: 'http://100.72.50.18:4250',
  },
};

const ENV_LABELS = {
  proxy: 'Proxy · LAN',
  lan: 'Prod LAN',
  local: 'Local Dev',
  tailscale: 'Tailscale',
};

const WORKSTATIONS = ['ПК-1', 'ПК-2', 'ПК-3'];
const NOTES_LIMIT = 80;
const NOTES_STALE_MS = 8_000;
const isTauri = Boolean(window.__TAURI__);
const cap = window.Capacitor || null;
const isCapacitor = Boolean(cap?.isNativePlatform?.());
const isMobileBundle = Boolean(window.__LEMON_QUICK_MOBILE__) || isCapacitor;
const isStandalone = isTauri || isMobileBundle;
const nativeLinuxShell = window.__LEMON_SHELL__ || null;

let bundledAvatarSvgs = null;
if (isStandalone) {
  fetch('./hero-avatars.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((map) => {
      if (map && typeof map === 'object') {
        bundledAvatarSvgs = map;
        try {
          renderActorButton();
          if (state.notes.length) renderFeed(false, true);
        } catch {
          // initial render not ready yet
        }
      }
    })
    .catch(() => {
      // ignore if offline svg bundle missing
    });
}

function resolveInitialEnv() {
  const saved = loadLS('qb_env', isStandalone ? 'lan' : 'proxy');
  if (isStandalone && saved === 'proxy') return 'lan';
  return ENV_PRESETS[saved] ? saved : isStandalone ? 'lan' : 'proxy';
}

function isTouchLikeDevice() {
  return (
    isMobileBundle ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches)
  );
}

function dismissMobileKeyboard() {
  try {
    const active = document.activeElement;
    if (active && typeof active.blur === 'function' && active !== document.body) {
      active.blur();
    }
    el.messageInput?.blur?.();
    el.homeSearchInput?.blur?.();
    el.actorSearchInput?.blur?.();
  } catch {
    // ignore blur error
  }
  if (isCapacitor) {
    try {
      cap?.Plugins?.Keyboard?.hide?.();
    } catch {
      // ignore if Keyboard plugin unavailable
    }
  }
}

function tapHaptic(style = 'LIGHT') {
  if (!isCapacitor) return;
  try {
    cap?.Plugins?.Haptics?.impact?.({ style });
  } catch {
    // ignore if Haptics plugin unavailable
  }
}

const initialSlug = loadLS('qb_board', '');
const state = {
  env: resolveInitialEnv(),
  theme: loadLS('qb_theme', 'light'),
  workstation: loadLS('qb_ws', 'ПК-1'),
  view: isMobileBundle && !initialSlug ? 'home' : 'chat',
  boardFilter: 'all',
  folderFilter: loadLS('qb_folder', 'all'),
  activeSlug: initialSlug,
  selectedActorId: loadLS('qb_actor', 'actor-ginny'),
  filter: 'all',
  tagFilter: null,
  selectedTags: new Set(),
  todoMode: false,
  alwaysOnTop: Boolean(nativeLinuxShell?.initialAlwaysOnTop),
  boards: [],
  folders: [],
  actors: [],
  notes: [],
  visibleLimit: 35,
  renderedSig: '',
  editingNoteId: null,
  editDraft: null,
  confirmDeleteNoteId: null,
  pendingMedia: [],
  sending: false,
  subView: 'chat',
  questDateKey: '',
  questKindFilter: 'ALL',
  questBundle: null,
  questLoading: false,
  collapsedChecklists: new Set(),
};

// Stale-while-revalidate per-board notes cache + in-flight deduplication + YouTube oEmbed cache
const notesCache = new Map();
const inFlightNotes = new Map();
const ytMetaCache = new Map();
const ytInFlight = new Map();
let linkModalTarget = null;

const $ = (id) => document.getElementById(id);
const el = {
  badgePanel: $('badgePanel'),
  homeView: $('homeView'),
  chatView: $('chatView'),
  homeBtn: $('homeBtn'),
  chatTitleBtn: $('chatTitleBtn'),
  activeBoardTitle: $('activeBoardTitle'),
  activeBoardCount: $('activeBoardCount'),
  homeHeadTitle: $('homeHeadTitle'),
  homeTotalCount: $('homeTotalCount'),
  copyBoardLinkBtn: $('copyBoardLinkBtn'),
  newBoardBtn: $('newBoardBtn'),
  backToChatBtn: $('backToChatBtn'),
  singleBoardsBar: $('singleBoardsBar'),
  createBoardModal: $('createBoardModal'),
  createBoardClose: $('createBoardClose'),
  newBoardTitleInput: $('newBoardTitleInput'),
  newBoardModeSelect: $('newBoardModeSelect'),
  newBoardPrivateInput: $('newBoardPrivateInput'),
  newBoardAgentsInput: $('newBoardAgentsInput'),
  createBoardCancelBtn: $('createBoardCancelBtn'),
  createBoardSubmitBtn: $('createBoardSubmitBtn'),
  homeSearchInput: $('homeSearchInput'),
  envPickerBtn: $('envPickerBtn'),
  envLabel: $('envLabel'),
  envMenu: $('envMenu'),
  homeFolderPills: $('homeFolderPills'),
  homeFilterPills: $('homeFilterPills'),
  homeBoardsList: $('homeBoardsList'),
  wsBtn: $('wsBtn'),
  themeBtn: $('themeBtn'),
  pinTopBtn: $('pinTopBtn'),
  refreshBtn: $('refreshBtn'),
  activeTagClear: $('activeTagClear'),
  statusDot: $('statusDot'),
  feedContainer: $('feedContainer'),
  feedList: $('feedList'),
  quickTagsRow: $('quickTagsRow'),
  mediaPreviewRow: $('mediaPreviewRow'),
  actorPickerBtn: $('actorPickerBtn'),
  actorAvatarSlot: $('actorAvatarSlot'),
  actorNameSlot: $('actorNameSlot'),
  actorPopover: $('actorPopover'),
  actorSearchInput: $('actorSearchInput'),
  actorList: $('actorList'),
  insertLinkBtn: $('insertLinkBtn'),
  pasteClipBtn: $('pasteClipBtn'),
  fileInput: $('fileInput'),
  todoModeBtn: $('todoModeBtn'),
  messageInput: $('messageInput'),
  sendBtn: $('sendBtn'),
  linkModal: $('linkModal'),
  linkModalClose: $('linkModalClose'),
  linkTextInput: $('linkTextInput'),
  linkUrlInput: $('linkUrlInput'),
  linkCancelBtn: $('linkCancelBtn'),
  linkApplyBtn: $('linkApplyBtn'),
  lightbox: $('lightbox'),
  lightboxImg: $('lightboxImg'),
  lightboxCaption: $('lightboxCaption'),
  lightboxLink: $('lightboxLink'),
  lightboxClose: $('lightboxClose'),
  toastBar: $('toastBar'),
  boardSubModeBar: $('boardSubModeBar'),
  tabQuestsBtn: $('tabQuestsBtn'),
  tabChatBtn: $('tabChatBtn'),
  questsStage: $('questsStage'),
  chatFilterStrip: $('chatFilterStrip'),
  chatComposerWrap: $('chatComposerWrap'),
  qPrevDayBtn: $('qPrevDayBtn'),
  qTodayBtn: $('qTodayBtn'),
  qNextDayBtn: $('qNextDayBtn'),
  qSyncTasksBtn: $('qSyncTasksBtn'),
  qAddBtn: $('qAddBtn'),
  qProgressFill: $('qProgressFill'),
  qProgressLabel: $('qProgressLabel'),
  qFilterPills: $('qFilterPills'),
  questsBody: $('questsBody'),
  createQuestModal: $('createQuestModal'),
  createQuestClose: $('createQuestClose'),
  createQuestCancelBtn: $('createQuestCancelBtn'),
  createQuestSubmitBtn: $('createQuestSubmitBtn'),
  newQuestKindSelect: $('newQuestKindSelect'),
  newQuestTitleInput: $('newQuestTitleInput'),
  newQuestSlotSelect: $('newQuestSlotSelect'),
  newQuestTimeInput: $('newQuestTimeInput'),
  newQuestStepsInput: $('newQuestStepsInput'),
  newQuestTargetInput: $('newQuestTargetInput'),
  qRoutineFields: $('qRoutineFields'),
  qChecklistField: $('qChecklistField'),
  qHabitField: $('qHabitField'),
};

function loadLS(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function saveLS(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // ignore quota/private errors
  }
}

function loadJSON(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function envCfg() {
  return ENV_PRESETS[state.env] || (isStandalone ? ENV_PRESETS.lan : ENV_PRESETS.proxy);
}

function identityHeaders() {
  return {
    'x-profile-id': '1f3e6a64-721c-4d1d-8d52-6c3f4e30d30b',
    'x-profile-name': encodeURIComponent('Мой Дом (Игрок)'),
    'x-profile-type': 'HUMAN',
    'x-workstation-user': state.workstation.replace('ПК-', 'PC-'),
  };
}

async function apiFetch(path, opts = {}) {
  const headers = { ...identityHeaders(), ...(opts.headers || {}) };
  if (opts.body && !(opts.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${envCfg().boards}${path}`, { ...opts, headers });
  if (!res.ok) {
    let msg = `API ${res.status}`;
    try {
      const err = await res.json();
      msg = err.message || err.error || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

function resolveHeroUrl(rawUrl) {
  if (!rawUrl) return null;
  const normalized = rawUrl
    .trim()
    .replace(/(\/api\/media\/[^/?#]+\/file\/)(full|original|auto)([?#].*)?$/i, '$1thumb$3');
  if (/^https?:\/\//i.test(normalized)) return normalized;
  return `${envCfg().heroes.replace(/\/+$/, '')}${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
}

function resolveMediaUrl(rawUrl) {
  if (!rawUrl) return '';
  const clean = rawUrl.trim();
  if (/^https?:\/\//i.test(clean) || clean.startsWith('data:') || clean.startsWith('blob:')) {
    return clean;
  }
  const mediaBase = envCfg().media || '';
  if (!mediaBase) return clean.startsWith('/') ? clean : `/${clean}`;
  return `${mediaBase.replace(/\/+$/, '')}${clean.startsWith('/') ? clean : `/${clean}`}`;
}

function openLightbox(fullUrl, caption) {
  el.lightboxImg.src = fullUrl;
  el.lightboxCaption.textContent = caption || 'Изображение';
  el.lightboxLink.href = fullUrl;
  el.lightbox.classList.remove('hidden');
}

function closeLightbox() {
  el.lightbox.classList.add('hidden');
  el.lightboxImg.src = '';
}

function extractYoutubeId(rawUrl) {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? { id, isShorts: false, url: u.href } : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return { id: v, isShorts: false, url: u.href };
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
        const id = parts[1];
        if (/^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
          return { id, isShorts: parts[0] === 'shorts', url: u.href };
        }
      }
    }
  } catch {
    // invalid url
  }
  return null;
}

function isSafeHttpUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Parses `[label](url)` markdown links and bare `https://...` URLs safely into DOM nodes & extracts YouTube items. */
function renderRichTextWithYoutube(container, text, extraLinkUrl, extraLinkTitle) {
  const ytMap = new Map();
  const tokenRe = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')\]]+)/g;
  let lastIndex = 0;
  let match;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const mdLabel = match[1];
    const mdUrl = match[2];
    const bareUrl = match[3];
    const href = mdUrl || bareUrl;
    const label = mdLabel || (bareUrl.length > 52 ? `${bareUrl.slice(0, 48)}…` : bareUrl);

    if (isSafeHttpUrl(href)) {
      const a = document.createElement('a');
      a.className = 'rich-link';
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = label;
      container.appendChild(a);

      const yt = extractYoutubeId(href);
      if (yt && !ytMap.has(yt.id)) {
        ytMap.set(yt.id, { ...yt, customTitle: mdLabel || null });
      }
    } else {
      container.appendChild(document.createTextNode(match[0]));
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }

  if (extraLinkUrl && isSafeHttpUrl(extraLinkUrl)) {
    const yt = extractYoutubeId(extraLinkUrl);
    if (yt && !ytMap.has(yt.id)) {
      ytMap.set(yt.id, { ...yt, customTitle: extraLinkTitle || null });
    }
  }

  return Array.from(ytMap.values()).slice(0, 3);
}

function fetchYoutubeMeta(id, url) {
  if (ytMetaCache.has(id)) return Promise.resolve(ytMetaCache.get(id));
  if (ytInFlight.has(id)) return ytInFlight.get(id);
  const endpoint = isStandalone
    ? `https://noembed.com/embed?url=${encodeURIComponent(url || `https://www.youtube.com/watch?v=${id}`)}`
    : `/local/youtube-oembed?id=${encodeURIComponent(id)}&url=${encodeURIComponent(url)}`;
  const req = fetch(endpoint)
    .then((r) => (r.ok ? r.json() : null))
    .then((raw) => {
      if (!raw) return null;
      const data = isStandalone
        ? {
            id,
            url: url || `https://www.youtube.com/watch?v=${id}`,
            isShorts: /\/shorts\//i.test(url || ''),
            title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : null,
            author: typeof raw.author_name === 'string' && raw.author_name.trim() ? raw.author_name.trim() : null,
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
          }
        : raw;
      ytMetaCache.set(id, data);
      return data;
    })
    .catch(() => null)
    .finally(() => ytInFlight.delete(id));
  ytInFlight.set(id, req);
  return req;
}

function buildYoutubePreviewCard(yt) {
  const card = document.createElement('a');
  card.className = 'yt-card';
  card.href = yt.url;
  card.target = '_blank';
  card.rel = 'noopener noreferrer';

  const thumb = document.createElement('div');
  thumb.className = 'yt-card__thumb';
  const img = document.createElement('img');
  img.src = `https://i.ytimg.com/vi/${yt.id}/mqdefault.jpg`;
  img.alt = yt.customTitle || 'YouTube превью';
  img.decoding = 'async';
  img.loading = 'lazy';
  img.onerror = () => {
    if (!img.dataset.fallback) {
      img.dataset.fallback = '1';
      img.src = `https://wsrv.nl/?url=i.ytimg.com/vi/${yt.id}/hqdefault.jpg`;
    } else {
      img.remove();
    }
  };
  thumb.appendChild(img);

  const play = document.createElement('span');
  play.className = 'yt-card__play';
  play.textContent = '▶';
  thumb.appendChild(play);

  if (yt.isShorts) {
    const badge = document.createElement('span');
    badge.className = 'yt-card__shorts';
    badge.textContent = 'SHORTS';
    thumb.appendChild(badge);
  }

  const info = document.createElement('div');
  info.className = 'yt-card__info';
  const titleEl = document.createElement('span');
  titleEl.className = 'yt-card__title';
  const cached = ytMetaCache.get(yt.id);
  titleEl.textContent = yt.customTitle || cached?.title || (yt.isShorts ? `YouTube Shorts · ${yt.id}` : `YouTube · ${yt.id}`);

  const metaEl = document.createElement('span');
  metaEl.className = 'yt-card__meta';
  const ytBadge = document.createElement('span');
  ytBadge.className = 'yt-card__badge';
  ytBadge.textContent = '▶ YouTube';
  const authorSpan = document.createElement('span');
  authorSpan.textContent = cached?.author || (yt.isShorts ? 'Shorts' : 'Видео');
  metaEl.append(ytBadge, document.createTextNode(' · '), authorSpan);

  info.append(titleEl, metaEl);
  card.append(thumb, info);

  if (!cached) {
    fetchYoutubeMeta(yt.id, yt.url).then((meta) => {
      if (!meta) return;
      if (meta.title && !yt.customTitle) titleEl.textContent = meta.title;
      if (meta.author) authorSpan.textContent = meta.author;
    });
  }
  return card;
}

function openLinkModalFor(textarea) {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const selected = textarea.value.slice(start, end);
  linkModalTarget = { textarea, start, end };

  const looksLikeUrl = /^https?:\/\//i.test(selected.trim());
  el.linkTextInput.value = looksLikeUrl ? '' : selected;
  el.linkUrlInput.value = looksLikeUrl ? selected.trim() : '';
  el.linkModal.classList.remove('hidden');

  setTimeout(() => {
    if (el.linkTextInput.value.trim()) {
      el.linkUrlInput.focus();
    } else {
      el.linkTextInput.focus();
    }
  }, 20);
}

function closeLinkModal() {
  el.linkModal.classList.add('hidden');
  const target = linkModalTarget?.textarea;
  linkModalTarget = null;
  if (target && document.body.contains(target)) target.focus();
}

function applyLinkModal() {
  if (!linkModalTarget) return;
  const rawUrl = el.linkUrlInput.value.trim();
  const normalizedUrl = rawUrl && !/^https?:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
  if (!normalizedUrl || !isSafeHttpUrl(normalizedUrl)) {
    showToast('⚠️ Введите корректный URL (https://...)');
    el.linkUrlInput.focus();
    return;
  }
  const label = el.linkTextInput.value.trim() || normalizedUrl;
  const markdown = `[${label}](${normalizedUrl})`;
  const { textarea, start, end } = linkModalTarget;
  const before = textarea.value.slice(0, start);
  const after = textarea.value.slice(end);
  textarea.value = `${before}${markdown}${after}`;
  const cursor = before.length + markdown.length;
  textarea.setSelectionRange(cursor, cursor);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  closeLinkModal();
}

function initialsOf(name) {
  const clean = (name || '?').replace(/\(.*?\)/g, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase() || '?';
}

function renderAvatarInto(container, { imageUrl, avatarIcon, name }) {
  container.innerHTML = '';
  const photoUrl = resolveHeroUrl(imageUrl);
  const cleanKey = avatarIcon ? avatarIcon.trim() : '';
  const svgUrl = cleanKey && !isStandalone ? `/local/avatar/${encodeURIComponent(cleanKey)}.svg` : null;

  const attachSvgOrInitials = () => {
    container.innerHTML = '';
    if (isStandalone && bundledAvatarSvgs) {
      const inner = bundledAvatarSvgs[cleanKey] || bundledAvatarSvgs.default || '';
      if (inner) {
        container.innerHTML = `<svg viewBox="0 0 100 100" style="width:100%;height:100%;display:block;pointer-events:none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${cleanKey.replace(/"/g, '')}">${inner}</svg>`;
        return;
      }
    }
    if (!svgUrl) {
      container.textContent = initialsOf(name);
      return;
    }
    const svgImg = document.createElement('img');
    svgImg.src = svgUrl;
    svgImg.alt = name || 'hero';
    svgImg.decoding = 'async';
    svgImg.loading = 'lazy';
    svgImg.onerror = () => {
      container.innerHTML = '';
      container.textContent = initialsOf(name);
    };
    container.appendChild(svgImg);
  };

  if (!photoUrl) {
    attachSvgOrInitials();
    return;
  }

  const img = document.createElement('img');
  img.src = photoUrl;
  img.alt = name || 'hero';
  img.decoding = 'async';
  img.loading = 'lazy';
  img.onerror = attachSvgOrInitials;
  container.appendChild(img);
}

const timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dateTimeFmt = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function formatTime(iso, todayKey) {
  try {
    const d = new Date(iso);
    return d.toDateString() === todayKey ? timeFmt.format(d) : dateTimeFmt.format(d);
  } catch {
    return '';
  }
}

function sortNotesNewestFirst(list) {
  return [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

function notesSignature(notes) {
  if (!notes.length) return 'empty';
  let sig = `${notes.length}`;
  for (let i = 0; i < Math.min(notes.length, 80); i += 1) {
    const n = notes[i];
    sig += `|${n.id}:${n.updatedAt || n.createdAt}:${n.isPinned ? 1 : 0}:${(n.content || '').length}:${(n.tags || []).length}`;
  }
  return sig;
}

let toastTimer = null;
function showToast(text) {
  el.toastBar.textContent = text;
  el.toastBar.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toastBar.classList.add('hidden'), 2100);
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  el.themeBtn.textContent = state.theme === 'light' ? '🌙' : '☀️';
  const isDark = state.theme === 'dark';
  const barColor = isDark ? '#13112d' : '#faf8ff';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', barColor);
  if (isCapacitor && cap?.Plugins?.StatusBar) {
    const sb = cap.Plugins.StatusBar;
    Promise.resolve()
      .then(() => sb.setOverlaysWebView?.({ overlay: false }))
      .then(() => sb.setStyle?.({ style: isDark ? 'DARK' : 'LIGHT' }))
      .then(() => sb.setBackgroundColor?.({ color: barColor }))
      .catch(() => {});
  }
}

function activeBoard() {
  return state.boards.find((b) => b.slug === state.activeSlug) || state.boards[0] || null;
}

function activeActor() {
  return state.actors.find((a) => a.id === state.selectedActorId) || state.actors[0] || null;
}

function sortBoards(list) {
  return [...list].sort((a, b) => {
    if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
    return b.notesCount - a.notesCount;
  });
}

function renderHeader() {
  const board = activeBoard();
  const title = board ? board.title : 'Нет досок';
  const count = board ? board.notesCount : 0;
  const isHome = state.view === 'home';

  el.badgePanel.dataset.view = state.view;
  el.homeView.inert = !isHome;
  el.chatView.inert = isHome;
  el.activeBoardTitle.textContent = title;
  el.activeBoardCount.textContent = String(count);
  el.homeTotalCount.textContent = String(state.boards.length);
  el.wsBtn.textContent = state.workstation;

  el.homeBtn.title = isHome ? 'Вернуться в чат' : 'Главная: список досок (Esc)';
  el.chatTitleBtn.classList.toggle('hidden', isHome);
  el.homeHeadTitle.classList.toggle('hidden', !isHome);
  el.copyBoardLinkBtn?.classList.toggle('hidden', isHome || !board);
  el.newBoardBtn?.classList.toggle('hidden', !isHome);
  el.backToChatBtn.classList.toggle('hidden', !isHome || !board);

  document.title = isHome
    ? `🍋 Доски (${state.boards.length}) · Lemon Quick Badge`
    : `🍋 ${title} (${count}) · Lemon Quick Badge`;
}

function setView(nextView) {
  if (state.view === nextView) return;
  if (isTouchLikeDevice()) {
    dismissMobileKeyboard();
  }
  state.view = nextView;
  el.actorPopover.classList.add('hidden');
  renderHeader();
  if (nextView === 'home') {
    renderHomeBoards();
    if (!isTouchLikeDevice()) {
      setTimeout(() => el.homeSearchInput.focus(), 60);
    }
  } else {
    el.feedContainer.scrollTop = 0;
    if (!isTouchLikeDevice()) {
      setTimeout(() => el.messageInput.focus(), 60);
    }
  }
}

function isQuestsCapableBoard(board) {
  if (!board) return false;
  if (board.boardMode === 'QUESTS') return true;
  const dw = board.desktopConfig?.widgets;
  if (Array.isArray(dw) && dw.some((w) => String(w?.kind || '').startsWith('QUEST_'))) return true;
  const sb = board.simpleBoards;
  if (Array.isArray(sb) && sb.some((t) => Array.isArray(t?.widgets) && t.widgets.some((w) => String(w?.kind || '').startsWith('QUEST_')))) {
    return true;
  }
  return false;
}

function boardEmoji(board) {
  const first = Array.from((board.title || '').trim())[0] || '';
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

function boardModeLabel(board) {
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

function boardAccentHex(board) {
  const accent = board.style?.accent;
  if (accent && accent.startsWith('#')) return accent;
  switch (board.boardMode) {
    case 'QUESTS':
      return '#f59e0b';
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

function renderHomeFolders() {
  if (!el.homeFolderPills) return;
  const folders = Array.isArray(state.folders) ? state.folders : [];
  if (!folders.length) {
    el.homeFolderPills.classList.add('hidden');
    el.homeFolderPills.innerHTML = '';
    return;
  }

  el.homeFolderPills.classList.remove('hidden');
  el.homeFolderPills.innerHTML = '';

  const counts = new Map();
  let uncategorized = 0;
  for (const b of state.boards) {
    if (b.folderId) {
      counts.set(b.folderId, (counts.get(b.folderId) || 0) + 1);
    } else {
      uncategorized += 1;
    }
  }

  const pills = [
    { id: 'all', label: `🗂️ Все (${state.boards.length})` },
    ...folders.map((f) => ({
      id: f.id,
      label: `${f.icon || '📁'} ${f.name} (${counts.get(f.id) || 0})`,
    })),
  ];
  if (uncategorized > 0) {
    pills.push({ id: '__none__', label: `📂 Без папки (${uncategorized})` });
  }

  const frag = document.createDocumentFragment();
  for (const item of pills) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `f-pill${state.folderFilter === item.id ? ' is-active' : ''}`;
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      state.folderFilter = item.id;
      saveLS('qb_folder', item.id);
      tapHaptic('LIGHT');
      renderHomeFolders();
      renderHomeBoards();
    });
    frag.appendChild(btn);
  }
  el.homeFolderPills.appendChild(frag);
}

function isSingleBoard(board) {
  return board?.boardMode === 'SIMPLE' || board?.boardMode === 'DESKTOP';
}

function renderSingleBoardsBar() {
  if (!el.singleBoardsBar) return;
  const singles = state.boards.filter(isSingleBoard);
  if (!singles.length) {
    el.singleBoardsBar.classList.add('hidden');
    el.singleBoardsBar.innerHTML = '';
    return;
  }
  el.singleBoardsBar.classList.remove('hidden');
  el.singleBoardsBar.innerHTML = '';
  const lbl = document.createElement('span');
  lbl.className = 'single-boards-bar__label';
  lbl.textContent = '🧩 Single:';
  el.singleBoardsBar.appendChild(lbl);
  for (const b of singles.slice(0, 8)) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `single-board-chip${b.slug === state.activeSlug ? ' is-active' : ''}`;
    chip.textContent = b.title;
    chip.title = `Открыть Single Board «${b.title}»`;
    chip.addEventListener('click', () => openBoardFromHome(b.slug));
    el.singleBoardsBar.appendChild(chip);
  }
}

function renderHomeBoards() {
  renderSingleBoardsBar();
  const q = el.homeSearchInput.value.trim().toLowerCase();
  const modeFilter = state.boardFilter;
  const folderFilter = state.folderFilter || 'all';

  const filtered = state.boards.filter((b) => {
    if (folderFilter === '__none__' && b.folderId) return false;
    if (folderFilter !== 'all' && folderFilter !== '__none__' && b.folderId !== folderFilter) {
      return false;
    }
    if (modeFilter === 'favorite' && !b.isFavorite) return false;
    if (modeFilter === 'PRIVATE' && b.privacy !== 'PRIVATE') return false;
    if (modeFilter === 'SIMPLE' && !isSingleBoard(b)) return false;
    if (modeFilter === 'QUESTS' && !isQuestsCapableBoard(b)) return false;
    if (
      ['DIARY', 'HORIZONTAL_TIMELINE', 'VERTICAL_TIMELINE'].includes(modeFilter) &&
      b.boardMode !== modeFilter
    ) {
      return false;
    }
    if (!q) return true;
    return (
      (b.title || '').toLowerCase().includes(q) ||
      (b.slug || '').toLowerCase().includes(q) ||
      (b.description || '').toLowerCase().includes(q) ||
      (b.folderName || '').toLowerCase().includes(q)
    );
  });

  el.homeBoardsList.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'lemon-chat-state';
    empty.textContent = '🫧 По этому фильтру досок нет';
    el.homeBoardsList.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const b of filtered) {
    const card = document.createElement('div');
    card.setAttribute('role', 'option');
    card.tabIndex = 0;
    card.className = `home-board-card${b.slug === state.activeSlug ? ' is-active' : ''}`;

    const accent = boardAccentHex(b);
    const icon = document.createElement('div');
    icon.className = 'home-board-icon';
    icon.style.background = `${accent}24`;
    icon.style.border = `1.5px solid ${accent}66`;
    icon.textContent = boardEmoji(b);

    const main = document.createElement('div');
    main.className = 'home-board-main';

    const titleRow = document.createElement('div');
    titleRow.className = 'home-board-title-row';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'home-board-title';
    titleSpan.textContent = b.title;
    titleRow.appendChild(titleSpan);
    if (b.privacy === 'PRIVATE') {
      const lock = document.createElement('span');
      lock.textContent = '🔒';
      lock.title = 'Приватная доска';
      titleRow.appendChild(lock);
    }
    main.appendChild(titleRow);

    if (b.description) {
      const desc = document.createElement('p');
      desc.className = 'home-board-desc';
      desc.textContent = b.description;
      main.appendChild(desc);
    }

    const meta = document.createElement('div');
    meta.className = 'home-board-meta';
    const mode = document.createElement('span');
    mode.className = 'home-board-mode';
    mode.textContent = boardModeLabel(b);
    meta.appendChild(mode);
    if (b.folderName) {
      const fld = document.createElement('span');
      fld.className = 'home-board-seasons';
      fld.textContent = `${b.folderIcon || '📁'} ${b.folderName}`;
      meta.appendChild(fld);
    }
    if (b.seasonsEnabled) {
      const seasons = document.createElement('span');
      seasons.className = 'home-board-seasons';
      seasons.textContent = 'Seasons';
      meta.appendChild(seasons);
    }
    main.appendChild(meta);

    const right = document.createElement('div');
    right.className = 'home-board-right';
    const countBadge = document.createElement('span');
    countBadge.className = 'home-board-count';
    countBadge.textContent = String(b.notesCount);

    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = `home-board-star${b.isFavorite ? ' is-fav' : ''}`;
    starBtn.title = b.isFavorite ? 'Убрать из избранного' : 'В избранное';
    starBtn.textContent = '★';
    starBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFavoriteBoard(b);
    });
    right.append(countBadge, starBtn);

    card.append(icon, main, right);

    // Prefetch notes on pointer hover so opening slides in with 0ms wait
    card.addEventListener('pointerenter', () => prefetchBoardNotes(b.slug), { passive: true });
    const openBoard = () => openBoardFromHome(b.slug);
    card.addEventListener('click', openBoard);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openBoard();
      }
    });
    frag.appendChild(card);
  }
  el.homeBoardsList.appendChild(frag);
}

function renderActorButton() {
  const actor = activeActor();
  if (!actor) return;
  el.actorNameSlot.textContent = actor.name.replace(/\s*\(.*?\)\s*/g, '').trim() || actor.name;
  renderAvatarInto(el.actorAvatarSlot, {
    imageUrl: actor.avatarImageUrl,
    avatarIcon: actor.avatarIcon,
    name: actor.name,
  });
}

function renderActorList() {
  const q = el.actorSearchInput.value.trim().toLowerCase();
  const list = state.actors.filter((a) => !q || a.name.toLowerCase().includes(q));
  el.actorList.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const a of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pop-row${a.id === state.selectedActorId ? ' is-active' : ''}`;
    const avatar = document.createElement('span');
    avatar.className = 'actor-chip__avatar actor-chip__avatar--list';
    renderAvatarInto(avatar, {
      imageUrl: a.avatarImageUrl,
      avatarIcon: a.avatarIcon,
      name: a.name,
    });
    const title = document.createElement('span');
    title.className = 'pop-row__title';
    title.textContent = a.name;
    btn.append(avatar, title);
    btn.addEventListener('click', () => {
      state.selectedActorId = a.id;
      saveLS('qb_actor', a.id);
      el.actorPopover.classList.add('hidden');
      renderActorButton();
      if (!isTouchLikeDevice()) el.messageInput.focus();
    });
    frag.appendChild(btn);
  }
  el.actorList.appendChild(frag);
}

function renderFeed(scrollTopReset = false, force = false) {
  const renderKey = `${state.activeSlug}|${state.filter}|${state.tagFilter || ''}|${state.editingNoteId || ''}|${state.visibleLimit}|${notesSignature(state.notes)}`;
  if (!force && renderKey === state.renderedSig) {
    if (scrollTopReset) {
      el.feedContainer.scrollTop = 0;
      requestAnimationFrame(() => {
        el.feedContainer.scrollTop = 0;
      });
    }
    return;
  }
  state.renderedSig = renderKey;

  const actorMap = new Map(state.actors.map((a) => [a.id, a]));
  const todayKey = new Date().toDateString();
  const filtered = state.notes
    .filter((n) => {
      if (state.filter === 'pinned' && !n.isPinned) return false;
      if (state.filter === 'bug') {
        const hasBugTag = (n.tags || []).some((t) => ['bug', 'баг', 'fix', 'urgent'].includes(t.toLowerCase()));
        if (!hasBugTag) return false;
      }
      if (state.tagFilter && !(n.tags || []).includes(state.tagFilter)) return false;
      return true;
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  el.activeTagClear.classList.toggle('hidden', !state.tagFilter);
  if (state.tagFilter) el.activeTagClear.textContent = `#${state.tagFilter} ×`;

  el.feedList.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'lemon-chat-state';
    empty.textContent =
      state.filter === 'bug'
        ? '🐛 На этой доске пока нет заметок с #bug'
        : 'Пока тихо — напишите замечание внизу и нажмите Enter';
    el.feedList.appendChild(empty);
    return;
  }

  const shown = filtered.slice(0, state.visibleLimit);
  const frag = document.createDocumentFragment();
  for (const note of shown) {
    const isBug = (note.tags || []).some((t) => ['bug', 'баг'].includes(t.toLowerCase()));
    const article = document.createElement('article');
    article.className = `lemon-chat-message${isBug ? ' is-bug' : ''}`;

    const av = document.createElement('div');
    av.className = 'lemon-chat-avatar';
    const matched = note.actorId ? actorMap.get(note.actorId) : null;
    renderAvatarInto(av, {
      imageUrl: matched?.avatarImageUrl,
      avatarIcon: note.actorAvatar || matched?.avatarIcon,
      name: note.actorName,
    });

    const body = document.createElement('div');
    body.className = 'lemon-chat-body';

    const head = document.createElement('div');
    head.className = 'lemon-chat-head';
    const author = document.createElement('span');
    author.className = 'lemon-chat-author';
    author.textContent = note.actorName;
    head.appendChild(author);

    if (note.workstationUser) {
      const meta = document.createElement('span');
      meta.className = 'lemon-chat-meta';
      meta.textContent = note.workstationUser;
      head.appendChild(meta);
    }

    const time = document.createElement('span');
    time.className = 'lemon-chat-time';
    time.textContent = formatTime(note.createdAt, todayKey);
    head.appendChild(time);
    body.appendChild(head);

    if (state.editingNoteId === note.id) {
      if (!state.editDraft || state.editDraft.noteId !== note.id) {
        state.editDraft = {
          noteId: note.id,
          content: note.content || '',
          actorId: note.actorId || '',
          tagsText: (note.tags || []).map((t) => `#${t}`).join(', '),
          media: Array.isArray(note.media) ? note.media.map((m) => ({ ...m })) : [],
        };
      }
      const draft = state.editDraft;
      const editBox = document.createElement('div');
      editBox.className = 'inline-edit-box';

      const metaRow = document.createElement('div');
      metaRow.className = 'inline-edit-meta';

      const actorSelect = document.createElement('select');
      actorSelect.className = 'inline-edit-select';
      actorSelect.title = 'Персонаж сообщения';
      for (const a of state.actors) {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.name;
        if (a.id === draft.actorId) opt.selected = true;
        actorSelect.appendChild(opt);
      }
      actorSelect.addEventListener('change', () => {
        draft.actorId = actorSelect.value;
      });

      const tagsInput = document.createElement('input');
      tagsInput.type = 'text';
      tagsInput.className = 'inline-edit-tags';
      tagsInput.placeholder = '#теги через запятую';
      tagsInput.value = draft.tagsText;
      tagsInput.addEventListener('input', () => {
        draft.tagsText = tagsInput.value;
      });

      metaRow.append(actorSelect, tagsInput);

      const editInput = document.createElement('textarea');
      editInput.className = 'inline-edit-input';
      editInput.value = draft.content;
      editInput.addEventListener('input', () => {
        draft.content = editInput.value;
      });
      editInput.addEventListener('paste', async (e) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const item of items) {
          if (item.type.startsWith('image/')) {
            e.preventDefault();
            const file = item.getAsFile();
            if (file) {
              try {
                const uploaded = await uploadImageFile(file);
                draft.media.push(uploaded);
                renderFeed(false, true);
                showToast('📷 Скриншот добавлен в сообщение');
              } catch (err) {
                showToast(`⚠️ ${err.message}`);
              }
            }
          }
        }
      });
      editInput.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          openLinkModalFor(editInput);
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          saveNoteEdit(note, draft);
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          state.editingNoteId = null;
          state.editDraft = null;
          renderFeed(false, true);
        }
      });

      const editMediaRow = document.createElement('div');
      editMediaRow.className = `media-preview${draft.media.length ? '' : ' hidden'}`;
      for (let i = 0; i < draft.media.length; i++) {
        const m = draft.media[i];
        const chip = document.createElement('div');
        chip.className = 'media-chip';
        const img = document.createElement('img');
        img.src = resolveMediaUrl(m.thumbnailUrl || m.url);
        img.alt = m.caption || 'скриншот';
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'media-chip__rm';
        rm.textContent = '×';
        rm.title = 'Убрать изображение';
        rm.addEventListener('click', () => {
          draft.media.splice(i, 1);
          renderFeed(false, true);
        });
        chip.append(img, rm);
        editMediaRow.appendChild(chip);
      }

      const bar = document.createElement('div');
      bar.className = 'inline-edit-bar';
      const hint = document.createElement('span');
      hint.className = 'inline-edit-hint';
      hint.textContent = 'Ctrl+V — скрин · Ctrl+Enter — сохранить';

      const imgLabel = document.createElement('label');
      imgLabel.className = 'tool-btn';
      imgLabel.title = 'Добавить изображение';
      imgLabel.textContent = '📷';
      const imgInput = document.createElement('input');
      imgInput.type = 'file';
      imgInput.accept = 'image/*';
      imgInput.multiple = true;
      imgInput.hidden = true;
      imgInput.addEventListener('change', async () => {
        for (const f of Array.from(imgInput.files || [])) {
          try {
            const uploaded = await uploadImageFile(f);
            draft.media.push(uploaded);
          } catch (err) {
            showToast(`⚠️ ${err.message}`);
          }
        }
        renderFeed(false, true);
      });
      imgLabel.appendChild(imgInput);

      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'tool-btn';
      linkBtn.title = 'Вставить ссылку (Ctrl+K)';
      linkBtn.textContent = '🔗';
      linkBtn.addEventListener('click', () => openLinkModalFor(editInput));

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'mini-pill';
      cancelBtn.textContent = 'Отмена';
      cancelBtn.addEventListener('click', () => {
        state.editingNoteId = null;
        state.editDraft = null;
        renderFeed(false, true);
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'mini-pill mini-pill--accent';
      saveBtn.textContent = 'Сохранить';
      saveBtn.addEventListener('click', () => saveNoteEdit(note, draft));

      bar.append(hint, imgLabel, linkBtn, cancelBtn, saveBtn);
      editBox.append(metaRow, editInput, editMediaRow, bar);
      body.appendChild(editBox);
      setTimeout(() => editInput.focus(), 20);
    } else {
      const text = document.createElement('p');
      text.className = 'lemon-chat-text';
      const ytItems = renderRichTextWithYoutube(text, note.content || '', note.linkUrl, note.linkTitle);
      body.appendChild(text);

      if (ytItems.length) {
        const ytWrap = document.createElement('div');
        ytWrap.className = 'yt-previews';
        for (const yt of ytItems) {
          ytWrap.appendChild(buildYoutubePreviewCard(yt));
        }
        body.appendChild(ytWrap);
      }
    }

    if (note.media?.length) {
      const thumbs = document.createElement('div');
      thumbs.className = 'lemon-chat-thumbs';
      for (const m of note.media) {
        if (m.kind === 'IMAGE' || /\.(png|jpe?g|webp|gif)$/i.test(m.url || '')) {
          const fullUrl = resolveMediaUrl(m.url);
          const thumbUrl = resolveMediaUrl(m.thumbnailUrl || m.url);
          const link = document.createElement('a');
          link.className = 'lemon-chat-thumb';
          link.href = fullUrl;
          link.title = m.caption || m.filename || 'Открыть изображение';
          link.addEventListener('click', (e) => {
            e.preventDefault();
            openLightbox(fullUrl, m.caption || m.filename || '');
          });
          const img = document.createElement('img');
          img.src = thumbUrl;
          img.alt = m.caption || 'скриншот';
          img.decoding = 'async';
          img.loading = 'lazy';
          img.onerror = () => {
            if (img.src !== fullUrl && fullUrl) {
              img.onerror = null;
              img.src = fullUrl;
            }
          };
          link.appendChild(img);
          thumbs.appendChild(link);
        }
      }
      if (thumbs.childNodes.length) body.appendChild(thumbs);
    }

    if (note.tags?.length) {
      const tagsRow = document.createElement('div');
      tagsRow.className = 'lemon-chat-tags';
      for (const tag of note.tags) {
        const tBtn = document.createElement('button');
        tBtn.type = 'button';
        tBtn.className = `lemon-chat-tag${['bug', 'баг', 'urgent'].includes(tag.toLowerCase()) ? ' is-bug-tag' : ''}`;
        tBtn.textContent = `#${tag}`;
        tBtn.addEventListener('click', () => {
          state.tagFilter = state.tagFilter === tag ? null : tag;
          renderFeed(false);
        });
        tagsRow.appendChild(tBtn);
      }
      body.appendChild(tagsRow);
    }

    const actions = document.createElement('div');
    actions.className = 'lemon-chat-actions';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `lemon-chat-pin-btn${note.isPinned ? ' is-pinned' : ''}`;
    pinBtn.title = note.isPinned ? 'Открепить' : 'Закрепить';
    pinBtn.textContent = note.isPinned ? '📌' : '📍';
    pinBtn.addEventListener('click', () => togglePin(note));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'lemon-chat-edit-btn';
    editBtn.title = 'Редактировать текст, персонажа, теги или скриншот';
    editBtn.textContent = '✏️';
    editBtn.addEventListener('click', () => {
      const opening = state.editingNoteId !== note.id;
      state.editingNoteId = opening ? note.id : null;
      state.editDraft = null;
      state.confirmDeleteNoteId = null;
      renderFeed(false, true);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    const isConfirmingDel = state.confirmDeleteNoteId === note.id;
    delBtn.className = `lemon-chat-del-btn${isConfirmingDel ? ' is-confirm' : ''}`;
    delBtn.title = isConfirmingDel ? 'Нажмите ещё раз для удаления' : 'Удалить сообщение';
    delBtn.textContent = isConfirmingDel ? 'Удалить?' : '🗑️';
    delBtn.addEventListener('click', () => {
      if (state.confirmDeleteNoteId === note.id) {
        state.confirmDeleteNoteId = null;
        void deleteNote(note);
      } else {
        state.confirmDeleteNoteId = note.id;
        renderFeed(false, true);
        setTimeout(() => {
          if (state.confirmDeleteNoteId === note.id) {
            state.confirmDeleteNoteId = null;
            renderFeed(false, true);
          }
        }, 4000);
      }
    });

    actions.append(pinBtn, editBtn, delBtn);
    article.append(av, body, actions);
    frag.appendChild(article);
  }
  if (filtered.length > shown.length) {
    const moreWrap = document.createElement('div');
    moreWrap.style.cssText = 'display:flex;justify-content:center;padding:8px 0 4px;';
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'mini-pill';
    moreBtn.textContent = `Показать ещё (${filtered.length - shown.length})`;
    moreBtn.addEventListener('click', () => {
      state.visibleLimit += 25;
      renderFeed(false);
    });
    moreWrap.appendChild(moreBtn);
    frag.appendChild(moreWrap);
  }
  el.feedList.appendChild(frag);

  if (scrollTopReset) {
    el.feedContainer.scrollTop = 0;
    requestAnimationFrame(() => {
      el.feedContainer.scrollTop = 0;
    });
  }
}

function renderMediaPreviews() {
  el.mediaPreviewRow.classList.toggle('hidden', !state.pendingMedia.length);
  el.mediaPreviewRow.innerHTML = '';
  state.pendingMedia.forEach((item, idx) => {
    const chip = document.createElement('div');
    chip.className = 'media-chip';
    const img = document.createElement('img');
    img.src = resolveMediaUrl(item.thumbnailUrl || item.url);
    img.alt = item.filename || 'скриншот';
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'media-chip__rm';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      state.pendingMedia.splice(idx, 1);
      renderMediaPreviews();
      updateSendState();
    });
    chip.append(img, rm);
    el.mediaPreviewRow.appendChild(chip);
  });
}

function updateSendState() {
  const hasContent = Boolean(el.messageInput.value.trim()) || state.pendingMedia.length > 0;
  el.sendBtn.disabled = state.sending || !activeBoard() || !hasContent;
}

function fetchNotesDedup(slug) {
  if (inFlightNotes.has(slug)) return inFlightNotes.get(slug);
  const req = apiFetch(`/boards/${encodeURIComponent(slug)}/notes?limit=${NOTES_LIMIT}&sort=recent`)
    .then((rawNotes) => {
      const notes = sortNotesNewestFirst(Array.isArray(rawNotes) ? rawNotes : []);
      notesCache.set(slug, { notes, fetchedAt: Date.now() });
      return notes;
    })
    .finally(() => {
      inFlightNotes.delete(slug);
    });
  inFlightNotes.set(slug, req);
  return req;
}

function prefetchBoardNotes(slug) {
  const cached = notesCache.get(slug);
  if (cached && Date.now() - cached.fetchedAt < NOTES_STALE_MS) return;
  fetchNotesDedup(slug).catch(() => {
    // silent prefetch
  });
}

function openBoardFromHome(slug) {
  tapHaptic('LIGHT');
  selectBoard(slug);
  setView('chat');
}

async function selectBoard(slug) {
  state.activeSlug = slug;
  state.tagFilter = null;
  state.visibleLimit = 35;
  saveLS('qb_board', slug);
  const board = state.boards.find((b) => b.slug === slug);
  const isQuests = isQuestsCapableBoard(board);
  setSubView(isQuests ? 'quests' : 'chat', false);
  renderHeader();
  el.feedContainer.scrollTop = 0;

  if (isQuests) {
    void loadQuestDay(slug, state.questDateKey || todayLocalDateKey());
  }

  // Stale-while-revalidate: render cached notes in <1ms before any network call
  const cached = notesCache.get(slug);
  if (cached) {
    state.notes = cached.notes;
    renderFeed(true);
    if (Date.now() - cached.fetchedAt < NOTES_STALE_MS) {
      el.statusDot.textContent = '● Live';
      return;
    }
  }
  await loadNotes(slug, !cached);
}

async function loadNotes(slug, scrollTopReset = false) {
  if (!notesCache.has(slug)) el.statusDot.textContent = '…';
  try {
    const notes = await fetchNotesDedup(slug);
    if (state.activeSlug === slug) {
      state.notes = notes;
      saveJSON(`qb_last_notes_${state.env}`, { slug, notes: notes.slice(0, 30) });
      renderFeed(scrollTopReset);
    }
    el.statusDot.textContent = '● Live';
  } catch (err) {
    el.statusDot.textContent = 'Offline';
    showToast(`⚠️ ${err.message}`);
  }
}

async function loadHeroAvatarMap() {
  try {
    const res = await fetch(envCfg().heroesAvatars);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : data.heroes || data.items || [];
  } catch {
    return [];
  }
}

function hydrateFromLocalSnapshot() {
  const snapBoards = loadJSON(`qb_cache_boards_${state.env}`);
  const snapActors = loadJSON(`qb_cache_actors_${state.env}`);
  const snapNotes = loadJSON(`qb_last_notes_${state.env}`);

  if (Array.isArray(snapBoards) && snapBoards.length) {
    state.boards = sortBoards(snapBoards);
  }
  if (Array.isArray(snapActors) && snapActors.length) {
    state.actors = snapActors;
    renderActorButton();
  }
  if (snapNotes?.slug && Array.isArray(snapNotes.notes)) {
    const sortedSnap = sortNotesNewestFirst(snapNotes.notes);
    notesCache.set(snapNotes.slug, { notes: sortedSnap, fetchedAt: 0 });
    if (!state.activeSlug || state.activeSlug === snapNotes.slug) {
      state.activeSlug = snapNotes.slug;
      state.notes = sortedSnap;
    }
  }
  if (state.boards.length) {
    renderHeader();
    if (state.notes.length) renderFeed(true);
  }
}

async function loadAll() {
  if (!state.boards.length) el.statusDot.textContent = '…';
  try {
    const [boards, folders, actors, heroAvatars] = await Promise.all([
      apiFetch('/boards?includeArchived=false'),
      apiFetch('/board-folders').catch(() => []),
      apiFetch('/actors').catch(() => []),
      loadHeroAvatarMap(),
    ]);
    const heroById = new Map(heroAvatars.map((h) => [h.id, h]));
    const heroByIcon = new Map(
      heroAvatars.filter((h) => h.avatarIcon).map((h) => [String(h.avatarIcon).toLowerCase(), h]),
    );

    state.boards = sortBoards(boards);
    state.folders = Array.isArray(folders) ? folders : [];
    if (
      state.folderFilter !== 'all' &&
      state.folderFilter !== '__none__' &&
      !state.folders.some((f) => f.id === state.folderFilter)
    ) {
      state.folderFilter = 'all';
    }
    renderHomeFolders();
    const enrichedActors = actors.map((actor) => {
      const enriched =
        heroById.get(actor.id) ||
        (actor.avatarIcon ? heroByIcon.get(String(actor.avatarIcon).toLowerCase()) : null);
      return {
        ...actor,
        avatarImageUrl: enriched?.avatarImageUrl || actor.avatarImageUrl || null,
        avatarIcon: actor.avatarIcon || enriched?.avatarIcon || null,
      };
    });
    const seenActorIds = new Set(enrichedActors.map((a) => a.id));
    for (const hero of heroAvatars) {
      if (!hero?.id || !hero?.name || seenActorIds.has(hero.id)) continue;
      seenActorIds.add(hero.id);
      enrichedActors.push({
        id: hero.id,
        name: hero.name,
        title: hero.title || '',
        avatarIcon: hero.avatarIcon || null,
        avatarImageUrl: hero.avatarImageUrl || null,
        accentColor: hero.accentColor || '#7c3aed',
      });
    }
    state.actors = enrichedActors;

    saveJSON(`qb_cache_boards_${state.env}`, state.boards);
    saveJSON(`qb_cache_actors_${state.env}`, state.actors);

    if (!state.actors.some((a) => a.id === state.selectedActorId) && state.actors.length) {
      const def =
        state.actors.find((a) => a.id === 'actor-ginny') ||
        state.actors.find((a) => a.id === 'actor-alisa') ||
        state.actors[0];
      state.selectedActorId = def.id;
    }
    renderActorButton();

    const target = state.boards.find((b) => b.slug === state.activeSlug) || state.boards[0];
    if (target) {
      await selectBoard(target.slug);
    } else {
      renderHeader();
    }
    if (state.view === 'home') renderHomeBoards();
  } catch (err) {
    el.statusDot.textContent = 'Offline';
    showToast(`⚠️ ${err.message}`);
  }
}

async function toggleFavoriteBoard(board) {
  try {
    const updated = await apiFetch(`/boards/${encodeURIComponent(board.slug)}/favorite`, {
      method: 'PATCH',
      body: JSON.stringify({ favorite: !board.isFavorite }),
    });
    state.boards = sortBoards(state.boards.map((b) => (b.slug === updated.slug ? updated : b)));
    saveJSON(`qb_cache_boards_${state.env}`, state.boards);
    renderHomeBoards();
    tapHaptic('LIGHT');
    showToast(updated.isFavorite ? `★ «${updated.title}» в избранном` : 'Убрано из избранного');
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

async function uploadImageFile(file) {
  showToast('📷 Загружаем скриншот…');
  try {
    const form = new FormData();
    form.append('file', file);
    form.append('folderPath', 'boards');
    const uploaded = await apiFetch('/media/upload', { method: 'POST', body: form });
    state.pendingMedia.push(uploaded);
    renderMediaPreviews();
    updateSendState();
    showToast('📷 Скриншот прикреплён');
  } catch (err) {
    showToast(`⚠️ Ошибка загрузки: ${err.message}`);
  }
}

async function sendMessage() {
  const board = activeBoard();
  const text = el.messageInput.value.trim();
  if (!board || state.sending || (!text && !state.pendingMedia.length)) return;

  const actor = activeActor();
  const tags = Array.from(state.selectedTags);
  const inlineMatches = text.match(/#([a-zA-Zа-яА-ЯёЁ0-9_-]+)/g) || [];
  for (const m of inlineMatches) {
    const clean = m.slice(1).toLowerCase();
    if (clean && !tags.includes(clean)) tags.push(clean);
  }

  state.sending = true;
  updateSendState();
  try {
    const payload = {
      content: text || '📷 Скриншот',
      style: state.todoMode ? 'TODO' : state.pendingMedia.length ? 'PHOTO' : 'MESSAGE',
      tags,
      actorId: actor?.id || 'actor-ginny',
      actorName: actor?.name || 'Джинни',
      actorAvatar: actor?.avatarIcon || 'ginny',
      actorAccent: actor?.accentColor || '#7c3aed',
      actorTitle: actor?.title || undefined,
      workstationUser: state.workstation,
      media: state.pendingMedia.length ? state.pendingMedia : undefined,
      todoItems: state.todoMode && text ? [{ title: text, priority: 'MEDIUM', completed: false }] : undefined,
      x: Math.round(220 + Math.random() * 640),
      y: Math.round(200 + Math.random() * 420),
    };
    const created = await apiFetch(`/boards/${encodeURIComponent(board.slug)}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    state.notes = sortNotesNewestFirst([created, ...state.notes.filter((n) => n.id !== created.id)]);
    notesCache.set(board.slug, { notes: state.notes, fetchedAt: Date.now() });
    saveJSON(`qb_last_notes_${state.env}`, { slug: board.slug, notes: state.notes.slice(0, 30) });
    board.notesCount += 1;
    el.messageInput.value = '';
    state.pendingMedia = [];
    renderMediaPreviews();
    renderHeader();
    renderFeed(true, true);
    tapHaptic('MEDIUM');
    showToast(`✨ Отправлено в «${board.title}»`);
    notifyDesktop(`Lemon Quick Badge · ${board.title}`, `${created.actorName}: ${created.content}`);
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  } finally {
    state.sending = false;
    updateSendState();
    if (!isTouchLikeDevice()) el.messageInput.focus();
  }
}

async function saveNoteEdit(note, draftOrContent) {
  const isDraft = typeof draftOrContent === 'object' && draftOrContent !== null;
  const clean = (isDraft ? draftOrContent.content : draftOrContent || '').trim();
  const media = isDraft ? draftOrContent.media || [] : undefined;
  if (!clean && (!media || !media.length)) {
    showToast('⚠️ Добавьте текст или изображение');
    return;
  }
  const payload = { content: clean };
  if (isDraft) {
    if (draftOrContent.actorId) payload.actorId = draftOrContent.actorId;
    payload.tags = (draftOrContent.tagsText || '')
      .split(/[\s,]+/)
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean);
    payload.media = media;
  }
  try {
    const updated = await apiFetch(`/notes/${encodeURIComponent(note.id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    state.notes = state.notes.map((n) => (n.id === updated.id ? updated : n));
    if (state.activeSlug) {
      notesCache.set(state.activeSlug, { notes: state.notes, fetchedAt: Date.now() });
    }
    state.editingNoteId = null;
    state.editDraft = null;
    renderFeed(false, true);
    showToast('✏️ Сообщение обновлено');
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

async function deleteNote(note) {
  try {
    await apiFetch(`/notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' });
    state.notes = state.notes.filter((n) => n.id !== note.id);
    const b = activeBoard();
    if (b && b.notesCount > 0) b.notesCount -= 1;
    if (state.activeSlug) {
      notesCache.set(state.activeSlug, { notes: state.notes, fetchedAt: Date.now() });
    }
    renderHeader();
    renderFeed(false, true);
    tapHaptic('MEDIUM');
    showToast('🗑️ Сообщение удалено');
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

async function copyActiveBoardLink() {
  const board = activeBoard();
  if (!board) return;
  const base = (envCfg().boardsWeb || 'http://192.168.1.100:4260').replace(/\/+$/, '');
  const url = `${base}/boards/${encodeURIComponent(board.slug)}`;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
    } else {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    tapHaptic('LIGHT');
    showToast('🔗 Ссылка на доску скопирована');
  } catch {
    showToast(`🔗 ${url}`);
  }
}

function openCreateBoardModal() {
  if (!el.createBoardModal) return;
  el.newBoardTitleInput.value = '';
  el.newBoardModeSelect.value = 'DIARY';
  el.newBoardPrivateInput.checked = false;
  el.newBoardAgentsInput.checked = true;
  el.createBoardModal.classList.remove('hidden');
  setTimeout(() => el.newBoardTitleInput.focus(), 30);
}

function closeCreateBoardModal() {
  el.createBoardModal?.classList.add('hidden');
}

async function submitCreateBoard() {
  const title = (el.newBoardTitleInput?.value || '').trim();
  if (!title) {
    showToast('⚠️ Введите название доски');
    el.newBoardTitleInput?.focus();
    return;
  }
  const boardMode = el.newBoardModeSelect?.value || 'DIARY';
  const privacy = el.newBoardPrivateInput?.checked ? 'PRIVATE' : 'PUBLIC';
  const agentsAllowed = Boolean(el.newBoardAgentsInput?.checked);
  try {
    const created = await apiFetch('/boards', {
      method: 'POST',
      body: JSON.stringify({ title, boardMode, privacy, agentsAllowed }),
    });
    closeCreateBoardModal();
    state.boards = sortBoards([created, ...state.boards.filter((b) => b.slug !== created.slug)]);
    renderHomeBoards();
    await selectBoard(created.slug);
    setView('chat');
    showToast(`✨ Доска «${created.title}» создана`);
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

async function togglePin(note) {
  try {
    const updated = await apiFetch(`/notes/${encodeURIComponent(note.id)}/pin`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: !note.isPinned }),
    });
    state.notes = state.notes.map((n) => (n.id === updated.id ? updated : n));
    if (state.activeSlug) {
      notesCache.set(state.activeSlug, { notes: state.notes, fetchedAt: Date.now() });
    }
    renderFeed(false, true);
    tapHaptic('LIGHT');
    showToast(updated.isPinned ? '📌 Закреплено' : 'Откреплено');
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

async function invokeTauri(cmd, args) {
  if (!window.__TAURI__?.core?.invoke) return false;
  try {
    await window.__TAURI__.core.invoke(cmd, args);
    return true;
  } catch {
    return false;
  }
}

async function notifyDesktop(title, body) {
  if (isStandalone) return;
  try {
    await fetch('/local/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body }),
    });
  } catch {
    // ignore outside local Linux bridge
  }
}

async function pasteFromLinuxClipboard() {
  try {
    if (navigator.clipboard?.read) {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          await uploadImageFile(new File([blob], `clipboard-${Date.now()}.png`, { type: imgType }));
          return;
        }
      }
    }
  } catch {
    // fall through to native wl-paste / xclip
  }

  try {
    const res = await fetch('/local/clipboard-image', { method: 'POST' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'В буфере нет изображения');
    }
    const blob = await res.blob();
    await uploadImageFile(new File([blob], `screenshot-${Date.now()}.png`, { type: 'image/png' }));
  } catch (err) {
    showToast(`📋 ${err.message}`);
  }
}

// ───────── Wire Events ─────────
function renderEnvPicker() {
  el.envLabel.textContent = ENV_LABELS[state.env] || ENV_LABELS.proxy;
  el.envMenu.querySelectorAll('.env-opt').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.env === state.env);
  });
}

renderEnvPicker();
el.envPickerBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const closed = el.envMenu.classList.toggle('hidden');
  el.envPickerBtn.setAttribute('aria-expanded', String(!closed));
});
el.envMenu.querySelectorAll('.env-opt').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextEnv = btn.dataset.env;
    el.envMenu.classList.add('hidden');
    el.envPickerBtn.setAttribute('aria-expanded', 'false');
    if (nextEnv && nextEnv !== state.env) {
      state.env = nextEnv;
      saveLS('qb_env', state.env);
      renderEnvPicker();
      notesCache.clear();
      loadAll();
    }
  });
});

el.homeBtn.addEventListener('click', () => setView(state.view === 'home' ? 'chat' : 'home'));
el.chatTitleBtn.addEventListener('click', () => setView('home'));
el.backToChatBtn.addEventListener('click', () => setView('chat'));
el.homeSearchInput.addEventListener('input', renderHomeBoards);

el.homeFilterPills.querySelectorAll('[data-board-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.boardFilter = btn.dataset.boardFilter;
    el.homeFilterPills.querySelectorAll('[data-board-filter]').forEach((b) => {
      b.classList.toggle('is-active', b === btn);
    });
    renderHomeBoards();
  });
});

el.actorPickerBtn.addEventListener('click', () => {
  const closed = el.actorPopover.classList.toggle('hidden');
  if (!closed) {
    renderActorList();
    el.actorSearchInput.focus();
  }
});
el.actorSearchInput.addEventListener('input', renderActorList);

document.addEventListener('click', (e) => {
  if (!el.actorPopover.contains(e.target) && !el.actorPickerBtn.contains(e.target)) {
    el.actorPopover.classList.add('hidden');
  }
  if (!el.envMenu.contains(e.target) && !el.envPickerBtn.contains(e.target)) {
    el.envMenu.classList.add('hidden');
    el.envPickerBtn.setAttribute('aria-expanded', 'false');
  }
});

el.wsBtn.addEventListener('click', () => {
  const idx = WORKSTATIONS.indexOf(state.workstation);
  state.workstation = WORKSTATIONS[(idx + 1) % WORKSTATIONS.length];
  saveLS('qb_ws', state.workstation);
  renderHeader();
});

el.themeBtn.addEventListener('click', () => {
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  saveLS('qb_theme', state.theme);
  applyTheme();
});

async function setWindowAlwaysOnTop(enabled) {
  if (nativeLinuxShell?.setAlwaysOnTop) {
    nativeLinuxShell.setAlwaysOnTop(enabled);
    return true;
  }
  return invokeTauri('set_always_on_top', { enabled });
}

el.pinTopBtn.classList.toggle('is-active', state.alwaysOnTop);
el.pinTopBtn.addEventListener('click', async () => {
  const next = !state.alwaysOnTop;
  const ok = await setWindowAlwaysOnTop(next);
  if (ok) {
    state.alwaysOnTop = next;
    el.pinTopBtn.classList.toggle('is-active', next);
    showToast(next ? '📍 Закреплено поверх всех окон' : 'Обычный режим окна');
  } else {
    showToast('💡 Запустите через Lemon Quick Badge (GTK) или ПКМ по заголовку → «Всегда сверху»');
  }
});

el.refreshBtn.addEventListener('click', () => {
  if (state.view === 'home') {
    loadAll();
    return;
  }
  const b = activeBoard();
  if (b) {
    notesCache.delete(b.slug);
    loadNotes(b.slug, false);
  }
});

document.querySelectorAll('.f-pill[data-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.filter = btn.dataset.filter;
    document.querySelectorAll('.f-pill[data-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderFeed(true);
  });
});

el.activeTagClear.addEventListener('click', () => {
  state.tagFilter = null;
  renderFeed(false);
});

el.quickTagsRow.querySelectorAll('.q-tag').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tag = btn.dataset.tag;
    if (state.selectedTags.has(tag)) {
      state.selectedTags.delete(tag);
      btn.classList.remove('is-selected');
    } else {
      state.selectedTags.add(tag);
      btn.classList.add('is-selected');
    }
    tapHaptic('LIGHT');
    if (!isTouchLikeDevice()) el.messageInput.focus();
  });
});

el.todoModeBtn.addEventListener('click', () => {
  state.todoMode = !state.todoMode;
  el.todoModeBtn.classList.toggle('is-active', state.todoMode);
  showToast(state.todoMode ? '☑️ Режим Todo-задачи' : '💬 Обычное сообщение');
});

el.insertLinkBtn.addEventListener('click', () => openLinkModalFor(el.messageInput));
el.pasteClipBtn.addEventListener('click', () => pasteFromLinuxClipboard());
el.fileInput.addEventListener('change', async () => {
  const files = Array.from(el.fileInput.files || []);
  el.fileInput.value = '';
  for (const file of files) {
    await uploadImageFile(file);
  }
});

el.messageInput.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items || [];
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        uploadImageFile(file);
        return;
      }
    }
  }
});

el.messageInput.addEventListener('input', updateSendState);
el.messageInput.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openLinkModalFor(el.messageInput);
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});
el.sendBtn.addEventListener('click', sendMessage);

let linkModalDownOnBackdrop = false;
el.linkModal.addEventListener('mousedown', (e) => {
  linkModalDownOnBackdrop = e.target === el.linkModal;
});
el.linkModal.addEventListener('click', (e) => {
  if (linkModalDownOnBackdrop && e.target === el.linkModal) closeLinkModal();
  linkModalDownOnBackdrop = false;
});
el.linkModalClose.addEventListener('click', closeLinkModal);
el.linkCancelBtn.addEventListener('click', closeLinkModal);
el.linkApplyBtn.addEventListener('click', applyLinkModal);
el.linkTextInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el.linkUrlInput.focus();
  }
});
el.linkUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyLinkModal();
  }
});

let lightboxDownOnBackdrop = false;
el.lightbox.addEventListener('mousedown', (e) => {
  lightboxDownOnBackdrop = e.target === el.lightbox;
});
el.lightbox.addEventListener('click', (e) => {
  if (lightboxDownOnBackdrop && e.target === el.lightbox) closeLightbox();
  lightboxDownOnBackdrop = false;
});
el.lightboxClose.addEventListener('click', closeLightbox);
el.copyBoardLinkBtn?.addEventListener('click', copyActiveBoardLink);
el.newBoardBtn?.addEventListener('click', openCreateBoardModal);
el.createBoardClose?.addEventListener('click', closeCreateBoardModal);
el.createBoardCancelBtn?.addEventListener('click', closeCreateBoardModal);
el.createBoardSubmitBtn?.addEventListener('click', submitCreateBoard);
el.newBoardTitleInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void submitCreateBoard();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.altKey && e.key === 'ArrowLeft' && state.view === 'chat') {
    e.preventDefault();
    setView('home');
  } else if (e.key === 'Escape') {
    if (!el.linkModal.classList.contains('hidden')) {
      closeLinkModal();
    } else if (!el.lightbox.classList.contains('hidden')) {
      closeLightbox();
    } else if (!el.envMenu.classList.contains('hidden')) {
      el.envMenu.classList.add('hidden');
      el.envPickerBtn.setAttribute('aria-expanded', 'false');
    } else if (!el.actorPopover.classList.contains('hidden')) {
      el.actorPopover.classList.add('hidden');
    } else if (state.editingNoteId) {
      state.editingNoteId = null;
      renderFeed(false, true);
    } else if (state.view === 'chat' && !el.messageInput.value.trim()) {
      setView('home');
    }
  }
});

// Silent diff-checked background sync every 15s (0 DOM mutations when unchanged)
setInterval(() => {
  const b = activeBoard();
  if (b && !state.sending && state.view === 'chat' && !document.hidden) {
    loadNotes(b.slug, false);
  }
}, 15_000);

// Mobile & Capacitor Native Shell setup
if (isMobileBundle) {
  document.documentElement.setAttribute('data-mobile', 'true');
  el.pinTopBtn?.classList.add('hidden');
  el.pasteClipBtn?.classList.add('hidden');
  if (el.messageInput) {
    el.messageInput.placeholder = 'Замечание, баг или заметка…';
  }
  const proxyOpt = el.envMenu?.querySelector('[data-env="proxy"]');
  proxyOpt?.classList.add('hidden');
}

if (isCapacitor && cap?.Plugins?.App?.addListener) {
  cap.Plugins.App.addListener('backButton', () => {
    if (!el.lightbox.classList.contains('hidden')) {
      closeLightbox();
    } else if (!el.linkModal.classList.contains('hidden')) {
      closeLinkModal();
    } else if (!el.envMenu.classList.contains('hidden')) {
      el.envMenu.classList.add('hidden');
      el.envPickerBtn.setAttribute('aria-expanded', 'false');
    } else if (!el.actorPopover.classList.contains('hidden')) {
      el.actorPopover.classList.add('hidden');
    } else if (state.editingNoteId) {
      state.editingNoteId = null;
      renderFeed(false, true);
    } else if (state.view === 'chat') {
      setView('home');
    } else {
      cap.Plugins.App.minimizeApp?.();
    }
  });
}

/* ─────────────────────────── Quick Badge Quests Screen ────────────────────────── */

function todayLocalDateKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shiftDateKey(dateKey, delta) {
  const p = (dateKey || todayLocalDateKey()).split('-').map(Number);
  const dt = new Date(p[0], p[1] - 1, p[2] + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function formatQuestDate(dateKey) {
  const today = todayLocalDateKey();
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const p = dateKey.split('-').map(Number);
  const dt = new Date(p[0], p[1] - 1, p[2]);
  if (dateKey === today) return `Сегодня, ${dt.getDate()} ${months[dt.getMonth()]}`;
  return `${dt.getDate()} ${months[dt.getMonth()]}`;
}

function setSubView(nextSub, triggerLoad = true) {
  const board = activeBoard();
  const showBar = Boolean(board && (isQuestsCapableBoard(board) || nextSub === 'quests'));
  state.subView = nextSub;
  el.boardSubModeBar?.classList.toggle('hidden', !showBar);
  el.tabQuestsBtn?.classList.toggle('is-active', nextSub === 'quests');
  el.tabChatBtn?.classList.toggle('is-active', nextSub === 'chat');
  el.tabQuestsBtn?.setAttribute('aria-selected', String(nextSub === 'quests'));
  el.tabChatBtn?.setAttribute('aria-selected', String(nextSub === 'chat'));

  const isQ = nextSub === 'quests';
  el.questsStage?.classList.toggle('hidden', !isQ);
  el.chatFilterStrip?.classList.toggle('hidden', isQ);
  el.feedContainer?.classList.toggle('hidden', isQ);
  el.chatComposerWrap?.classList.toggle('hidden', isQ);

  if (isQ && triggerLoad && board) {
    void loadQuestDay(board.slug, state.questDateKey || todayLocalDateKey());
  }
}

async function loadQuestDay(slug, dateKey) {
  const targetDate = dateKey || todayLocalDateKey();
  state.questDateKey = targetDate;
  if (el.qTodayBtn) el.qTodayBtn.textContent = formatQuestDate(targetDate);

  const cacheKey = `qb_quests_${state.env}_${slug}_${targetDate}`;
  const cached = loadJSON(cacheKey);
  if (cached) {
    state.questBundle = cached;
    renderQuestsStage();
  } else {
    state.questLoading = true;
    renderQuestsStage();
  }

  try {
    const data = await apiFetch(
      `/boards/${encodeURIComponent(slug)}/quests/day?date=${encodeURIComponent(targetDate)}`,
    );
    if (state.activeSlug === slug && state.questDateKey === targetDate) {
      state.questBundle = data;
      state.questLoading = false;
      saveJSON(cacheKey, data);
      renderQuestsStage();
    }
  } catch (err) {
    state.questLoading = false;
    renderQuestsStage();
    showToast(`⚠️ ${err.message}`);
  }
}

function renderQuestsStage() {
  if (!el.questsBody) return;
  const day = state.questBundle;
  if (el.qTodayBtn) {
    el.qTodayBtn.textContent = formatQuestDate(state.questDateKey || todayLocalDateKey());
  }

  if (state.questLoading && !day) {
    el.questsBody.innerHTML = '<div class="lemon-chat-state">⏳ Загружаем квесты…</div>';
    return;
  }

  const pct = day?.summary?.overallPercent ?? 0;
  if (el.qProgressFill) el.qProgressFill.style.width = `${pct}%`;
  if (el.qProgressLabel) {
    const nr = day?.summary?.checklistNeedsReview || 0;
    el.qProgressLabel.textContent = nr > 0 ? `${pct}% · 🤖 ${nr}` : `${pct}%`;
  }

  const totalQ = (day?.routines?.length || 0) + (day?.checklists?.length || 0) + (day?.habits?.length || 0);
  el.questsBody.innerHTML = '';

  if (!day || totalQ === 0) {
    const box = document.createElement('div');
    box.className = 'q-empty-card';
    box.innerHTML = '<div class="q-empty-ico">🎯</div><div class="q-empty-title">Квестов пока нет</div><p class="q-empty-sub">Загрузите готовый стартовый набор или создайте первый квест.</p>';
    const row = document.createElement('div');
    row.className = 'q-empty-actions';
    const seedBtn = document.createElement('button');
    seedBtn.type = 'button';
    seedBtn.className = 'mini-pill mini-pill--accent';
    seedBtn.textContent = '✨ Стартовый набор';
    seedBtn.addEventListener('click', async () => {
      if (!state.activeSlug) return;
      seedBtn.disabled = true;
      try {
        const res = await apiFetch(
          `/boards/${encodeURIComponent(state.activeSlug)}/quests/preset/starter?date=${encodeURIComponent(state.questDateKey || todayLocalDateKey())}`,
          { method: 'POST', body: '{}' },
        );
        const bundle = res && res.bundle ? res.bundle : res;
        if (bundle && Array.isArray(bundle.routines)) {
          state.questBundle = bundle;
        }
        renderQuestsStage();
        showToast('✨ Стартовый набор создан');
      } catch (err) {
        showToast(`⚠️ ${err.message}`);
      }
    });
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'mini-pill';
    addBtn.textContent = '＋ Вручную';
    addBtn.addEventListener('click', openCreateQuestModal);
    row.append(seedBtn, addBtn);
    box.appendChild(row);
    el.questsBody.appendChild(box);
    return;
  }

  const filter = state.questKindFilter || 'ALL';
  const frag = document.createDocumentFragment();

  // 1. Checklists
  if ((filter === 'ALL' || filter === 'CHECKLIST') && day.checklists?.length) {
    const sec = document.createElement('div');
    sec.className = 'q-section';
    const h = document.createElement('div');
    h.className = 'q-sec-title';
    h.textContent = '✅ Живые чеклисты';
    sec.appendChild(h);

    for (const run of day.checklists) {
      const card = document.createElement('div');
      card.className = 'q-card';
      const collapsed = state.collapsedChecklists.has(run.id);

      const head = document.createElement('div');
      head.className = 'q-card-head';
      const titleBox = document.createElement('div');
      titleBox.className = 'q-card-title-box';
      titleBox.innerHTML = `<span class="q-ico">${escapeHtml(run.template.icon || '✅')}</span><div class="q-titles"><div class="q-title">${escapeHtml(run.template.title)}</div><div class="q-meta">${run.progress.completed}/${run.progress.total} (${run.progress.percent}%)${run.progress.needsReview ? ` · 🤖 ${run.progress.needsReview} провер.` : ''}</div></div>`;
      titleBox.addEventListener('click', () => {
        if (state.collapsedChecklists.has(run.id)) state.collapsedChecklists.delete(run.id);
        else state.collapsedChecklists.add(run.id);
        renderQuestsStage();
      });

      const pubBtn = document.createElement('button');
      pubBtn.type = 'button';
      pubBtn.className = `mini-pill${run.projectedNoteId ? ' mini-pill--accent' : ''}`;
      pubBtn.textContent = run.projectedNoteId ? '📌 Обн.' : '📌 В ленту';
      pubBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await apiFetch(`/boards/${encodeURIComponent(state.activeSlug)}/quests/runs/${encodeURIComponent(run.id)}/publish-note`, { method: 'POST', body: '{}' });
          showToast('📌 Сводка опубликована в ленту');
          void loadQuestDay(state.activeSlug, state.questDateKey);
          void loadNotes(state.activeSlug, false);
        } catch (err) {
          showToast(`⚠️ ${err.message}`);
        }
      });

      head.append(titleBox, pubBtn);
      card.appendChild(head);

      if (!collapsed && run.steps?.length) {
        const list = document.createElement('div');
        list.className = 'q-steps';
        for (const step of run.steps) {
          const row = document.createElement('div');
          row.className = `q-step${step.status === 'DONE' ? ' is-done' : ''}${step.status === 'NEEDS_REVIEW' ? ' is-review' : ''}`;

          const chk = document.createElement('button');
          chk.type = 'button';
          chk.className = 'q-check';
          chk.textContent = step.status === 'DONE' ? '✓' : step.status === 'NEEDS_REVIEW' ? '!' : '';
          chk.addEventListener('click', () => {
            const nextStatus = step.status === 'DONE' ? 'OPEN' : 'DONE';
            void mutateQuestStep(run.id, step.stepId, { status: nextStatus });
          });

          const lbl = document.createElement('div');
          lbl.className = 'q-step-main';
          lbl.textContent = step.title;
          if (step.artifactNote) {
            const note = document.createElement('div');
            note.className = 'q-step-note';
            note.textContent = `📝 ${step.artifactNote}`;
            lbl.appendChild(note);
          }

          const acts = document.createElement('div');
          acts.className = 'q-step-acts';
          if (step.status === 'NEEDS_REVIEW') {
            const okBtn = document.createElement('button');
            okBtn.type = 'button';
            okBtn.className = 'q-confirm-btn';
            okBtn.textContent = '✓';
            okBtn.title = 'Подтвердить шаг агента';
            okBtn.addEventListener('click', () => void mutateQuestStep(run.id, step.stepId, { status: 'DONE' }));
            acts.appendChild(okBtn);
          }
          const modeBtn = document.createElement('button');
          modeBtn.type = 'button';
          modeBtn.className = 'q-mini-btn';
          modeBtn.textContent = step.executionMode === 'DELEGATED' ? '🤖' : step.executionMode === 'ASSISTED' ? '🤝' : '👤';
          modeBtn.title = 'Сменить режим (Вручную / Ассистент / Агенту)';
          modeBtn.addEventListener('click', () => {
            const order = ['MANUAL', 'ASSISTED', 'DELEGATED'];
            const nextMode = order[(order.indexOf(step.executionMode) + 1) % order.length];
            void mutateQuestStep(run.id, step.stepId, { executionMode: nextMode });
          });
          acts.appendChild(modeBtn);

          const url = step.externalUrl || step.entityRef?.url;
          if (url && isSafeHttpUrl(url)) {
            const link = document.createElement('a');
            link.className = 'q-mini-btn';
            link.href = url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = '↗';
            acts.appendChild(link);
          }

          row.append(chk, lbl, acts);
          list.appendChild(row);
        }
        card.appendChild(list);
      }
      sec.appendChild(card);
    }
    frag.appendChild(sec);
  }

  // 2. Routines
  if ((filter === 'ALL' || filter === 'ROUTINE') && day.routines?.length) {
    const sec = document.createElement('div');
    sec.className = 'q-section';
    const h = document.createElement('div');
    h.className = 'q-sec-title';
    h.textContent = `⏰ Рутина дня (${day.summary.routineCompleted}/${day.summary.routineTotal})`;
    sec.appendChild(h);

    const card = document.createElement('div');
    card.className = 'q-card';
    for (const run of day.routines) {
      const row = document.createElement('div');
      row.className = `q-step${run.status === 'DONE' ? ' is-done' : ''}${run.status === 'SKIPPED' ? ' is-skipped' : ''}`;
      const chk = document.createElement('button');
      chk.type = 'button';
      chk.className = 'q-check q-check--round';
      chk.textContent = run.status === 'DONE' ? '✓' : run.status === 'SKIPPED' ? '–' : '';
      chk.addEventListener('click', () => void mutateQuestRun(run.templateId, run.status === 'DONE' ? 'OPEN' : 'DONE'));

      const lbl = document.createElement('div');
      lbl.className = 'q-step-main';
      lbl.textContent = `${run.template.icon || '⏰'} ${run.template.title}`;
      lbl.addEventListener('click', () => void mutateQuestRun(run.templateId, run.status === 'DONE' ? 'OPEN' : 'DONE'));

      const acts = document.createElement('div');
      acts.className = 'q-step-acts';
      if (run.template.scheduledTime) {
        const tm = document.createElement('span');
        tm.className = 'q-time';
        tm.textContent = run.template.scheduledTime;
        acts.appendChild(tm);
      }
      const skip = document.createElement('button');
      skip.type = 'button';
      skip.className = 'q-mini-btn';
      skip.textContent = '⏭';
      skip.title = 'Пропустить сегодня';
      skip.addEventListener('click', () => void mutateQuestRun(run.templateId, run.status === 'SKIPPED' ? 'OPEN' : 'SKIPPED'));
      acts.appendChild(skip);

      row.append(chk, lbl, acts);
      card.appendChild(row);
    }
    sec.appendChild(card);
    frag.appendChild(sec);
  }

  // 3. Habits
  if ((filter === 'ALL' || filter === 'HABIT_TREND') && day.habits?.length) {
    const sec = document.createElement('div');
    sec.className = 'q-section';
    const h = document.createElement('div');
    h.className = 'q-sec-title';
    h.textContent = `📈 Привычки (${day.summary.habitCompletedToday}/${day.summary.habitTotal})`;
    sec.appendChild(h);

    for (const run of day.habits) {
      const card = document.createElement('div');
      card.className = 'q-card q-habit-card';
      const st = run.habitStats;
      const head = document.createElement('div');
      head.className = 'q-card-head';
      head.innerHTML = `<div class="q-card-title-box"><span class="q-ico">${escapeHtml(run.template.icon || '📈')}</span><div class="q-titles"><div class="q-title">${escapeHtml(run.template.title)}</div><div class="q-meta">${st ? `Неделя ${st.weekCompletedCount}/${st.weeklyTargetDays} · 🔥 ${st.currentWeeklyStreak} нед.` : ''}</div></div></div>`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mini-pill${run.status === 'DONE' ? ' q-done-pill' : ' mini-pill--accent'}`;
      btn.textContent = run.status === 'DONE' ? '✓ Сделано' : '＋ Отметить';
      btn.addEventListener('click', () => void mutateQuestRun(run.templateId, run.status === 'DONE' ? 'OPEN' : 'DONE'));
      head.appendChild(btn);
      card.appendChild(head);

      if (st?.weekDays?.length) {
        const dots = document.createElement('div');
        dots.className = 'q-week-dots';
        for (const wd of st.weekDays) {
          const cell = document.createElement('div');
          cell.className = `q-day-dot${wd.completed ? ' is-done' : ''}${wd.isToday ? ' is-today' : ''}`;
          cell.innerHTML = `<span>${escapeHtml(wd.label)}</span><span>${wd.completed ? '●' : '○'}</span>`;
          dots.appendChild(cell);
        }
        card.appendChild(dots);
      }
      sec.appendChild(card);
    }
    frag.appendChild(sec);
  }

  el.questsBody.appendChild(frag);
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

async function mutateQuestRun(templateId, status) {
  if (!state.activeSlug) return;
  tapHaptic('LIGHT');
  try {
    await apiFetch(`/boards/${encodeURIComponent(state.activeSlug)}/quests/runs/${encodeURIComponent(templateId)}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify({ dateKey: state.questDateKey || todayLocalDateKey(), status }),
    });
    await loadQuestDay(state.activeSlug, state.questDateKey);
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

async function mutateQuestStep(runId, stepId, patch) {
  if (!state.activeSlug) return;
  tapHaptic('LIGHT');
  try {
    await apiFetch(
      `/boards/${encodeURIComponent(state.activeSlug)}/quests/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    );
    await loadQuestDay(state.activeSlug, state.questDateKey);
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

function syncCreateQuestKindFields() {
  const k = el.newQuestKindSelect?.value || 'ROUTINE';
  el.qRoutineFields?.classList.toggle('hidden', k !== 'ROUTINE');
  el.qChecklistField?.classList.toggle('hidden', k !== 'CHECKLIST');
  el.qHabitField?.classList.toggle('hidden', k !== 'HABIT_TREND');
}

function openCreateQuestModal() {
  if (!el.createQuestModal) return;
  el.newQuestTitleInput.value = '';
  el.newQuestStepsInput.value = '';
  el.newQuestKindSelect.value = state.questKindFilter === 'ALL' ? 'ROUTINE' : state.questKindFilter;
  syncCreateQuestKindFields();
  el.createQuestModal.classList.remove('hidden');
  setTimeout(() => el.newQuestTitleInput?.focus(), 30);
}

function closeCreateQuestModal() {
  el.createQuestModal?.classList.add('hidden');
}

async function submitCreateQuest() {
  const title = (el.newQuestTitleInput?.value || '').trim();
  if (!title || !state.activeSlug) {
    showToast('⚠️ Введите название квеста');
    return;
  }
  const kind = el.newQuestKindSelect?.value || 'ROUTINE';
  const payload = { kind, title };
  if (kind === 'ROUTINE') {
    payload.daySlot = el.newQuestSlotSelect?.value || 'MORNING';
    payload.scheduledTime = el.newQuestTimeInput?.value || null;
    payload.icon = '⏰';
  } else if (kind === 'CHECKLIST') {
    const lines = (el.newQuestStepsInput?.value || '').split('\n').map((s) => s.trim()).filter(Boolean);
    payload.stepsConfig = (lines.length ? lines : ['Шаг 1']).map((t, i) => ({ id: `step-${i + 1}`, title: t, sortOrder: i }));
    payload.icon = '✅';
  } else {
    payload.weeklyTargetDays = Math.max(1, Math.min(7, Number(el.newQuestTargetInput?.value || 5)));
    payload.icon = '📈';
  }
  try {
    await apiFetch(`/boards/${encodeURIComponent(state.activeSlug)}/quests/templates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    closeCreateQuestModal();
    showToast(`🎯 Квест «${title}» создан`);
    await loadQuestDay(state.activeSlug, state.questDateKey);
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
}

el.tabQuestsBtn?.addEventListener('click', () => setSubView('quests'));
el.tabChatBtn?.addEventListener('click', () => setSubView('chat'));
el.qPrevDayBtn?.addEventListener('click', () => state.activeSlug && void loadQuestDay(state.activeSlug, shiftDateKey(state.questDateKey, -1)));
el.qTodayBtn?.addEventListener('click', () => state.activeSlug && void loadQuestDay(state.activeSlug, todayLocalDateKey()));
el.qNextDayBtn?.addEventListener('click', () => state.activeSlug && void loadQuestDay(state.activeSlug, shiftDateKey(state.questDateKey, 1)));
el.qSyncTasksBtn?.addEventListener('click', async () => {
  if (!state.activeSlug) return;
  try {
    const data = await apiFetch(
      `/boards/${encodeURIComponent(state.activeSlug)}/quests/tasks/sync?date=${encodeURIComponent(state.questDateKey || todayLocalDateKey())}`,
      { method: 'POST', body: '{}' },
    );
    const bundle = data && data.bundle ? data.bundle : data;
    if (bundle && Array.isArray(bundle.routines)) {
      state.questBundle = bundle;
      renderQuestsStage();
    }
    const updatedLinks = typeof data?.updatedLinks === 'number' ? data.updatedLinks : 0;
    showToast(
      data?.reachable === false
        ? '⚠️ Lemon Tasks недоступен'
        : updatedLinks > 0
          ? `🔗 Синхронизировано связей: ${updatedLinks}`
          : '🔗 Статусы Lemon Tasks актуальны',
    );
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  }
});
el.qAddBtn?.addEventListener('click', openCreateQuestModal);
el.createQuestClose?.addEventListener('click', closeCreateQuestModal);
el.createQuestCancelBtn?.addEventListener('click', closeCreateQuestModal);
el.createQuestSubmitBtn?.addEventListener('click', submitCreateQuest);
el.newQuestKindSelect?.addEventListener('change', syncCreateQuestKindFields);
el.qFilterPills?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-q-filter]');
  if (!btn) return;
  state.questKindFilter = btn.dataset.qFilter || 'ALL';
  el.qFilterPills.querySelectorAll('.f-pill').forEach((p) => p.classList.toggle('is-active', p === btn));
  renderQuestsStage();
});

applyTheme();
renderHeader();
hydrateFromLocalSnapshot();
loadAll();
