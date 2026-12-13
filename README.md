# Lemon Timelines Chat (`timelines-chat`)

Лёгкий десктопный мессенджер досок Lemon Boards / TimeLines + вертикальная **Космическая труба** событий шины NATS (`@lemon/stack-bus`) на **Angular 18 + Tauri v2**.

Реализует задачи **`GEN-9`** (*Десктопный чат под Windows «timelines-chat»*) и прототип **`GEN-8`** (*Космическая труба — окно полёта 8ч: 2ч план/летящий момент + 6ч недавний поток*).

## Возможности
- **Быстрое переключение досок** (`lemon-boards`) с поиском, избранным и счётчиками сообщений.
- **Отправка сообщений от любого персонажа** (переиспользуется `<lemon-chat-feed>` и `<lemon-chat-composer>` из `@lemon/universe-ui` + 1-клик чипсы любимых героев и рабочие станции `ПК-1 / ПК-2 / ПК-3`).
- **Две мультяшные темы:** `Космос` (тёмная космическая палитра `lemon-boards`) и `Пастель` (светлая пастель + ночное окошко Космической трубы).
- **Compact View** (`⤡ Compact`) + кнопка `📍 Поверх окон` (в Tauri автоматически меняет размер окна и включает `always-on-top`).
- **Вертикальная Космическая труба NATS (read-only):** окно полёта **8 часов** (2ч сверху — вероятные заскедуленные события + светящееся кольцо «СЕЙЧАС», 6ч снизу — хаотично летящие мультяшные чипсы событий из `/api/bus/replay` и SSE `/api/bus/stream`).

## Запуск в режиме разработки (Web)

### 1. Полный мессенджер + Космическая труба (Angular 18, порт `:4270`)
```bash
npm install
npm start
# http://localhost:4270
```

### 2. Сверхбыстрый «Быстрый бейдж» для багов и заметок (Zero-framework, порт `:4271`)
```bash
npm run badge                # только локальный сервер (http://127.0.0.1:4271)
npm run badge:linux          # запуск отдельного десктопного окна на Ubuntu/Linux (GTK3+WebKit2)
npm run badge:install-linux  # установка CLI `lemon-quick-badge`, ярлыка в меню приложений и на Рабочий стол
npm run badge:deb            # сборка автономного .deb пакета (dist/lemon-quick-badge_0.1.0_all.deb)
npm run badge:stop           # остановка фонового сервера бейджа
```
На Linux (Ubuntu GNOME Wayland/X11) поддерживаются:
- Нативная single-instance оболочка **GTK3 + WebKit2** (`linux_window.py`) с рабочим «Поверх всех окон» (`_NET_WM_STATE_ABOVE`) и встроенным автозапуском локального моста.
- Вставка скриншота из буфера обмена кнопкой `📋` (через `wl-paste` / `xclip`) или `Ctrl+V`.
- Резолв YouTube-ссылок с компактными превью, ссылки по `Ctrl+K` (как в Telegram), инлайн-редактирование (`✏️`) и встроенный lightbox.
- Нативные уведомления GNOME (`notify-send`) при отправке заметки.
- Бесшовная навигация между списком досок и чатом (выезд справа, возврат по `‹ 🍋`, `Alt+←` или `Esc`).

## Сборка Desktop (Tauri v2 · Linux `.deb`/`.AppImage` и Windows `.exe`/`.msi`)

Требуется Rust toolchain (`rustup`), `@tauri-apps/cli`, а для Linux-сборки — dev-пакеты GTK/WebKit (`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`):

```bash
npm install -D @tauri-apps/cli
npm run tauri:dev          # полное десктопное окно (Angular + Космическая труба)
npm run tauri:build        # сборка полного приложения (.deb/.AppImage / .exe/.msi)
npm run tauri:badge        # десктопный Quick Badge (405×700, поверх окон)
npm run tauri:badge:build  # сборка лёгкого Quick Badge (.deb/.AppImage / .exe/.msi)
```
