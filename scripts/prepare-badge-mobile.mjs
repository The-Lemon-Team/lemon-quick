#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'quick-badge');
const outDir = path.join(rootDir, 'dist', 'quick-badge-mobile');
const require = createRequire(import.meta.url);

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const file of [
  'styles.css',
  'app.js',
  'icon.svg',
  'favicon.svg',
  'favicon.ico',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon-512-maskable.png',
  'manifest.webmanifest',
]) {
  fs.copyFileSync(path.join(srcDir, file), path.join(outDir, file));
}

// Inject mobile standalone flag before app.js so Capacitor WebView and local preview behave identically
const rawHtml = fs.readFileSync(path.join(srcDir, 'index.html'), 'utf-8');
const mobileFlagScript = '    <script>window.__LEMON_QUICK_MOBILE__ = true;</script>\n';
const mobileHtml = rawHtml.includes('<script type="module" src="./app.js"></script>')
  ? rawHtml.replace(
      '    <script type="module" src="./app.js"></script>',
      `${mobileFlagScript}    <script type="module" src="./app.js"></script>`,
    )
  : `${rawHtml}\n${mobileFlagScript}`;
fs.writeFileSync(path.join(outDir, 'index.html'), mobileHtml, 'utf-8');

// Bundle offline SVG hero avatars from @lemon/heroes-sdk so avatars work without local Node proxy
const sdkCandidates = [
  path.resolve(rootDir, '..', 'lemon-heroes', 'packages', 'heroes-sdk', 'dist', 'avatars.js'),
  path.resolve(rootDir, 'node_modules', '@lemon', 'heroes-sdk', 'dist', 'avatars.js'),
];
let bundledCount = 0;
for (const candidate of sdkCandidates) {
  if (!fs.existsSync(candidate)) continue;
  const mod = require(candidate);
  const out = {
    ...(mod.ALL_HERO_AVATAR_SVGS || {}),
    default: mod.DEFAULT_ACTOR_AVATAR_SVG || '',
  };
  fs.writeFileSync(path.join(outDir, 'hero-avatars.json'), JSON.stringify(out), 'utf-8');
  bundledCount = Object.keys(out).length;
  break;
}

console.log(
  `🍋 Prepared Lemon Quick Badge mobile bundle in ${path.relative(rootDir, outDir)} (${bundledCount} offline SVG avatars)`,
);
