import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const port = Number(process.env.BADGE_PORT || 4271);
const host = process.env.BADGE_HOST || '127.0.0.1';
const boardsApi = new URL(process.env.LEMON_BOARDS_API_URL || 'http://192.168.1.100:3060');
const busApi = new URL(process.env.LEMON_BUS_API_URL || 'http://192.168.1.100:3000');
const mediaHub = new URL(process.env.LEMON_MEDIA_HUB_URL || 'http://192.168.1.100:3005');
const heroesApi = new URL(process.env.LEMON_HEROES_API_URL || 'http://192.168.1.100:3050');
const heroesWeb = new URL(process.env.LEMON_HEROES_WEB_URL || 'http://192.168.1.100:4250');

function resolveWebRoot() {
  if ((process.env.BADGE_UI || '').toLowerCase() === 'legacy') {
    return { dir: __dirname, mode: 'legacy-badge' };
  }
  const candidates = [
    path.join(__dirname, 'browser'),
    path.resolve(__dirname, '..', 'dist', 'timelines-chat', 'browser'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return { dir, mode: 'angular' };
    }
  }
  return { dir: __dirname, mode: 'legacy-badge' };
}

const webRoot = resolveWebRoot();

// Reuse TCP connections across all upstream proxy requests
const keepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30_000 });

