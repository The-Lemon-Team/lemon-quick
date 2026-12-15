# Оценка перехода мобильной версии `lemon-quick` на Angular 18 (GEN-43)

## 1. Текущая ситуация

В репозитории `lemon-quick` сейчас живут **два параллельных фронтенда**:
1. **`quick-badge/`** — zero-framework HTML/CSS/JS (~1800 строк в `app.js`), исторически созданный как сверхлёгкое плавающее окно поверх окон на Linux (GTK3/WebKit2) и затем обёрнутый в Capacitor APK (`dist/quick-badge-mobile`).
2. **`src/`** — полноценный клиент на **Angular 18 Standalone + Tailwind + `@lemon/universe-ui` + `@lemon/boards-sdk` + `@lemon/heroes-sdk` + `@lemon/themes`**, в который уже добавлен адаптивный мобильный режим (`mobileMode`: экраны `boards`, `chat`, `tube`, загрузка фото, темы, переключение окружений LAN/Tailscale и теперь общий `@lemon/mobile-shell`).

---

## 2. Сравнение `quick-badge` vs Angular 18 для Android APK

| Критерий | `quick-badge/` (Vanilla JS) | `src/` (Angular 18 Standalone) |
| :--- | :--- | :--- |
| **Общая кодовая база с вебом/десктопом** | ❌ Отдельный клиент, приходится дублировать фичи | ✅ Единый код для Web, Desktop (Tauri) и Android (Capacitor) |
| **Переиспользование экосистемы** | ❌ Ручные копии и бандл `hero-avatars.json` | ✅ Нативное использование `@lemon/universe-ui`, `@lemon/boards-sdk`, `@lemon/heroes-sdk`, `@lemon/themes`, `@lemon/mobile-shell` |
| **Космическая труба NATS (`tube`)** | ❌ Нет | ✅ Уже есть мобильный экран `tube` |
| **Фичи, которые пока есть только в `quick-badge`** | ✅ Inline-редактирование (`✏️`), режим `☑️ TODO`, Lightbox, быстрые теги-чипсы (`#bug`, `#ux`…), YouTube-превью, локальный SWR-кэш, фильтры типов досок (`DIARY`, `EARTH`, `AIR`, `SIMPLE`, `PRIVATE`) | ⏳ Нужно перенести в `src/` / `@lemon/universe-ui` |
| **Размер веб-бандла** | ~30 КБ JS + оффлайн SVG-аватары | **137.4 КБ gzip** (`680.4 КБ` raw, замер реальной сборки `ng build` — даже легче `feed-app`) |
| **Холодный старт на смартфоне** | Мгновенный (~150–250 мс) | Быстрый (~350–600 мс, визуально сглаживается SplashScreen) |
| **Поддерживаемость и типизация** | Сложно развивать без TypeScript и компонентов | Высокая: строгий TypeScript, Angular Signals, `OnPush`, общие компоненты |

---

## 3. Вывод и пошаговый план перехода

**Рекомендация: переводить мобильную версию `lemon-quick` на Angular 18 — стратегически правильный шаг.** 80% мобильной инфраструктуры уже реализовано в `src/` и подключено к `@lemon/mobile-shell`.

Чтобы переход прошёл без регрессий для ежедневного использования:

1. **Этап 1 (выполнено в GEN-43):**
   - `MobileBridgeService` и `EnvironmentService` в Angular-клиенте переведены на общий `@lemon/mobile-shell`.
   - В `capacitor.config.ts` и `scripts/android-cap-deploy.ps1` добавлен переключатель цели сборки:
     - `npm run android:cap:deploy` → классический `quick-badge` APK (`dist/lemon-quick-debug.apk`);
     - `npm run android:cap:angular:deploy` → Angular 18 APK (`dist/lemon-quick-angular-debug.apk`).
   - Оба варианта можно прямо сейчас ставить и сравнивать на живом телефоне.

2. **Этап 2 (выполнено в GEN-43 — Progressive Enhancement):**
   - В `ChatStageComponent` и `ChatWorkspaceStore` добавлены все 4 ключевые фичи из `quick-badge/`:
     1. Быстрые теги-чипсы над композером (`🐛 #bug`, `✨ #ux`, `🎨 #ui`, `⚡ #api`, `🔥 #urgent`, `💡 #idea`) с объединением с инлайн `#хэштегами`.
     2. Inline-редактирование сообщений (`✏️`, `PATCH /notes/:id`, `Ctrl+Enter` / `Esc` / Android Back).
     3. Полноэкранный **Lightbox** для прикреплённых изображений с открытием оригинала через `@lemon/mobile-shell` (`Chrome Custom Tabs`).
     4. Режим `☑️ TODO` (создание чек-листов с многострочным вводом + интерактивное переключение галочек прямо в ленте через `PATCH /notes/:id`).

3. **Этап 3 (выполнено в GEN-43):**
   - `LEMON_QUICK_CAP_TARGET=angular` стал целью по умолчанию в `capacitor.config.ts`, `scripts/android-cap-deploy.ps1` и `package.json` (`npm run android:cap:deploy` собирает и ставит Angular 18 APK `versionCode=2` / `1.1.0`; `quick-badge/` остаётся доступен через `-Target badge` и как Linux GTK3 окно).
