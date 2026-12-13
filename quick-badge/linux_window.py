#!/usr/bin/env python3
"""
Lemon Quick Badge — ultra-lightweight native Linux GTK3 + WebKit2 shell.

Runs on XWayland (GDK_BACKEND=x11) so Ubuntu GNOME Mutter natively honors
_NET_WM_STATE_ABOVE (`window.set_keep_above(True)`), allowing the badge to
float reliably above IDE, browser, and terminal windows.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

# Must be set before importing Gtk/Gdk so Mutter honors _NET_WM_STATE_ABOVE
os.environ.setdefault("GDK_BACKEND", "x11")
# Avoid noisy GPU/DMA-BUF compositing glitches on VM graphics drivers
os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")

import gi  # noqa: E402

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("WebKit2", "4.1")

from gi.repository import Gdk, GLib, Gtk, WebKit2  # noqa: E402


SCRIPT_DIR = Path(__file__).resolve().parent
CACHE_DIR = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "lemon-quick-badge"
WEBKIT_DATA_DIR = CACHE_DIR / "webkit-data"
WEBKIT_CACHE_DIR = CACHE_DIR / "webkit-cache"
ICON_PATH = SCRIPT_DIR / "icon.svg"


class QuickBadgeWindow(Gtk.Window):
    def __init__(self, url: str, always_on_top: bool = True) -> None:
        super().__init__(title="🍋 Lemon Quick Badge")
        self.always_on_top = always_on_top

        self.set_wmclass("LemonQuickBadge", "LemonQuickBadge")
        self.set_default_size(420, 740)
        self.set_size_request(340, 480)
        self.set_keep_above(always_on_top)
        if ICON_PATH.exists():
            try:
                self.set_icon_from_file(str(ICON_PATH))
            except Exception:
                pass

        # Persistent storage so localStorage (board, hero, theme, workstation) survives restarts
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

        # Inject native shell bridge before page scripts execute
        init_script = WebKit2.UserScript(
            f"""
            window.__LEMON_SHELL__ = {{
              platform: 'linux-gtk',
              initialAlwaysOnTop: {'true' if always_on_top else 'false'},
              setAlwaysOnTop(enabled) {{
                window.webkit.messageHandlers.lemonShell.postMessage(
                  JSON.stringify({{ cmd: 'set_always_on_top', enabled: Boolean(enabled) }})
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

        self.webview = WebKit2.WebView(web_context=context, user_content_manager=ucm)
        settings = self.webview.get_settings()
        settings.set_enable_javascript(True)
        settings.set_enable_html5_local_storage(True)
        settings.set_enable_smooth_scrolling(True)

        # Keep window title synced with active board (`🍋 Инициативы (38) · Lemon Quick Badge`)
        self.webview.connect("notify::title", self._on_title_changed)
        # Open external links (target="_blank" / YouTube / Открыть ↗) in default desktop browser
        self.webview.connect("create", self._on_create_popup)
        self.webview.connect("decide-policy", self._on_decide_policy)

        self.connect("key-press-event", self._on_key_press)
        self.connect("destroy", Gtk.main_quit)

        self.add(self.webview)
        self.webview.load_uri(url)
        self.show_all()

        # Re-assert keep_above after first map so Mutter applies it cleanly
        GLib.timeout_add(150, self._reassert_keep_above)

    def _reassert_keep_above(self) -> bool:
        self.set_keep_above(self.always_on_top)
        return False

    def _on_title_changed(self, webview: WebKit2.WebView, _pspec) -> None:
        title = webview.get_title()
        if title:
            self.set_title(title)

    def _on_js_message(self, _ucm, js_result) -> None:
        try:
            raw = js_result.get_js_value().to_string()
            payload = json.loads(raw)
        except Exception:
            return
        if payload.get("cmd") == "set_always_on_top":
            self.always_on_top = bool(payload.get("enabled"))
            self.set_keep_above(self.always_on_top)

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


def main() -> None:
    url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4271"
    QuickBadgeWindow(url=url, always_on_top=True)
    Gtk.main()


if __name__ == "__main__":
    main()
