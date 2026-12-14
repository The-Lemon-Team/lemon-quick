<div align="center">

# 🍋 Lemon Quick (`timelines-chat`)

**Молниеносный десктопный чат для досок Lemon Boards / TimeLines + живая Космическая труба NATS**

[![Angular 18](https://img.shields.io/badge/Angular-18-dd0031?style=flat-square&logo=angular&logoColor=white)](https://angular.dev)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24c8db?style=flat-square&logo=tauri&logoColor=white)](https://v2.tauri.app)
[![Linux GTK3](https://img.shields.io/badge/Linux-GTK3%20%2B%20.deb-facc15?style=flat-square&logo=ubuntu&logoColor=1e1b4b)](#сверхбыстрый-lemon-quick-badge-zero-framework-порт-4271)
[![Windows](https://img.shields.io/badge/Windows-NSIS%20%2F%20MSI-0078d4?style=flat-square&logo=windows&logoColor=white)](#сборка-desktop-tauri-v2--linux-и-windows)
[![NATS JetStream](https://img.shields.io/badge/NATS-JetStream-7c3aed?style=flat-square&logo=natsdotio&logoColor=white)](#2-полный-мессенджер--космическая-труба-angular-18-порт-4270)

*Два формата в одном репозитории: сверхлёгкий **Quick Badge** поверх всех окон для мгновенных заметок, багов и скриншотов — и полноценный **Desktop-мессенджер** с переключением героев и визуализацией шины NATS.*

</div>

---

## 📸 Превью интерфейса

### ⚡ Lemon Quick Badge — плавающий чат поверх окон

<table>
  <tr>
    <td align="center" width="33%">
      <a href="./docs/previews/quick-chat-light.png">
        <img src="./docs/previews/quick-chat-light.png" alt="Lemon Quick Badge — светлая тема чата" width="260" />
      </a>
      <br />
      <sub><b>☀️ Светлый чат</b> · быстрые теги <code>#bug</code> <code>#ux</code> <code>#ui</code></sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/previews/quick-chat-dark.png">
        <img src="./docs/previews/quick-chat-dark.png" alt="Lemon Quick Badge — тёмная тема чата" width="260" />
      </a>
      <br />
      <sub><b>🌙 Тёмный чат</b> · рабочие станции <code>ПК-1/2/3</code> и герои</sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/previews/quick-boards-home.png">
        <img src="./docs/previews/quick-boards-home.png" alt="Lemon Quick Badge — каталог досок" width="260" />
      </a>
      <br />
      <sub><b>🗂️ Каталог досок</b> · поиск, избранное, режимы и окружения</sub>
    </td>
  </tr>
</table>

### 🚀 Полный мессенджер + вертикальная Космическая труба NATS

<p align="center">
  <a href="./docs/previews/full-messenger-cosmic.png">
    <img src="./docs/previews/full-messenger-cosmic.png" alt="Lemon Timelines Chat — полный мессенджер и Космическая труба NATS" width="920" />
  </a>
  <br />
  <sub><b>3-колоночный кокпит:</b> список досок с фильтрами · лента и выбор персонажа в 1 клик · живая 8-часовая Космическая труба NATS (<code>+2ч</code> план + <code>−6ч</code> полёт событий)</sub>
</p>

---

## ✨ Зачем это нужно

Когда работаешь сразу с несколькими проектами **LemonStack**, переключаться в браузер, искать нужную доску и прикладывать скриншот бага долго и сбивает фокус. **Lemon Quick** решает это двумя режимами:

| Возможность | ⚡ Quick Badge (`quick-badge/`) | 🚀 Полный мессенджер (`src/`) |
| :--- | :---: | :---: |
| **Стек** | Zero-framework JS + локальный Node-мост + GTK3/WebKit2 | Angular 18 Standalone + Tailwind + Tauri v2 |
| **Запуск и вес** | Мгновенный старт, отдельное окно `405×700` поверх окон | 3-колоночный кокпит + `Compact View` |
| **Скриншоты из буфера (`Ctrl+V` / `📋`)** | ✅ Wayland (`wl-paste`) + X11 (`xclip`) + Media Hub | ✅ Через `@lemon/universe-ui` |
| **Ссылки и YouTube** | ✅ `Ctrl+K` (как в Telegram) + превью YouTube + Lightbox | ✅ Markdown и ссылки |
| **Персонажи и станции (`ПК-1/2/3`)** | ✅ Быстрый поповер героев + нативные уведомления GNOME | ✅ 1-клик чипсы любимых героев |
| **Темы** | ☀️ Светлая пастель / 🌙 Тёмный космос | 🌌 Космос / 🎨 Пастель |
| **Космическая труба NATS** | — *(фокус на скорости чата)* | ✅ 8ч поток (`/api/bus/replay` + SSE `/api/bus/stream`) |

> Проект реализует задачи экосистемы **`GEN-9`** (*Десктопный чат под Windows «timelines-chat»*) и прототип **`GEN-8`** (*Космическая труба событий шины NATS*, который далее вырос в отдельное 24-часовое приложение `@lemon/nats-tube` в `lemon-core`).

---

## ⌨️ Горячие клавиши (Quick Badge)

| Клавиша | Действие |
| :--- | :--- |
| `Enter` | Отправить сообщение в текущую доску |
| `Shift + Enter` | Перенос строки |
| `Ctrl + V` | Вставить скриншот прямо из буфера обмена (Wayland / X11) |
| `Ctrl + K` | Добавить ссылку с текстом (как в Telegram) |
| `Esc` / `Alt + ←` | Плавно вернуться из чата к списку досок (или закрыть модалку) |

---

## 🚀 Быстрый старт

```bash
git clone git@github.com:The-Lemon-Team/lemon-quick.git
cd lemon-quick
```

### 1. Сверхбыстрый Lemon Quick Badge (Zero-framework, порт `:4271`)

Не требует сборки фронтенда и запускается за секунду:

```bash
npm run badge                # только локальный сервер (http://127.0.0.1:4271)
npm run badge:linux          # отдельное десктопное окно на Ubuntu/Linux (GTK3 + WebKit2)
npm run badge:install-linux  # установка CLI `lemon-quick-badge`, ярлыка в меню и на Рабочий стол
npm run badge:deb            # сборка автономного .deb пакета (dist/lemon-quick-badge_0.1.0_all.deb)
npm run badge:stop           # остановка фонового сервера бейджа
```

**На Linux (Ubuntu GNOME · Wayland/X11) из коробки работают:**
- Нативная single-instance оболочка **GTK3 + WebKit2** (`quick-badge/linux_window.py`) с честным «Поверх всех окон» (`_NET_WM_STATE_ABOVE`) и автозапуском локального моста.
- Вставка скриншотов из буфера через `wl-paste` / `xclip` и мгновенная загрузка в Media Hub.
- Инлайн-редактирование сообщений (`✏️`), режим чек-листа (`☑️ TODO`), встроенный Lightbox и нативные уведомления `notify-send`.
- Переключение окружений API прямо в окне (`Proxy · LAN`, `Prod LAN`, `Local Dev`, `Tailscale`).

### 2. Полный мессенджер + Космическая труба (Angular 18, порт `:4270`)

```bash
npm install
npm start
# Откроется на http://localhost:4270
```

---

## 📦 Сборка Desktop (Tauri v2 · Linux и Windows)

Для нативной сборки `.deb` / `.AppImage` (Linux) или `.exe` / `.msi` (Windows) нужны Rust toolchain (`rustup`), `@tauri-apps/cli`, а на Linux — dev-библиотеки GTK/WebKit (`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`):

```bash
npm install -D @tauri-apps/cli

# Полный мессенджер + Космическая труба
npm run tauri:dev
npm run tauri:build

# Компактный десктопный Quick Badge (405×700, поверх окон)
npm run tauri:badge
npm run tauri:badge:build
```

---

## 📱 Мобильное приложение (Lemon Quick Badge · Capacitor + Android APK)

Мобильное приложение (`stack.lemon.quick`) строится на базе сверхлёгкого одноколоночного **Lemon Quick Badge** (`quick-badge/` → `dist/quick-badge-mobile/`) под **Capacitor Android**:
- **Мгновенный старт и одноколоночный UX:** плавный слайд `Доски` ↔ `Чат`, фильтры досок и сообщений (`Все`, `🐛 Баги`, `📌 Закрепл.`), быстрые теги `#bug` `#ux` `#ui` `#api` `#urgent` `#idea`, поповер героев, inline-редактирование (`✏️`), режим `☑️ TODO`, `🔗` ссылки, YouTube-превью, Lightbox и stale-while-revalidate кэш.
- **Нативные возможности Android:** аппаратная кнопка «Назад» (закрывает Lightbox/модалки/поповер → возврат к списку досок → свернуть), синхронизация StatusBar со светлой/тёмной темой, тактильный отклик (`Haptics`), загрузка нескольких фото/скриншотов из галереи (`📷`) и встроенные оффлайн SVG-аватары героев.
- **Сетевой мост LemonStack:** на Android автоматически отключается dev-прокси и используется прямое подключение к **Prod LAN (`192.168.1.100`)** или **Tailscale (`100.72.50.18`)**, включён `network_security_config.xml` (cleartext HTTP).

```bash
# Собрать мобильный пакет Lemon Quick Badge и синхронизировать с Android-проектом
npm run cap:sync

# Открыть в Android Studio
npm run cap:open:android

# Собрать готовый debug APK (через локальный Android SDK или Docker SDK 36)
npm run android:apk
# Результат: dist/lemon-quick-debug.apk
```

---

## 🧭 Структура проекта

```text
lemon-quick/
├── quick-badge/               # ⚡ Zero-framework Lemon Quick Badge (порт :4271)
│   ├── index.html             # Интерфейс чата, каталога досок, Ctrl+K и Lightbox
│   ├── app.js                 # Логика досок, героев, YouTube-превью, тегов и буфера обмена
│   ├── styles.css             # Светлая пастельная и тёмная космическая темы
│   ├── server.mjs             # Локальный API-мост к lemon-boards + загрузка скриншотов
│   ├── linux_window.py        # Нативная single-instance оболочка GTK3 + WebKit2
│   ├── build-deb.sh           # Сборка .deb-пакета для Ubuntu / Debian
│   └── install-linux.sh       # Установка ярлыка и CLI lemon-quick-badge
├── src/                       # 🚀 Полный мессенджер на Angular 18 (порт :4270)
│   └── app/
│       ├── components/
│       │   ├── board-sidebar/ # Левая панель досок, избранного и рабочих станций
│       │   ├── chat-stage/    # Лента сообщений и быстрые чипсы персонажей
│       │   └── cosmic-tube/   # Вертикальная 8-часовая Космическая труба NATS
│       └── core/              # Хранилище, NATS SSE-клиент, окружения и темы
├── src-tauri/                 # 📦 Tauri v2 обёртка под Linux & Windows (полная + badge)
└── docs/previews/             # 📸 Превью-скриншоты для README
```

---

<div align="center">
  <sub>Сделано в <b>The Lemon Team</b> · LemonStack Ecosystem 🍋</sub>
</div>
