// Links a Spotify: encuentra en Spotify la misma canción (o disco) que eco sacó de Deezer,
// para que la persona la abra y la guarde en sus likes con un toque.
// No conecta cuentas: usa solo el catálogo, con la clave de la app (SPOTIFY_CLIENT_ID y
// SPOTIFY_CLIENT_SECRET en .env). Sin clave, devuelve null y la página usa un link de búsqueda.

import { titleOk, artistOk } from './deezer.js';

const API = 'https://api.spotify.com/v1';

export const hasSpotify = () => Boolean(process.env.SPOTIFY_CLIENT_ID?.trim() && process.env.SPOTIFY_CLIENT_SECRET?.trim());

// ---------- token de la app (dura 1 hora) ----------

let token = null;
let tokenExp = 0;
let tokenP = null;
let blockedUntil = 0; // si Spotify corta la cuota o rechaza la clave, se deja de pedir por un rato

async function getToken() {
  if (token && Date.now() < tokenExp - 60_000) return token;
  tokenP ??= (async () => {
    const basic = Buffer.from(`${process.env.SPOTIFY_CLIENT_ID.trim()}:${process.env.SPOTIFY_CLIENT_SECRET.trim()}`).toString('base64');
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(8_000),
    });
    if (!r.ok) {
      if (r.status === 400 || r.status === 401) blockedUntil = Date.now() + 10 * 60_000;
      throw new Error(`Spotify: token ${r.status}`);
    }
    const j = await r.json();
    token = j.access_token;
    tokenExp = Date.now() + (j.expires_in || 3600) * 1000;
    return token;
  })().finally(() => { tokenP = null; });
  return tokenP;
}

// ---------- pedidos, de a pocos ----------

let active = 0;
const queue = [];
function limited(fn) {
  return new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    pump();
  });
}
function pump() {
  if (active >= 4 || !queue.length) return;
  active++;
  const { fn, resolve, reject } = queue.shift();
  fn().then(resolve, reject).finally(() => {
    active--;
    pump();
  });
}

async function get(path) {
  return limited(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() < blockedUntil) throw new Error('Spotify: en pausa');
      const r = await fetch(API + path, {
        headers: { authorization: `Bearer ${await getToken()}` },
        signal: AbortSignal.timeout(8_000),
      });
      if (r.ok) return r.json();
      if (r.status === 401) { token = null; continue; }
      if (r.status === 429) {
        const body = await r.json().catch(() => ({}));
        const wait = Number(r.headers.get('retry-after')) || 5;
        // "QUOTA_EXCEEDED": se acabó la cuota de la app, no tiene sentido reintentar
        if (body?.error?.reason === 'QUOTA_EXCEEDED' || wait > 5) {
          blockedUntil = Date.now() + Math.max(wait, 60) * 1000;
          throw new Error('Spotify: sin cuota');
        }
        await new Promise((ok) => setTimeout(ok, wait * 1000));
        continue;
      }
      throw new Error(`Spotify respondió ${r.status}`);
    }
    throw new Error('Spotify: sin respuesta');
  });
}

const search = (q, type) => get(`/search?type=${type}&limit=5&q=${encodeURIComponent(q)}`);
const quoted = (s) => String(s || '').replace(/"/g, '').trim();

// ---------- canciones y discos ----------

const cache = new Map(); // clave → url o null (también se recuerda que no está)
const remember = (k, v) => {
  if (cache.size > 3000) cache.delete(cache.keys().next().value);
  cache.set(k, v);
  return v;
};

/** Link a la misma canción en Spotify: primero por ISRC (exacto), después por título y artista. */
export async function trackUrl({ isrc, title, artist }) {
  if (!hasSpotify() || !title) return null;
  const key = `t|${isrc || ''}|${title}|${artist}`;
  if (cache.has(key)) return cache.get(key);
  try {
    if (isrc) {
      const j = await search(`isrc:${isrc}`, 'track');
      const hit = j.tracks?.items?.find((t) => titleOk(title, t.name)) || j.tracks?.items?.[0];
      if (hit) return remember(key, hit.external_urls?.spotify || null);
    }
    const main = String(artist).split(/,|&|\bfeat\.?|\bft\.?/i)[0].trim();
    const j = await search(`track:"${quoted(title)}" artist:"${quoted(main)}"`, 'track');
    const hit = j.tracks?.items?.find((t) => titleOk(title, t.name) && t.artists?.some((a) => artistOk(artist, a.name)));
    return remember(key, hit?.external_urls?.spotify || null);
  } catch (e) {
    console.warn('[spotify]', e.message);
    return null; // sin guardar en caché: puede andar en la próxima ronda
  }
}

/** Link a un disco en Spotify, por UPC (exacto) o por título y artista. */
export async function albumUrl({ upc, title, artist }) {
  if (!hasSpotify() || !title) return null;
  const key = `a|${upc || ''}|${title}|${artist}`;
  if (cache.has(key)) return cache.get(key);
  try {
    if (upc) {
      const j = await search(`upc:${upc}`, 'album');
      const hit = j.albums?.items?.[0];
      if (hit) return remember(key, hit.external_urls?.spotify || null);
    }
    const j = await search(`album:"${quoted(title)}" artist:"${quoted(artist)}"`, 'album');
    const hit = j.albums?.items?.find((a) => titleOk(title, a.name) && a.artists?.some((x) => artistOk(artist, x.name)));
    return remember(key, hit?.external_urls?.spotify || null);
  } catch (e) {
    console.warn('[spotify]', e.message);
    return null;
  }
}