let buildHeroAvatarSvgMarkup = null;
try {
  const sdkPath = path.resolve(__dirname, '..', '..', 'lemon-heroes', 'packages', 'heroes-sdk', 'dist', 'avatars.js');
  const avatarsMod = require(sdkPath);
  if (typeof avatarsMod?.buildHeroAvatarSvgMarkup === 'function') {
    buildHeroAvatarSvgMarkup = avatarsMod.buildHeroAvatarSvgMarkup;
  }
} catch {
  // Standalone package fallback: load bundled hero-avatars.json next to server.mjs
  try {
    const localSvgPath = path.join(__dirname, 'hero-avatars.json');
    if (fs.existsSync(localSvgPath)) {
      const svgMap = JSON.parse(fs.readFileSync(localSvgPath, 'utf-8'));
      buildHeroAvatarSvgMarkup = (key) => {
        const clean = String(key || 'alexey').trim().replace(/["<>]/g, '');
        const inner = svgMap[clean] || svgMap.default || '';
        return `<svg viewBox="0 0 100 100" class="w-full h-full block pointer-events-none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${clean}">${inner}</svg>`;
      };
    }
  } catch {
    // ignore
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

// In-memory micro-caches: compact hero avatar map (5 min TTL) + thumbnail images (10 min TTL) + YouTube oEmbed (30 min TTL)
let heroAvatarsCache = { json: null, expiresAt: 0 };
const imageCache = new Map();
const youtubeCache = new Map();
const MAX_CACHED_IMAGES = 48;

function fetchJsonHttps(urlStr, timeoutMs = 2400) {
  return new Promise((resolve) => {
    try {
      const req = https.get(urlStr, { timeout: timeoutMs }, (res) => {
        if ((res.statusCode || 0) !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
          } catch {
            resolve(null);
          }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    } catch {
      resolve(null);
    }
  });
}

async function resolveYoutubeMeta(videoId, rawUrl) {
  const cached = youtubeCache.get(videoId);
  if (cached && Date.now() < cached.expiresAt) return cached.data;

  const isShorts = /\/shorts\//i.test(rawUrl || '');
  const watchUrl = isShorts
    ? `https://www.youtube.com/shorts/${videoId}`
    : `https://www.youtube.com/watch?v=${videoId}`;

  const oembed =
    (await fetchJsonHttps(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`, 2200)) ||
    (await fetchJsonHttps(`https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`, 2200));

  const data = {
    id: videoId,
    url: rawUrl || watchUrl,
    isShorts,
    title: typeof oembed?.title === 'string' && oembed.title.trim() ? oembed.title.trim() : null,
    author: typeof oembed?.author_name === 'string' && oembed.author_name.trim() ? oembed.author_name.trim() : null,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
  };
  youtubeCache.set(videoId, { data, expiresAt: Date.now() + 30 * 60 * 1000 });
  return data;
}

function fetchCompactHeroAvatars() {
  const now = Date.now();
  if (heroAvatarsCache.json && now < heroAvatarsCache.expiresAt) {
    return Promise.resolve(heroAvatarsCache.json);
  }
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: heroesApi.hostname,
        port: heroesApi.port || 80,
        path: '/api/heroes',
        method: 'GET',
        agent: keepAliveAgent,
        timeout: 3000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
            const items = Array.isArray(parsed) ? parsed : parsed.heroes || parsed.items || [];
            const compact = items.map((h) => ({
              id: h.id,
              avatarIcon: h.avatarIcon || null,
              avatarImageUrl: h.avatarImageUrl || null,
            }));
            const json = JSON.stringify(compact);
            heroAvatarsCache = { json, expiresAt: Date.now() + 5 * 60 * 1000 };
            resolve(json);
          } catch {
            resolve('[]');
          }
        });
      },
    );
    req.on('error', () => resolve('[]'));
    req.on('timeout', () => {
      req.destroy();
      resolve('[]');
    });
    req.end();
  });
}

function proxyCachedImage(req, res, target, targetPath, fallbackTarget = null) {
  const cacheKey = `${target.host}${targetPath}`;
  const cached = imageCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    res.writeHead(200, {
      'Content-Type': cached.contentType,
      'Cache-Control': 'public, max-age=3600',
    });
    res.end(cached.body);
    return;
  }

  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      path: targetPath,
      method: 'GET',
      agent: keepAliveAgent,
      headers: { host: target.host },
    },
    (upRes) => {
      const status = upRes.statusCode || 502;
      if (status !== 200) {
        upRes.resume();
        if (fallbackTarget) {
          proxyRequest(req, res, fallbackTarget, targetPath);
          return;
        }
        res.writeHead(status, upRes.headers);
        res.end();
        return;
      }
      const chunks = [];
      upRes.on('data', (c) => chunks.push(c));
      upRes.on('end', () => {
        const body = Buffer.concat(chunks);
        const contentType = upRes.headers['content-type'] || 'image/png';
        if (body.length <= 1024 * 1024) {
          if (imageCache.size >= MAX_CACHED_IMAGES) {
            const oldestKey = imageCache.keys().next().value;
            if (oldestKey) imageCache.delete(oldestKey);
          }
          imageCache.set(cacheKey, {
            body,
            contentType,
            expiresAt: Date.now() + 10 * 60 * 1000,
          });
        }
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(body);
      });
    },
  );
  upstream.on('error', (err) => {
    if (fallbackTarget) {
      proxyRequest(req, res, fallbackTarget, targetPath);
      return;
    }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ message: `Image proxy error: ${err.message}` }));
  });
  upstream.end();
}

function readLinuxClipboardImage() {
  return new Promise((resolve, reject) => {
    const isWayland = Boolean(process.env.WAYLAND_DISPLAY);
    const tryXclip = () => {
      execFile(
        'xclip',
        ['-selection', 'clipboard', '-t', 'image/png', '-o'],
        { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout?.length) {
            reject(new Error('В буфере обмена нет PNG-скриншота'));
            return;
          }
          resolve(stdout);
        },
      );
    };

    if (isWayland) {
      execFile(
        'wl-paste',
        ['--no-newline', '--type', 'image/png'],
        { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 },
        (err, stdout) => {
          if (!err && stdout?.length) {
            resolve(stdout);
            return;
          }
          tryXclip();
        },
      );
      return;
    }
    tryXclip();
  });
}

function sendLinuxNotification(title, body) {
  execFile('notify-send', ['-a', 'Lemon Quick Badge', '-i', path.join(__dirname, 'icon.svg'), title, body], () => {
    // best-effort desktop notification
  });
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

function proxyRequest(req, res, target, targetPath) {
  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      path: targetPath,
      method: req.method,
      agent: keepAliveAgent,
      headers: { ...req.headers, host: target.host },
    },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      upRes.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ message: `Upstream unavailable: ${err.message}` }));
  });
  req.pipe(upstream);
}

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url || '/';

  if (rawUrl === '/local/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'lemon-quick-badge',
        platform: process.platform,
        session: process.env.XDG_SESSION_TYPE || null,
        boardsApi: boardsApi.origin,
      }),
    );
    return;
  }

  if (rawUrl === '/local/heroes-avatars.json') {
    const json = await fetchCompactHeroAvatars();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=120',
    });
    res.end(json);
    return;
  }

  if (rawUrl.startsWith('/local/youtube-oembed')) {
    const parsed = new URL(rawUrl, `http://${host}:${port}`);
    const id = (parsed.searchParams.get('id') || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const srcUrl = parsed.searchParams.get('url') || '';
    if (!id || id.length < 6 || id.length > 20) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end('{"message":"Invalid YouTube video ID"}');
      return;
    }
    const meta = await resolveYoutubeMeta(id, srcUrl);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=1800',
    });
    res.end(JSON.stringify(meta));
    return;
  }

  if (rawUrl.startsWith('/local/avatar/')) {
    const iconKey = decodeURIComponent(rawUrl.slice('/local/avatar/'.length).split('?')[0]).replace(/\.svg$/i, '');
    if (buildHeroAvatarSvgMarkup && iconKey) {
      const svg = buildHeroAvatarSvgMarkup(iconKey);
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=86400, immutable',
      });
      res.end(svg);
      return;
    }
    res.writeHead(404);
    res.end('Avatar SVG not found');
    return;
  }

  if (rawUrl === '/local/clipboard-image' && req.method === 'POST') {
    try {
      const png = await readLinuxClipboardImage();
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(png);
    } catch (err) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ message: err.message }));
    }
    return;
  }

  if (rawUrl === '/local/notify' && req.method === 'POST') {
    const data = await readJsonBody(req);
    if (process.platform === 'linux' && data.title) {
      sendLinuxNotification(String(data.title).slice(0, 80), String(data.body || '').slice(0, 180));
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end('{"ok":true}');
    return;
  }

  // Post media files & /file/thumb live on Lemon Media Hub (:3005), fallback to boardsApi (:3060)
  if (req.method === 'GET' && /^\/api\/media\/[^/]+\/file(?:\/|$|\?)/.test(rawUrl)) {
    proxyCachedImage(req, res, mediaHub, rawUrl, boardsApi);
    return;
  }

  if (rawUrl.startsWith('/api/')) {
    proxyRequest(req, res, boardsApi, rawUrl);
    return;
  }
  if (rawUrl.startsWith('/bus-api/') || rawUrl === '/bus-api') {
    const targetPath = `/api/bus${rawUrl.slice('/bus-api'.length)}`;
    proxyRequest(req, res, busApi, targetPath);
    return;
  }
  if (rawUrl.startsWith('/heroes-api/')) {
    proxyRequest(req, res, heroesApi, `/api${rawUrl.slice('/heroes-api'.length)}`);
    return;
  }
  if (rawUrl.startsWith('/heroes-assets/')) {
    const targetPath = rawUrl.slice('/heroes-assets'.length) || '/';
    if (req.method === 'GET') {
      proxyCachedImage(req, res, heroesWeb, targetPath);
    } else {
      proxyRequest(req, res, heroesWeb, targetPath);
    }
    return;
  }

  const cleanPath = decodeURIComponent(rawUrl.split('?')[0]);
  const relPath = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  let filePath = path.resolve(webRoot.dir, relPath);
  const insideRoot = filePath === webRoot.dir || filePath.startsWith(webRoot.dir + path.sep);
  if (!insideRoot) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback for Angular client-side routes
    if (webRoot.mode === 'angular' && !path.extname(relPath)) {
      filePath = path.join(webRoot.dir, 'index.html');
    } else {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, host, () => {
  console.log(`[lemon-quick] (${webRoot.mode}) http://${host}:${port} -> boards ${boardsApi.origin}, root ${webRoot.dir}`);
});
