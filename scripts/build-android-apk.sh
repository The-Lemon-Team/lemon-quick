#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

BUILD_TYPE="${1:-debug}"
if [[ "$BUILD_TYPE" != "debug" && "$BUILD_TYPE" != "release" ]]; then
  echo "Usage: $0 [debug|release]" >&2
  exit 1
fi

CAP_TARGET="${LEMON_QUICK_CAP_TARGET:-angular}"
if [[ "$CAP_TARGET" == "badge" ]]; then
  echo "🍋 [1/3] Preparing Lemon Quick Badge mobile web bundle..."
  npm run badge:mobile:build
else
  echo "🍋 [1/3] Building Lemon Quick Angular mobile web bundle..."
  npm run build
fi

echo "📱 [2/3] Syncing Capacitor Android project..."
npx cap sync android

GRADLE_TASK="assembleDebug"
APK_REL="android/app/build/outputs/apk/debug/app-debug.apk"
OUT_APK="dist/lemon-quick-debug.apk"
if [[ "$BUILD_TYPE" == "release" ]]; then
  GRADLE_TASK="assembleRelease"
  APK_REL="android/app/build/outputs/apk/release/app-release-unsigned.apk"
  OUT_APK="dist/lemon-quick-release-unsigned.apk"
fi

echo "🏗️ [3/3] Compiling Android APK (${BUILD_TYPE})..."
if [[ -z "${JAVA_HOME:-}" && -d "$HOME/.local/jdk-21" ]]; then
  export JAVA_HOME="$HOME/.local/jdk-21"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
if [[ -z "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" && -d "$HOME/Android/Sdk" ]]; then
  export ANDROID_HOME="$HOME/Android/Sdk"
  export ANDROID_SDK_ROOT="$HOME/Android/Sdk"
  export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
fi

if command -v java >/dev/null 2>&1 && [[ -n "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ]]; then
  (cd android && chmod +x ./gradlew && ./gradlew "$GRADLE_TASK" --no-daemon)
elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  IMAGE_NAME="lemon-quick-android-builder:sdk36"
  if ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
    echo "🐳 Building reusable Android SDK 36 Docker image (${IMAGE_NAME})..."
    docker build -f docker/Dockerfile.android-builder -t "$IMAGE_NAME" .
  fi
  docker run --rm \
    -v "$ROOT_DIR":/workspace \
    -v lemon-quick-gradle-cache:/root/.gradle \
    -w /workspace/android \
    "$IMAGE_NAME" \
    bash -lc "chmod +x ./gradlew && ./gradlew ${GRADLE_TASK} --no-daemon"
else
  echo "❌ Neither local Java+Android SDK nor Docker found. Install Android Studio / JDK 21 or Docker to build APK." >&2
  exit 1
fi

mkdir -p dist
cp "$APK_REL" "$OUT_APK"
ls -lh "$OUT_APK"
echo "✅ Android APK ready: ${ROOT_DIR}/${OUT_APK}"
