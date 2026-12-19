#!/usr/bin/env python3
"""
Lemon Quick Badge — self-contained native Linux desktop app (GTK3 + WebKit2).

- Single-instance via Gtk.Application (re-launching raises & focuses existing window).
- Manages its own local Node proxy bridge (server.mjs) automatically if not running.
- Runs under XWayland (GDK_BACKEND=x11) so Ubuntu GNOME Mutter natively honors
  _NET_WM_STATE_ABOVE (`Always on Top` above IDE, browser, and terminal windows).
"""

import atexit
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

# Ensure Mutter honors _NET_WM_STATE_ABOVE on Wayland sessions
os.environ.setdefault("GDK_BACKEND", "x11")
os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")

import gi  # noqa: E402

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("WebKit2", "4.1")

from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2  # noqa: E402


SCRIPT_DIR = Path(__file__).resolve().parent
APP_ID = "stack.lemon.quick-badge"
PORT = int(os.environ.get("BADGE_PORT", "4271"))
BASE_URL = f"http://127.0.0.1:{PORT}"
CACHE_DIR = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "lemon-quick-badge"
WEBKIT_DATA_DIR = CACHE_DIR / "webkit-data"
WEBKIT_CACHE_DIR = CACHE_DIR / "webkit-cache"
SERVER_LOG = CACHE_DIR / "server.log"
ICON_PATH = SCRIPT_DIR / "icon.svg"


def is_server_healthy(url: str) -> bool:
    try:
        with urllib.request.urlopen(f"{url}/local/health", timeout=0.6) as resp:
            return resp.status == 200
    except Exception:
        return False


class ManagedServer:
    """Starts quick-badge/server.mjs on demand and stops it cleanly if we spawned it."""

    def __init__(self, url: str) -> None:
        self.url = url
        self.proc: subprocess.Popen | None = None
        atexit.register(self.stop)

    def ensure_running(self) -> None:
        if is_server_healthy(self.url):
            return
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        env = os.environ.copy()
        env["BADGE_PORT"] = str(PORT)
        log_fp = open(SERVER_LOG, "ab")
        self.proc = subprocess.Popen(
            ["node", str(SCRIPT_DIR / "server.mjs")],
            env=env,
            stdout=log_fp,
            stderr=log_fp,
            start_new_session=True,
        )
        for _ in range(30):
            if is_server_healthy(self.url):
                return
            time.sleep(0.08)

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=1.5)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass
        self.proc = None


