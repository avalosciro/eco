// Catálogo y fragmentos de audio de Deezer (API pública, sin clave).
// Límite de Deezer: ~50 pedidos cada 5 segundos por IP, por eso hay cola y reintentos.

const API = 'https://api.deezer.com';

// ---------- utilidades ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => {
      active--;
      next();
    });
  };
  return (fn) => new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    next();
  });
}

const limit = limiter(5);

class TTLCache {
  constructor(max, ttl) {
    this.max = max;
    this.ttl = ttl;
    this.map = new Map();
  }
  get(k) {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (Date.now() > e.exp) {
      this.map.delete(k);
      return undefined;
    }
    this.map.delete(k);
    this.map.set(k, e); // LRU: lo más usado queda al final
    return e.v;
  }
  set(k, v) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value);
    this.map.set(k, { v, exp: Date.now() + this.ttl });
  }
}

const jsonCache = new TTLCache(800, 10 * 60_000); // los links de preview vencen, 10 min es seguro
const audioCache = new TTLCache(120, 30 * 60_000);

async function getJSON(path) {
  const url = API + path;
  const hit = jsonCache.get(url);
  if (hit) return hit;
  return limit(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`Deezer respondió ${r.status}`);
      const j = await r.json();
      if (j?.error) {
        if (j.error.code === 4 && attempt < 2) { // cuota momentánea
          await sleep(1200 * (attempt + 1));
          continue;
        }
        const e = new Error(`Deezer: ${j.error.message || 'error'}`);
        e.code = j.error.code;
        throw e;
      }
      jsonCache.set(url, j);
      return j;
    }
    throw new Error('Deezer está saturado, probá en un momento.');
  });
}

// ---------- normalización para comparar títulos y artistas ----------

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')   // (feat. X), (Remastered), [Live]...
    .replace(/\s-\s.*$/, ' ')            // "Tema - Remastered 2011"
    .replace(/\b(feat|ft|featuring)\b.*$/, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function artistParts(a) {
  return String(a || '')
    .split(/\s*(?:,|&|\bx\b|\band\b|\by\b|\bfeat\.?|\bft\.?|\bwith\b)\s*/i)
    .map(norm)
    .filter((p) => p.length >= 2);
}

export function titleOk(wanted, got) {
  const a = norm(wanted);
  const b = norm(got);
  if (!a || !b) return false;
  if (a === b) return true;
  return Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a));
}

export function artistOk(wanted, got) {
  const d = norm(got);
  if (!d) return false;
  return artistParts(wanted).some((p) => p === d || (p.length >= 3 && (d.includes(p) || p.includes(d))));
}

export function trackKey(title, artist) {
  return `${norm(title)}|${artistParts(artist)[0] || norm(artist)}`;
}

// ---------- API ----------

export function mapTrack(t) {
  if (!t || !t.id) return null;
  return {
    id: t.id,
    title: t.title_short || t.title,
    artist: t.artist?.name || '',
    album: t.album?.title || '',
    cover: t.album?.cover_medium || t.album?.cover || '',
    coverBig: t.album?.cover_big || t.album?.cover_medium || '',
    preview: t.preview || '',
    link: t.link || `https://www.deezer.com/track/${t.id}`,
    duration: t.duration || 0,
    bpm: t.bpm || 0,
    rank: t.rank || 0,
    isrc: t.isrc || '',
  };
}

export async function search(q, max = 8) {
  const j = await getJSON(`/search?q=${encodeURIComponent(q)}&limit=${max}`);
  return (j.data || []).map(mapTrack).filter(Boolean);
}

const KARAOKE = /karaoke|originally performed|in the style of|made famous|tribute|cover\b|for babies|lullaby/i;

/** Búsqueda para el buscador de la página: Deezer ordena raro, así que reordenamos
 *  por cuántas palabras de lo escrito coinciden, y después por popularidad. */
