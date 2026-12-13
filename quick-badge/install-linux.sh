#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$APP_DIR/lemon-quick-badge.desktop"

chmod +x "$SCRIPT_DIR/lemon-badge.sh"
mkdir -p "$APP_DIR"

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=Lemon Quick Badge
GenericName=Bug & Board Chat
Comment=Сверхбыстрый плавающий чат для сбора багов и заметок в Lemon Boards
Exec=$SCRIPT_DIR/lemon-badge.sh
Icon=$SCRIPT_DIR/icon.svg
Terminal=false
Type=Application
Categories=Development;Utility;Network;
StartupNotify=true
StartupWMClass=LemonQuickBadge
Keywords=lemon;chat;boards;bugs;timelines;
EOF

chmod +x "$DESKTOP_FILE"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APP_DIR" 2>/dev/null || true
fi

echo "Installed Linux desktop launcher: $DESKTOP_FILE"
echo "Run directly: $SCRIPT_DIR/lemon-badge.sh"
echo "Tip (GNOME global hotkey): Settings -> Keyboard -> Custom Shortcuts -> Command: $SCRIPT_DIR/lemon-badge.sh (e.g. Super+B)"