class QuickBadgeWindow(Gtk.ApplicationWindow):
    def __init__(self, app: Gtk.Application, url: str, always_on_top: bool = False) -> None:
        super().__init__(application=app, title="🍋 Lemon Quick · Доски и Чат")
        self.always_on_top = always_on_top
        self._normal_size = (1060, 760)
        self._compact_mode = False

        self.set_default_size(1060, 760)
        self.set_size_request(340, 480)
        self.set_keep_above(always_on_top)
        if ICON_PATH.exists():
            try:
                self.set_icon_from_file(str(ICON_PATH))
            except Exception:
                pass

        WEBKIT_DATA_DIR.mkdir(parents=True, exist_ok=True)
        WEBKIT_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        data_manager = WebKit2.WebsiteDataManager(
            base_data_directory=str(WEBKIT_DATA_DIR),
            base_cache_directory=str(WEBKIT_CACHE_DIR),
        )
        context = WebKit2.WebContext.new_with_website_data_manager(data_manager)

        ucm = WebKit2.UserContentManager()
        ucm.register_script_message_handler("lemonShell")
        ucm.connect("script-message-received::lemonShell", self._on_js_message)

        init_script = WebKit2.UserScript(
            f"""
            window.__LEMON_SHELL__ = {{
              platform: 'linux-gtk',
              initialAlwaysOnTop: {'true' if always_on_top else 'false'},
              setAlwaysOnTop(enabled) {{
                window.webkit.messageHandlers.lemonShell.postMessage(
                  JSON.stringify({{ cmd: 'set_always_on_top', enabled: Boolean(enabled) }})
                );
              }},
              invoke(cmd, args) {{
                window.webkit.messageHandlers.lemonShell.postMessage(
                  JSON.stringify({{ cmd: String(cmd || ''), ...(args || {{}}) }})
                );
              }}
            }};
            """,
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.START,
            None,
            None,
        )
        ucm.add_script(init_script)

        # Replace broken WebKit2/XWayland native GTK tooltips with crisp in-page HTML tooltips
        tooltip_script = WebKit2.UserScript(
            """
            (() => {
              if (window.__lemonLinuxTooltipInstalled) return;
              window.__lemonLinuxTooltipInstalled = true;
              let tipEl = null;
              let timer = null;
              let activeTarget = null;

              const ensureTip = () => {
                if (tipEl && tipEl.isConnected) return tipEl;
                tipEl = document.createElement('div');
                tipEl.id = 'lemon-linux-tooltip';
                Object.assign(tipEl.style, {
                  position: 'fixed',
                  zIndex: '2147483647',
                  pointerEvents: 'none',
                  maxWidth: '280px',
                  padding: '5px 9px',
                  borderRadius: '8px',
                  fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
                  fontSize: '11.5px',
                  fontWeight: '600',
                  lineHeight: '1.35',
                  color: '#f8fafc',
                  background: 'rgba(17, 20, 28, 0.96)',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  boxShadow: '0 8px 20px rgba(0, 0, 0, 0.45)',
                  opacity: '0',
                  transition: 'opacity 90ms ease',
                  whiteSpace: 'normal',
                  wordBreak: 'break-word',
                  display: 'none',
                });
                (document.body || document.documentElement).appendChild(tipEl);
                return tipEl;
              };

              const hide = () => {
                if (timer) {
                  clearTimeout(timer);
                  timer = null;
                }
                activeTarget = null;
                if (tipEl) {
                  tipEl.style.opacity = '0';
                  tipEl.style.display = 'none';
                }
              };

              const positionTip = (el, target) => {
                const rect = target.getBoundingClientRect();
                el.style.display = 'block';
                el.style.left = '0px';
                el.style.top = '0px';
                const tipRect = el.getBoundingClientRect();
                const margin = 8;
                let left = rect.left + rect.width / 2 - tipRect.width / 2;
                left = Math.max(margin, Math.min(window.innerWidth - tipRect.width - margin, left));
                let top = rect.bottom + 6;
                if (top + tipRect.height + margin > window.innerHeight) {
                  top = Math.max(margin, rect.top - tipRect.height - 6);
                }
                el.style.left = Math.round(left) + 'px';
                el.style.top = Math.round(top) + 'px';
                el.style.opacity = '1';
              };

              document.addEventListener('mouseover', (ev) => {
                const el = ev.target && ev.target.closest ? ev.target.closest('[title], [data-lemon-tip]') : null;
                if (!el) {
                  hide();
                  return;
                }
                const rawTitle = el.getAttribute('title');
                if (rawTitle !== null) {
                  if (rawTitle.trim()) {
                    el.setAttribute('data-lemon-tip', rawTitle);
                  } else {
                    el.removeAttribute('data-lemon-tip');
                  }
                  el.removeAttribute('title');
                }
                const text = el.getAttribute('data-lemon-tip');
                if (!text) {
                  hide();
                  return;
                }
                if (activeTarget === el) return;
                hide();
                activeTarget = el;
                timer = setTimeout(() => {
                  if (activeTarget !== el || !el.isConnected) return;
                  const tip = ensureTip();
                  tip.textContent = el.getAttribute('data-lemon-tip') || '';
                  if (!tip.textContent) return;
                  positionTip(tip, el);
                }, 320);
              }, true);

              document.addEventListener('mouseout', (ev) => {
                if (!activeTarget) return;
                const rel = ev.relatedTarget;
                if (rel && activeTarget.contains && activeTarget.contains(rel)) return;
                hide();
              }, true);

              window.addEventListener('mousedown', hide, true);
              window.addEventListener('keydown', hide, true);
              window.addEventListener('scroll', hide, true);
              window.addEventListener('blur', hide);
            })();
            """,
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.END,
            None,
            None,
        )
        ucm.add_script(tooltip_script)

        self.webview = WebKit2.WebView(web_context=context, user_content_manager=ucm)
        self.webview.set_has_tooltip(False)
        self.webview.connect("query-tooltip", lambda *_args: False)
        settings = self.webview.get_settings()
        settings.set_enable_javascript(True)
        settings.set_enable_html5_local_storage(True)
        settings.set_enable_smooth_scrolling(True)

        self.webview.connect("notify::title", self._on_title_changed)
        self.webview.connect("create", self._on_create_popup)
        self.webview.connect("decide-policy", self._on_decide_policy)
        self.connect("key-press-event", self._on_key_press)

        self.add(self.webview)
        self.webview.load_uri(url)
        self.show_all()

        GLib.timeout_add(160, self._reassert_keep_above)

    def _reassert_keep_above(self) -> bool:
        self.set_keep_above(self.always_on_top)
        return False

    def _on_title_changed(self, webview: WebKit2.WebView, _pspec) -> None:
        title = webview.get_title()
        if title:
            self.set_title(title)

    def _on_js_message(self, _ucm, js_result) -> None:
        try:
            payload = json.loads(js_result.get_js_value().to_string())
        except Exception:
            return
        cmd = payload.get("cmd")
        if cmd == "set_always_on_top":
            self.always_on_top = bool(payload.get("enabled"))
            self.set_keep_above(self.always_on_top)
        elif cmd == "set_compact_mode":
            compact = bool(payload.get("compact"))
            if compact == self._compact_mode:
                return
            self._compact_mode = compact
            if compact:
                w, h = self.get_size()
                if w >= 600:
                    self._normal_size = (w, h)
                self.unmaximize()
                self.resize(420, 740)
            else:
                self.resize(self._normal_size[0], self._normal_size[1])

    def _open_external(self, uri: str) -> None:
        if uri.startswith(("http://", "https://")):
            subprocess.Popen(
                ["xdg-open", uri],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

    def _on_create_popup(self, _webview, navigation_action) -> None:
        uri = navigation_action.get_request().get_uri()
        if uri:
            self._open_external(uri)
        return None

    def _on_decide_policy(self, _webview, decision, decision_type) -> bool:
        if decision_type == WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            if uri:
                self._open_external(uri)
            decision.ignore()
            return True
        return False

    def _on_key_press(self, _widget, event: Gdk.EventKey) -> bool:
        ctrl = bool(event.state & Gdk.ModifierType.CONTROL_MASK)
        if event.keyval == Gdk.KEY_F5 or (ctrl and event.keyval in (Gdk.KEY_r, Gdk.KEY_R)):
            self.webview.reload_bypass_cache()
            return True
        return False


class LemonQuickBadgeApp(Gtk.Application):
    def __init__(self, url: str) -> None:
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.FLAGS_NONE)
        self.url = url
        self.server = ManagedServer(url)
        self.win: QuickBadgeWindow | None = None

    def do_activate(self) -> None:
        if self.win is not None:
            self.win.present()
            self.win.set_keep_above(self.win.always_on_top)
            return
        self.server.ensure_running()
        self.win = QuickBadgeWindow(self, self.url, always_on_top=False)
        self.win.connect("destroy", self._on_win_destroy)

    def _on_win_destroy(self, _win) -> None:
        self.win = None
        self.server.stop()


def main() -> int:
    GLib.set_prgname("lemon-quick-badge")
    GLib.set_application_name("Lemon Quick Badge")
    url = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].startswith("http") else BASE_URL
    app = LemonQuickBadgeApp(url)
    return app.run(None)


if __name__ == "__main__":
    sys.exit(main())