export async function searchRanked(q, max = 8) {
  const list = await search(q, 25);
  const words = norm(q).split(' ').filter((w) => w.length >= 2);
  if (!words.length) return list.slice(0, max);
  const scored = list.map((t, i) => {
    const hay = norm(`${t.title} ${t.artist}`).split(' ');
    const ratio = words.filter((w) => hay.some((h) => h.startsWith(w))).length / words.length;
    let score = ratio + Math.log10(t.rank + 1) / 60 - i / 1000;
    if (KARAOKE.test(`${t.title} ${t.artist} ${t.album}`)) score -= 0.3;
    return { t, ratio, score };
  });
  // si hay coincidencias completas, sacamos las que coinciden en la mitad o menos
  const hasFull = scored.some((x) => x.ratio === 1);
  return scored
    .filter((x) => !hasFull || x.ratio > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((x) => x.t);
}

export async function getTrack(id) {
  const t = mapTrack(await getJSON(`/track/${encodeURIComponent(id)}`));
  if (!t) throw new Error('Canción no encontrada');
  return t;
}

/** Busca en el catálogo una canción que la IA propuso. Devuelve null si no existe. */
export async function findTrack(title, artist) {
  title = String(title || '').replace(/"/g, '').trim();
  artist = String(artist || '').replace(/"/g, '').trim();
  if (!title || !artist) return null;
  const mainArtist = String(artist).split(/,|&|\bfeat\.?|\bft\.?/i)[0].trim() || artist;
  const pick = (list) => list.find((t) => titleOk(title, t.title) && artistOk(artist, t.artist));

  const strict = await search(`artist:"${mainArtist}" track:"${title}"`, 10);
  const a = pick(strict);
  if (a) return a;
  const loose = await search(`${mainArtist} ${title}`, 10);
  return pick(loose) || null;
}

/** Busca un disco que la IA propuso. Devuelve null si no existe. */
export async function findAlbum(title, artist) {
  title = String(title || '').replace(/"/g, '').trim();
  artist = String(artist || '').replace(/"/g, '').trim();
  if (!title || !artist) return null;
  const pick = (list) => list.find((a) => titleOk(title, a.title) && artistOk(artist, a.artist?.name));
  const strict = await getJSON(`/search/album?q=${encodeURIComponent(`artist:"${artist}" album:"${title}"`)}&limit=10`);
  const a = pick(strict.data || []);
  if (a) return a;
  const loose = await getJSON(`/search/album?q=${encodeURIComponent(`${artist} ${title}`)}&limit=10`);
  return pick(loose.data || []) || null;
}

/** Detalle de un disco: año, UPC y lista de temas (con sus fragmentos). */
export async function getAlbum(id) {
  const j = await getJSON(`/album/${encodeURIComponent(id)}`);
  if (!j?.id) throw new Error('Disco no encontrado');
  return {
    id: j.id,
    title: j.title,
    artist: j.artist?.name || '',
    cover: j.cover_medium || '',
    coverBig: j.cover_big || j.cover_medium || '',
    link: j.link || `https://www.deezer.com/album/${j.id}`,
    year: String(j.release_date || '').slice(0, 4),
    upc: j.upc || '',
    type: j.record_type || 'album',
    nbTracks: j.nb_tracks || 0,
    tracks: (j.tracks?.data || []).map((t) => ({ ...mapTrack(t), album: j.title, cover: j.cover_medium, coverBig: j.cover_big })).filter((t) => t.id),
  };
}

/** Descarga el fragmento de 30 s (o sus primeros maxBytes). Solo desde el CDN de Deezer. */
export async function fetchAudio(url, maxBytes) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !/(^|\.)(dzcdn\.net|deezer\.com)$/.test(u.hostname)) {
    throw new Error('Origen de audio no permitido');
  }
  const key = `${u.pathname}#${maxBytes}`;
  const hit = audioCache.get(key);
  if (hit) return hit;

  const r = await fetch(u, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok || !r.body) throw new Error(`No se pudo bajar el fragmento (${r.status})`);
  const reader = r.body.getReader();
  const chunks = [];
  let n = 0;
  while (n < maxBytes) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
  }
  reader.cancel().catch(() => {});
  const buf = Buffer.concat(chunks).subarray(0, maxBytes);
  if (buf.length < 20_000) throw new Error('Fragmento vacío');
  audioCache.set(key, buf);
  return buf;
}
