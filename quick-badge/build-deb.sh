#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VERSION="${BADGE_VERSION:-0.1.0}"
PKG_NAME="lemon-quick-badge"
OUT_DIR="$ROOT_DIR/dist"
STAGE_DIR="$(mktemp -d)"
chmod 755 "$STAGE_DIR"
trap 'rm -rf "$STAGE_DIR"' EXIT

mkdir -p \
  "$OUT_DIR" \
  "$STAGE_DIR/DEBIAN" \
  "$STAGE_DIR/usr/lib/$PKG_NAME" \
  "$STAGE_DIR/usr/bin" \
  "$STAGE_DIR/usr/share/applications" \
  "$STAGE_DIR/usr/share/icons/hicolor/scalable/apps"

# Copy app files (unified Angular bundle + Linux GTK shell + legacy fallback)
cp "$SCRIPT_DIR/index.html" \
   "$SCRIPT_DIR/styles.css" \
   "$SCRIPT_DIR/app.js" \
   "$SCRIPT_DIR/server.mjs" \
   "$SCRIPT_DIR/linux_window.py" \
   "$SCRIPT_DIR/icon.svg" \
   "$SCRIPT_DIR/favicon.svg" \
   "$SCRIPT_DIR/favicon.ico" \
   "$SCRIPT_DIR/apple-touch-icon.png" \
   "$SCRIPT_DIR/icon-192.png" \
   "$SCRIPT_DIR/icon-512.png" \
   "$SCRIPT_DIR/icon-512-maskable.png" \
   "$SCRIPT_DIR/manifest.webmanifest" \
   "$STAGE_DIR/usr/lib/$PKG_NAME/"

ANGULAR_DIST="$ROOT_DIR/dist/timelines-chat/browser"
if [[ ! -f "$ANGULAR_DIST/index.html" ]]; then
  echo "Building Angular bundle for unified Linux app..."
  npm --prefix "$ROOT_DIR" run build
fi
cp -r "$ANGULAR_DIST" "$STAGE_DIR/usr/lib/$PKG_NAME/browser"

chmod 755 "$STAGE_DIR/usr/lib/$PKG_NAME/linux_window.py"

# Bundle SVG hero avatars from @lemon/heroes-sdk so the .deb is 100% standalone
node -e '
const fs = require("node:fs");
const path = require("node:path");
const sdkPath = path.resolve(process.argv[1], "../../lemon-heroes/packages/heroes-sdk/dist/avatars.js");
if (fs.existsSync(sdkPath)) {
  const mod = require(sdkPath);
  const out = { ...(mod.ALL_HERO_AVATAR_SVGS || {}), default: mod.DEFAULT_ACTOR_AVATAR_SVG || "" };
  fs.writeFileSync(process.argv[2], JSON.stringify(out));
}
' "$SCRIPT_DIR" "$STAGE_DIR/usr/lib/$PKG_NAME/hero-avatars.json"

# Launcher binary in /usr/bin/lemon-quick-badge
cat > "$STAGE_DIR/usr/bin/$PKG_NAME" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
exec env GDK_BACKEND=x11 python3 /usr/lib/lemon-quick-badge/linux_window.py "$@"
EOF
chmod 755 "$STAGE_DIR/usr/bin/$PKG_NAME"

# Icon & Desktop entry
cp "$SCRIPT_DIR/icon.svg" "$STAGE_DIR/usr/share/icons/hicolor/scalable/apps/$PKG_NAME.svg"

cat > "$STAGE_DIR/usr/share/applications/$PKG_NAME.desktop" <<'EOF'
[Desktop Entry]
Name=Lemon Quick Badge
GenericName=Bug & Board Chat
Comment=Быстрый чат поверх всех окон для сбора багов и заметок в Lemon Boards
Exec=/usr/bin/lemon-quick-badge
Icon=lemon-quick-badge
Terminal=false
Type=Application
Categories=Development;Utility;Network;
StartupNotify=true
StartupWMClass=lemon-quick-badge
Keywords=lemon;chat;boards;bugs;timelines;
EOF

# DEBIAN/control
cat > "$STAGE_DIR/DEBIAN/control" <<EOF
Package: $PKG_NAME
Version: $VERSION
Section: devel
Priority: optional
Architecture: all
Maintainer: LemonStack <team@lemonstack.local>
Depends: python3, python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1, nodejs
Recommends: wl-clipboard | xclip, libnotify-bin
Description: Lemon Quick Badge - Always-on-top bug & board chat for Lemon Boards
 Ultra-fast native Linux desktop chat window for Lemon Boards with
 Always-On-Top support, screenshot clipboard paste, YouTube previews,
 and Telegram-style Ctrl+K links.
EOF

DEB_FILE="$OUT_DIR/${PKG_NAME}_${VERSION}_all.deb"
dpkg-deb --build --root-owner-group "$STAGE_DIR" "$DEB_FILE"
ls -lh "$DEB_FILE"
