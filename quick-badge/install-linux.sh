#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="$HOME/.local/bin"
APP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"

chmod +x "$SCRIPT_DIR/linux_window.py" "$SCRIPT_DIR/lemon-badge.sh"
mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_DIR"

# 1. Install CLI executable into ~/.local/bin/lemon-quick-badge
cat > "$BIN_DIR/lemon-quick-badge" <<EOF
#!/usr/bin/env bash
set -euo pipefail
exec env GDK_BACKEND=x11 python3 "$SCRIPT_DIR/linux_window.py" "\$@"
EOF
chmod +x "$BIN_DIR/lemon-quick-badge"

# 2. Install scalable icon
cp "$SCRIPT_DIR/icon.svg" "$ICON_DIR/lemon-quick-badge.svg"

# 3. Install GNOME / Freedesktop application menu entry
DESKTOP_CONTENT="[Desktop Entry]
Name=Lemon Quick Badge
GenericName=Bug & Board Chat
Comment=Быстрый чат поверх всех окон для сбора багов и заметок в Lemon Boards
Exec=$BIN_DIR/lemon-quick-badge
Icon=lemon-quick-badge
Terminal=false
Type=Application
Categories=Development;Utility;Network;
StartupNotify=true
StartupWMClass=lemon-quick-badge
Keywords=lemon;chat;boards;bugs;timelines;
"

APP_FILE="$APP_DIR/lemon-quick-badge.desktop"
printf "%s" "$DESKTOP_CONTENT" > "$APP_FILE"
chmod +x "$APP_FILE"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APP_DIR" 2>/dev/null || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" 2>/dev/null || true
fi

# 4. Install trusted Desktop icon if Desktop folder exists
if [[ -d "$DESKTOP_DIR" ]]; then
  DESKTOP_FILE="$DESKTOP_DIR/lemon-quick-badge.desktop"
  printf "%s" "$DESKTOP_CONTENT" > "$DESKTOP_FILE"
  chmod +x "$DESKTOP_FILE"
  if command -v gio >/dev/null 2>&1; then
    gio set "$DESKTOP_FILE" metadata::trusted true 2>/dev/null || true
  fi
  echo "Installed Desktop shortcut: $DESKTOP_FILE"
fi

echo "Installed CLI launcher:    $BIN_DIR/lemon-quick-badge"
echo "Installed App Menu entry:  $APP_FILE"
echo "Installed App Icon:        $ICON_DIR/lemon-quick-badge.svg"
echo ""
echo "Launch anytime: lemon-quick-badge (or double-click Desktop icon / GNOME menu)"
