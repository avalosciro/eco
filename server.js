// Servidor de eco: sirve la página (carpeta public/) y la API.
// Sin dependencias: alcanza con Node 20.12 o más nuevo.  →  npm start

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile(); } catch { /* sin .env: modo demo */ }

import * as deezer from './lib/deezer.js';
import { hasKey, modelName, GeminiError } from './lib/gemini.js';
import { recommend, UserError } from './lib/recommend.js';

const PORT = Number(process.env.PORT) || 3210;
const PUBLIC = resolve(fileURLToPath(new URL('./public/', import.meta.url))) + sep;
const RATE_LIMIT = Number(process.env.RATE_LIMIT) || 10; // búsquedas por IP cada 10 minutos

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function sendJSON(res, status, data) {
  res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

// ---------- límite de uso por IP (protege tu cuota gratuita) ----------

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 10 * 60_000;
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  if (list.length >= RATE_LIMIT) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.delete(hits.keys().next().value);
  return false;
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';

// ---------- validación de lo que manda el navegador ----------

const cleanStr = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const cleanList = (v, max, len) => (Array.isArray(v) ? v.map((x) => cleanStr(x, len)).filter(Boolean).slice(0, max) : []);
const cleanTracks = (v, max) =>
  (Array.isArray(v) ? v : [])
    .filter((t) => t && /^\d{1,15}$/.test(String(t.id)))
    .slice(-max)
    .map((t) => ({ id: Number(t.id), title: cleanStr(t.title, 150), artist: cleanStr(t.artist, 150) }))
    .filter((t) => t.title);

function validate(body) {
  // Cada semilla es un id de Deezer, o {title} si el usuario la escribió a mano (no estaba en el catálogo)
  const seeds = [];
  const keys = new Set();
  for (const s of Array.isArray(body?.seeds) ? body.seeds : []) {
    let item;
    if (/^\d{1,15}$/.test(String(s))) item = { id: Number(s) };
    else if (s && typeof s.title === 'string' && cleanStr(s.title, 150)) item = { text: cleanStr(s.title, 150) };
    if (!item) continue;
    const k = item.id ?? item.text.toLowerCase();
    if (keys.has(k)) continue;
    keys.add(k);
    seeds.push(item);
    if (seeds.length === 5) break;
  }
  if (!seeds.length) throw new UserError('Agregá al menos una canción.');
  const p = body.profile || {};
  return {
    seeds,
    note: cleanStr(body.note, 500),
    profile: {
      likes: cleanList(p.likes, 20, 100),
      dislikes: cleanList(p.dislikes, 20, 100),
      notes: cleanList(p.notes, 12, 160),
      approved: cleanTracks(p.approved, 40),
      rejected: cleanTracks(p.rejected, 40),
      seen: cleanTracks(p.seen, 80),
      albums: cleanList(p.albums, 30, 200),
    },
  };
}

function readBody(req, limit = 64_000) {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        fail(new UserError('Pedido demasiado grande.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { fail(new UserError('Pedido inválido.')); }
    });
    req.on('error', fail);
  });
}

function friendly(e) {
  if (e instanceof UserError) return e.message;
  if (e instanceof GeminiError) {
    if (e.status === 429) return 'La IA llegó a su límite gratuito por ahora. Probá de nuevo en un rato.';
    if (e.status === 400 && /api key/i.test(e.message)) return 'La API key de Gemini no es válida. Revisá el archivo .env.';
    if (e.status === 403) return 'La API key de Gemini no tiene permiso. Revisá el archivo .env.';
    if (e.status === 404) return `El modelo "${modelName()}" no existe. Cambiá GEMINI_MODEL en el archivo .env.`;
    return 'Algo falló al hablar con la IA. Probá de nuevo.';
  }
  if (/deezer/i.test(e.message)) return 'Deezer no respondió bien. Probá de nuevo en un momento.';
  return 'Algo salió mal. Probá de nuevo.';
}

// ---------- API ----------

async function api(req, res, url) {
  const path = url.pathname;

  if (req.method === 'GET' && path === '/api/health') {
    return sendJSON(res, 200, { ok: true, mode: hasKey() ? 'live' : 'demo', model: hasKey() ? modelName() : null });
  }

  if (req.method === 'GET' && path === '/api/search') {
    const q = cleanStr(url.searchParams.get('q'), 100);
    if (q.length < 2) return sendJSON(res, 200, { tracks: [] });
    try {
      return sendJSON(res, 200, { tracks: await deezer.searchRanked(q, 8) });
    } catch (e) {
      console.warn('[search]', e.message);
      return sendJSON(res, 502, { error: 'No se pudo buscar en el catálogo. Probá de nuevo.' });
    }
  }

  const m = path.match(/^\/api\/track\/(\d{1,15})$/);
  if (req.method === 'GET' && m) {
    try {
      return sendJSON(res, 200, { track: await deezer.getTrack(m[1]) });
    } catch {
      return sendJSON(res, 404, { error: 'Canción no encontrada.' });
    }
  }

  if (req.method === 'POST' && path === '/api/recommend') {
    let input;
    try {
      input = validate(await readBody(req));
    } catch (e) {
      return sendJSON(res, 400, { error: friendly(e) });
    }
    if (rateLimited(clientIp(req))) {
      return sendJSON(res, 429, { error: 'Hiciste muchas búsquedas seguidas. Esperá unos minutos y probá de nuevo.' });
    }

    // Respuesta en streaming: una línea JSON por evento (progreso, análisis, resultados)
    res.writeHead(200, {
      ...BASE_HEADERS,
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    let closed = false;
    res.on('close', () => { closed = true; });
    const emit = (ev) => { if (!closed) res.write(JSON.stringify(ev) + '\n'); };
    const ping = setInterval(() => emit({ type: 'ping' }), 15_000);
    const started = Date.now();
    try {
      await recommend(input, emit);
    } catch (e) {
      if (!(e instanceof UserError)) console.error('[recommend]', e);
      emit({ type: 'error', message: friendly(e) });
    } finally {
      clearInterval(ping);
      console.log(`[recommend] ${input.seeds.length} semillas · ${((Date.now() - started) / 1000).toFixed(1)} s`);
      res.end();
    }
    return;
  }

  return sendJSON(res, 404, { error: 'No encontrado.' });
}

// ---------- archivos estáticos ----------

async function serveStatic(req, res, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { p = '/'; }
  if (p.endsWith('/')) p += 'index.html';
  const file = resolve(PUBLIC, '.' + p);
  if (!file.startsWith(PUBLIC)) return sendJSON(res, 404, { error: 'No encontrado.' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404, { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('No encontrado');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJSON(res, 405, { error: 'Método no permitido.' });
    return await serveStatic(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJSON(res, 500, { error: 'Error interno.' });
    else res.end();
  }
});

server.listen(PORT, () => {
  console.log(`\n  eco está corriendo en http://localhost:${PORT}`);
  console.log(hasKey() ? `  IA: Gemini (${modelName()})\n` : '  Modo demo: no hay GEMINI_API_KEY en .env (los resultados son de ejemplo)\n');
});
