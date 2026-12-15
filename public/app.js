// ───────── eco · lógica de la página ─────────

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAX_SEEDS = 5;

const I = {
  play: '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.6v12.8c0 .8.9 1.3 1.6.8l10-6.4c.6-.4.6-1.3 0-1.7l-10-6.4C8.9 4.3 8 4.8 8 5.6z" fill="currentColor"/></svg>',
  pause: '<svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-9.8A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 7 2.8C19 15.6 12 20 12 20z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  ext: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7h8v8M17 7L7 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  spotify: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7.6 9.7c3-1 6.5-.8 9 .8M8.2 12.7c2.4-.8 5.2-.6 7.3.7M8.8 15.5c1.9-.6 3.9-.4 5.5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};

const QUICK = ['Más tranquilo', 'Con más energía', 'Más minimalista', 'Más oscuro', 'Más luminoso', 'Menos conocido', 'Más instrumental', 'Con más voz'];

// ───────── estado (se guarda en el navegador) ─────────

const KEY = 'eco:v1';
const MAX_ROUNDS = 30;
// profile: lo que guía la próxima ronda (vuelve atrás con el recorrido).
// saved: las canciones que te gustaron, de cualquier ronda (no vuelve atrás).
const blankProfile = () => ({ likes: [], dislikes: [], notes: [], approved: [], rejected: [], seen: [], albums: [] });
const blankState = () => ({
  seeds: [], note: '', profile: blankProfile(), saved: [],
  rounds: [], current: null,
  analysis: null, tracks: [], album: null, branch: null, audioNote: null,
});

let state = blankState();
try {
  const stored = JSON.parse(localStorage.getItem(KEY));
  if (stored && Array.isArray(stored.seeds)) {
    state = { ...blankState(), ...stored, profile: { ...blankProfile(), ...stored.profile } };
    if (!Array.isArray(stored.saved)) state.saved = [...state.profile.approved]; // versión anterior
  }
} catch {}

const clone = (x) => JSON.parse(JSON.stringify(x));
const roundById = (id) => state.rounds.find((r) => r.id === id);

// Lo que define hacia dónde va la próxima ronda
const steering = () => {
  const p = state.profile;
  return clone({ seeds: state.seeds, note: state.note, likes: p.likes, dislikes: p.dislikes, notes: p.notes, approved: p.approved, rejected: p.rejected });
};

const save = () => {
  // la ronda que estás viendo recuerda cómo la dejaste
  const r = roundById(state.current);
  if (r) r.after = steering();
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // sin lugar: se olvidan las rondas más viejas
    if (state.rounds.length > 5) {
      state.rounds = state.rounds.slice(-Math.floor(state.rounds.length / 2));
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
    }
  }
};

// Versión anterior, sin recorrido: la búsqueda que había pasa a ser la ronda 1
if (!state.rounds.length && state.tracks?.length) {
  state.rounds.push({ id: 'r1', parent: null, n: 1, at: Date.now(), input: steering(), analysis: state.analysis, tracks: state.tracks, album: state.album, audioNote: state.audioNote });
  state.current = 'r1';
}

const mini = (t) => ({ id: t.id, title: t.title, artist: t.artist, cover: t.cover, preview: t.preview, link: t.link, ...(t.spotify && { spotify: t.spotify }), ...(t.typed && { typed: true }) });
// Link exacto si el servidor lo encontró; si no, la búsqueda de ese tema en Spotify
const spotifyHref = (t) => t.spotify || `https://open.spotify.com/search/${encodeURIComponent(`${t.title} ${t.artist}`.trim())}`;
const slim = (t) => ({ id: t.id, title: t.title, artist: t.artist });
const simplify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const hasId = (list, id) => list.some((t) => String(t.id) === String(id));
const without = (list, id) => list.filter((t) => String(t.id) !== String(id));

// ───────── avisos ─────────

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

// ───────── reproductor de fragmentos ─────────

const audio = new Audio();
audio.preload = 'none';
let current = null;
const refreshed = new Set();

function syncPlayButtons() {
  $$('[data-play]:not([data-seek])').forEach((b) => {
    const on = b.dataset.play === current && !audio.paused;
    b.classList.toggle('is-playing', on);
    b.setAttribute('aria-label', on ? 'Pausar' : 'Escuchar fragmento');
  });
}

async function freshPreview(id) {
  const r = await fetch(`/api/track/${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error('sin preview');
  return (await r.json()).track?.preview;
}

// Segundo del fragmento donde arrancar (el momento que describe la IA)
let startAt = 0;
let lastAt = 0;
audio.addEventListener('loadedmetadata', () => {
  if (startAt > 0 && audio.duration > startAt + 2) audio.currentTime = startAt;
  startAt = 0;
});

/** seek: true para ir al momento aunque ya esté sonando (el botón del segundo, no el de play/pausa) */
async function play(id, url, at = 0, seek = false) {
  id = String(id);
  if (current === id && !audio.paused && !seek) return audio.pause();
  if (current !== id) {
    current = id;
    $$('[data-prog]').forEach((el) => (el.style.width = '0'));
    if (!url) {
      try { url = await freshPreview(id); } catch {}
      if (!url) return toast('Esta canción no tiene fragmento disponible.');
    }
    startAt = lastAt = at;
    audio.src = url;
  } else if (seek && audio.readyState > 0) {
    audio.currentTime = at;
  }
  try {
    await audio.play();
  } catch (e) {
    if (e.name === 'NotAllowedError') toast('Tocá de nuevo para reproducir.');
  }
}

// Los links de Deezer vencen: si falla, pedimos uno nuevo una vez.
audio.addEventListener('error', async () => {
  const id = current;
  if (!id || !audio.src) return;
  if (refreshed.has(id)) return toast('No se pudo reproducir el fragmento.');
  refreshed.add(id);
  try {
    const url = await freshPreview(id);
    if (current !== id || !url) return;
    startAt = lastAt;
    audio.src = url;
    await audio.play();
  } catch {
    toast('No se pudo reproducir el fragmento.');
  }
});
['play', 'pause', 'ended'].forEach((ev) => audio.addEventListener(ev, syncPlayButtons));
audio.addEventListener('timeupdate', () => {
  if (!audio.duration) return;
  const pct = `${(audio.currentTime / audio.duration) * 100}%`;
  $$(`[data-prog="${CSS.escape(current)}"]`).forEach((el) => (el.style.width = pct));
});

// ───────── buscador ─────────

const q = $('#q');
const sug = $('#suggest');
let sugItems = [];
let sugIdx = -1;
let sugTimer;
let sugCtrl;

function closeSug() {
  sug.hidden = true;
  q.setAttribute('aria-expanded', 'false');
  sugIdx = -1;
}

function renderSug(message) {
  if (message) {
    sug.innerHTML = `<li class="msg">${esc(message)}</li>`;
  } else {
    sug.innerHTML = sugItems
      .map((t, i) => {
        if (t.typed) {
          return `<li role="option" id="opt-${i}" data-i="${i}" aria-selected="${i === sugIdx}" class="typed">
            <span class="typed-ico">Aa</span>
            <div class="t-meta"><div class="t-title">¿No está? Agregar “${esc(t.title)}”</div><div class="t-artist">La IA la analiza por lo que sabe, sin escuchar el audio</div></div>
          </li>`;
        }
        const added = hasId(state.seeds, t.id);
        return `<li role="option" id="opt-${i}" data-i="${i}" aria-selected="${i === sugIdx}">
          <img src="${esc(t.cover)}" alt="" loading="lazy">
          <div class="t-meta"><div class="t-title">${esc(t.title)}</div><div class="t-artist">${esc(t.artist)}</div></div>
          ${added ? '<span class="tag">agregada</span>' : ''}
        </li>`;
      })
      .join('');
  }
  sug.hidden = false;
  q.setAttribute('aria-expanded', 'true');
  q.setAttribute('aria-activedescendant', sugIdx >= 0 ? `opt-${sugIdx}` : '');
}

async function doSuggest(text) {
  sugCtrl?.abort();
  sugCtrl = new AbortController();
  try {
    const r = await fetch(`/api/search?q=${encodeURIComponent(text)}`, { signal: sugCtrl.signal });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Error al buscar');
    sugItems = j.tracks || [];
    // opción para escribirla a mano si no está en el catálogo:
    // va primera si ningún resultado tiene todas las palabras que escribiste
    if (text.length >= 3) {
      const typed = { typed: true, id: `txt:${text.toLowerCase()}`, title: text, artist: '' };
      const words = simplify(text).split(' ').filter((w) => w.length >= 2);
      const full = sugItems.some((t) => {
        const hay = simplify(`${t.title} ${t.artist}`).split(' ');
        return words.every((w) => hay.some((h) => h.startsWith(w)));
      });
      if (full) sugItems.push(typed);
      else sugItems.unshift(typed);
    }
    sugIdx = -1;
    if (q.value.trim().length < 2) return closeSug();
    renderSug(sugItems.length ? null : 'No encontré nada con ese nombre.');
  } catch (e) {
    if (e.name !== 'AbortError') renderSug(e.message);
  }
}

q.addEventListener('input', () => {
  clearTimeout(sugTimer);
  const v = q.value.trim();
  if (v.length < 2) {
    sugCtrl?.abort();
    return closeSug();
  }
  sugTimer = setTimeout(() => doSuggest(v), 260);
});

q.addEventListener('keydown', (e) => {
  if (sug.hidden || !sugItems.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sugIdx = (sugIdx + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
    renderSug();
    $(`#opt-${sugIdx}`)?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    addSeed(sugItems[Math.max(sugIdx, 0)]);
  } else if (e.key === 'Escape') {
    closeSug();
  }
});

sug.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-i]');
  if (!li) return;
  e.preventDefault();
  addSeed(sugItems[Number(li.dataset.i)]);
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search')) closeSug();
});

// ───────── semillas ─────────

function addSeed(t) {
  if (!t) return;
  if (hasId(state.seeds, t.id)) return toast('Esa canción ya está en tu lista.');
  if (state.seeds.length >= MAX_SEEDS) return toast(`Podés agregar hasta ${MAX_SEEDS} canciones.`);
  state.seeds.push(mini(t));
  q.value = '';
  closeSug();
  renderSeeds(t.id);
  save();
  q.focus();
}

function seedRow(t, extra = '', isNew = false) {
  const cover = t.typed
    ? '<div class="cover-sm typed-ico">Aa</div>'
    : `<div class="cover-sm"><img src="${esc(t.cover)}" alt="" loading="lazy">
        <button class="play-sm" data-play="${esc(t.id)}" data-src="${esc(t.preview)}" aria-label="Escuchar fragmento">${I.play}${I.pause}</button>
      </div>`;
  return `<li class="seed${isNew ? ' is-new' : ''}">
    ${cover}
    <div class="t-meta"><div class="t-title">${esc(t.title)}</div><div class="t-artist">${t.typed ? 'Escrita a mano · sin audio' : esc(t.artist)}</div></div>
    ${extra}
  </li>`;
}

function renderSeeds(newId) {
  $('#seeds').innerHTML = state.seeds
    .map((t) =>
      seedRow(t, `<button class="icon-btn" data-remove-seed="${esc(t.id)}" aria-label="Quitar ${esc(t.title)}">${I.x}</button>`, String(t.id) === String(newId)),
    )
    .join('');
  $('#seeds-empty').hidden = state.seeds.length > 0;
  $('#seed-count').textContent = `${state.seeds.length}/${MAX_SEEDS}`;
  $('#go').disabled = running || !state.seeds.length;
  syncPlayButtons();
}

// ───────── pedir recomendaciones ─────────

let running = false;
const STAGES = ['listen', 'think', 'verify', 'compare'];

function setStage(stage, detail) {
  const idx = STAGES.indexOf(stage);
  $$('#progress li').forEach((li, i) => {
    li.classList.toggle('done', i < idx || stage === 'all');
    li.classList.toggle('active', i === idx);
  });
  if (stage === 'compare') $('#progress .detail').textContent = detail || '';
}

function setBusy(on) {
  running = on;
  $('#go').disabled = on || !state.seeds.length;
  $('#again').disabled = on;
  $('#go').classList.toggle('is-loading', on);
  $('#again').classList.toggle('is-loading', on);
}

function showError(msg) {
  const el = $('#error');
  el.textContent = msg;
  el.hidden = false;
}

async function readStream(body, onEvent) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
  if (buf.trim()) onEvent(JSON.parse(buf));
}

async function run() {
  if (running || !state.seeds.length) return;
  setBusy(true);
  state.note = $('#note').value.trim();
  save();

  $('#results').hidden = false;
  $('#error').hidden = true;
  $('#progress .detail').textContent = '';
  $('#progress').hidden = false;
  setStage('listen');
  $('#grid').classList.add('stale');
  requestAnimationFrame(() => $('#progress').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' }));

  const p = state.profile;
  const payload = {
    seeds: state.seeds.map((s) => (s.typed ? { title: s.title } : s.id)),
    note: state.note,
    profile: {
      likes: p.likes,
      dislikes: p.dislikes,
      notes: p.notes,
      approved: p.approved.map(slim),
      rejected: p.rejected.map(slim),
      seen: p.seen.slice(-80),
      albums: p.albums.slice(-30),
    },
  };

  // la nueva ronda cuelga de la que estás viendo: si volviste atrás, se abre un camino nuevo
  const parentId = state.current;
  const input = steering();
  let round = null;

  let done = false;
  let shown = false;
  state.listening = false;
  try {
    const res = await fetch('/api/recommend', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.body) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.error || 'No se pudo conectar con el servidor.');
    }
    await readStream(res.body, (ev) => {
      if (ev.type === 'mode') $('#demo-banner').hidden = !ev.demo;
      else if (ev.type === 'stage') setStage(ev.stage, ev.detail);
      else if (ev.type === 'analysis') {
        state.analysis = ev.data;
        renderDNA();
      } else if (ev.type === 'results') {
        const partial = Boolean(ev.data.partial);
        const first = !shown;
        shown = true;
        done = !partial;
        state.tracks = ev.data.tracks || [];
        state.album = ev.data.album || null;
        state.audioNote = partial ? null : ev.data.note || null;
        state.listening = partial;
        if (first) {
          state.branch = null;
          round = addRound(parentId, input);
        }
        Object.assign(round, { analysis: state.analysis, tracks: state.tracks, album: state.album, audioNote: state.audioNote });
        const seenIds = new Set(state.profile.seen.map((t) => String(t.id)));
        state.tracks.forEach((t) => !seenIds.has(String(t.id)) && state.profile.seen.push(slim(t)));
        state.profile.seen = state.profile.seen.slice(-120);
        if (state.album) {
          const k = `${state.album.title} — ${state.album.artist}`;
          if (!state.profile.albums.includes(k)) state.profile.albums = [...state.profile.albums, k].slice(-30);
        }
        save();
        renderJourney();
        if (!partial) setStage('all');
        $('#grid').classList.remove('stale');
        renderRecs();
        $('#refine').hidden = false;
        renderProfile();
        if (first) {
          setTimeout(() => {
            $('#progress').hidden = true;
            $('#recs').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
          }, 500);
        }
      } else if (ev.type === 'error') {
        throw new Error(ev.message);
      }
    });
    if (!done) throw new Error('La respuesta se cortó antes de terminar. Probá de nuevo.');
  } catch (e) {
    $('#progress').hidden = true;
    showError(e.message || 'Algo salió mal. Probá de nuevo.');
    // si falló antes de mostrar canciones, se vuelve a ver la ronda en la que estabas
    if (!round) {
      state.analysis = roundById(state.current)?.analysis ?? state.analysis;
      renderDNA();
    }
  } finally {
    setBusy(false);
    $('#grid').classList.remove('stale');
    if (state.listening) {
      state.listening = false;
      renderRecs();
    }
  }
}

// ───────── recorrido: cada ronda es un punto del mapa ─────────

function addRound(parent, input) {
  const n = state.rounds.reduce((m, r) => Math.max(m, r.n), 0) + 1;
  const r = { id: `r${n}-${Date.now().toString(36)}`, parent: parent || null, n, at: Date.now(), input, analysis: null, tracks: [], album: null, audioNote: null };
  state.rounds.push(r);
  state.rounds = state.rounds.slice(-MAX_ROUNDS); // las más viejas se olvidan; sus hijas quedan como inicio
  state.current = r.id;
  return r;
}

const childrenOf = (id) => state.rounds.filter((r) => r.parent === id).sort((a, b) => a.n - b.n);
const uniqBy = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];

// Volver a una ronda.
// Si ya habías seguido desde ella, vuelve como la viste: con tus me gusta en esas canciones y esos rasgos,
// pero sin los ajustes que la llevaron al rumbo siguiente. Si no, vuelve exactamente como la dejaste.
function goToRound(id) {
  const r = roundById(id);
  if (!r || running || id === state.current) return;
  save(); // la ronda que dejás recuerda cómo estaba
  const after = r.after || r.input;
  let s = after;
  if (childrenOf(id).length) {
    const trackIds = new Set(r.tracks.map((t) => String(t.id)));
    const hilo = new Set(r.analysis?.hilo || []);
    const onThis = (list) => list.filter((t) => trackIds.has(String(t.id)));
    const onTraits = (list) => list.filter((t) => hilo.has(t));
    s = {
      ...r.input,
      likes: [...new Set([...r.input.likes, ...onTraits(after.likes)])],
      dislikes: [...new Set([...r.input.dislikes, ...onTraits(after.dislikes)])],
      approved: uniqBy([...r.input.approved, ...onThis(after.approved)], (t) => String(t.id)),
      rejected: uniqBy([...r.input.rejected, ...onThis(after.rejected)], (t) => String(t.id)),
    };
  }
  s = clone(s);
  state.current = id;
  state.seeds = s.seeds;
  state.note = s.note;
  Object.assign(state.profile, { likes: s.likes, dislikes: s.dislikes, notes: s.notes, approved: s.approved, rejected: s.rejected });
  Object.assign(state, { analysis: r.analysis, tracks: r.tracks, album: r.album, audioNote: r.audioNote, branch: null, listening: false });
  save();

  $('#note').value = state.note || '';
  $('#error').hidden = true;
  renderSeeds();
  renderDNA();
  renderRecs();
  renderProfile();
  renderJourney();
  toast(childrenOf(id).length ? `Volviste a la ronda ${r.n}. Si afinás desde acá, se abre un camino nuevo.` : `Estás en la ronda ${r.n}.`);
}

// Qué cambió para llegar a esta ronda (lo que marca el rumbo)
function roundChange(r) {
  const prev = roundById(r.parent)?.input;
  if (!prev) {
    const first = r.input.seeds[0];
    return first ? `Desde “${first.title}”${r.input.seeds.length > 1 ? ` +${r.input.seeds.length - 1}` : ''}` : 'Inicio';
  }
  const added = (a, b) => a.filter((x) => !b.includes(x));
  const ids = (l) => l.map((t) => String(t.id));
  const parts = [
    ...added(r.input.notes, prev.notes),
    ...added(r.input.likes, prev.likes),
    ...added(r.input.dislikes, prev.dislikes).map((x) => `sin ${x.charAt(0).toLowerCase()}${x.slice(1)}`),
    ...r.input.seeds.filter((t) => !ids(prev.seeds).includes(String(t.id))).map((t) => `base: ${t.title}`),
  ];
  if (!parts.length) return added(ids(r.input.approved), ids(prev.approved)).length ? 'Siguiendo tus me gusta' : 'Otra tanda';
  return parts[0] + (parts.length > 1 ? ` +${parts.length - 1}` : '');
}

// Ubica cada ronda: a la derecha de la que salió; los caminos nuevos, una fila más abajo
function layoutRounds() {
  const ids = new Set(state.rounds.map((r) => r.id));
  const roots = state.rounds.filter((r) => !ids.has(r.parent)).sort((a, b) => a.n - b.n);
  const pos = new Map();
  let row = 0;
  let maxCol = 0;
  const visit = (r, col) => {
    pos.set(r.id, { col, row });
    maxCol = Math.max(maxCol, col);
    const kids = childrenOf(r.id);
    if (!kids.length) row++;
    kids.forEach((k) => visit(k, col + 1));
  };
  roots.forEach((r) => visit(r, 0));
  return { pos, cols: maxCol + 1, rows: row };
}

const NODE_W = 256; // ancho para que el nombre de la ronda entre en dos líneas sin cortarse
const NODE_H = 112;
const GAP_X = 40;
const GAP_Y = 16;

function renderJourney() {
  const box = $('#journey');
  box.hidden = state.rounds.length < 2;
  renderFromRound();
  if (box.hidden) return;

  const { pos, cols, rows } = layoutRounds();
  const W = cols * NODE_W + (cols - 1) * GAP_X;
  const H = rows * NODE_H + (rows - 1) * GAP_Y;
  const at = (id) => {
    const p = pos.get(id);
    return { x: p.col * (NODE_W + GAP_X), y: p.row * (NODE_H + GAP_Y) };
  };

  // el camino desde el inicio hasta la ronda que estás viendo
  const path = new Set();
  for (let r = roundById(state.current); r; r = roundById(r.parent)) path.add(r.id);

  const edges = state.rounds
    .filter((r) => pos.has(r.parent))
    .map((r) => {
      const a = at(r.parent);
      const b = at(r.id);
      const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
      const mid = (x1 + x2) / 2;
      return `<path class="${path.has(r.id) ? 'on' : ''}" d="M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}"/>`;
    })
    .join('');

  const nodes = state.rounds
    .map((r) => {
      const { x, y } = at(r.id);
      const ramas = r.analysis?.ramas || [];
      const title = ramas[0]?.nombre || 'Recomendaciones';
      const likes = (r.after || r.input).approved.filter((t) => r.tracks.some((x) => String(x.id) === String(t.id))).length;
      const covers = r.tracks.slice(0, 3).map((t) => `<img src="${esc(t.cover)}" alt="" loading="lazy">`).join('');
      const isCurrent = r.id === state.current;
      const change = roundChange(r);
      return `<button class="jnode${isCurrent ? ' is-current' : ''}${path.has(r.id) ? ' on-path' : ''}" data-round="${esc(r.id)}"
          style="left:${x}px;top:${y}px" ${isCurrent ? 'aria-current="step"' : ''}
          aria-label="Ronda ${r.n}: ${esc(title)}. ${esc(change)}${likes ? `. ${likes} me gusta` : ''}">
        <span class="jcovers">${covers}</span>
        <span class="jtext">
          <span class="jn">Ronda ${r.n}${likes ? ` <i>${I.heart}${likes}</i>` : ''}</span>
          <b>${esc(title)}</b>
          <span class="jchange" title="${esc(change)}">${esc(change)}</span>
        </span>
      </button>`;
    })
    .join('');

  const map = $('#journey-map');
  map.style.width = `${W}px`;
  map.style.height = `${H}px`;
  map.innerHTML = `<svg class="jedges" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${edges}</svg>${nodes}`;

  // que la ronda actual quede a la vista sin mover la página
  const cur = $('.jnode.is-current', map);
  const scroller = $('#journey-scroll');
  if (cur) scroller.scrollLeft = Math.max(0, cur.offsetLeft - (scroller.clientWidth - NODE_W) / 2);
}

function renderFromRound() {
  const r = roundById(state.current);
  const el = $('#from-round');
  const branching = r && childrenOf(r.id).length > 0;
  el.hidden = !branching;
  if (branching) el.textContent = `Estás en la ronda ${r.n}. Si afinás desde acá, se abre un camino nuevo en tu recorrido.`;
}

// ───────── lo que tienen en común ─────────

const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

const traitState = (t) => (state.profile.likes.includes(t) ? 'like' : state.profile.dislikes.includes(t) ? 'dislike' : 'none');

function renderDNA() {
  const a = state.analysis;
  $('#dna').hidden = !a;
  if (!a) return;
  $('#traits').innerHTML = a.hilo
    .map((t, i) => {
      const st = traitState(t);
      return `<button class="trait" style="--i:${i}" data-trait="${esc(t)}" data-state="${st}" aria-pressed="${st !== 'none'}">${st === 'dislike' ? I.x : I.heart}<span>${esc(cap(t))}</span></button>`;
    })
    .join('');
  $('#per-seed').innerHTML = a.analisis
    .map((s) => `<article class="card seed-an">
        <h4>${esc(s.title)}${s.artist ? ` <span>· ${esc(s.artist)}</span>` : ''}</h4>
        <p>${esc(s.resumen)}</p>
        <ul>${s.rasgos.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      </article>`)
    .join('');
}

function cycleTrait(t) {
  const p = state.profile;
  const st = traitState(t);
  p.likes = p.likes.filter((x) => x !== t);
  p.dislikes = p.dislikes.filter((x) => x !== t);
  if (st === 'none') p.likes.push(t);
  else if (st === 'like') p.dislikes.push(t);
  save();
  const btn = $$('.trait').find((b) => b.dataset.trait === t);
  if (btn) {
    const ns = traitState(t);
    btn.dataset.state = ns;
    btn.setAttribute('aria-pressed', ns !== 'none');
    btn.querySelector('svg').outerHTML = ns === 'dislike' ? I.x : I.heart;
  }
  renderProfile();
}

// ───────── resultados ─────────

// escalonado irregular: rápido al principio, se va frenando
const STAGGER = [0, 50, 90, 125, 155, 180, 200, 220, 235, 250, 262, 274];

const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

// Lo que la IA escuchó en el fragmento, con un botón que lo hace sonar desde ese segundo.
// Si todavía no lo escuchó (o no pudo), se muestra la idea con la que la propuso, avisando.
function whyBlock(t) {
  const playAt = t.heard && t.moment
    ? `<button class="moment" data-play="${esc(t.id)}" data-src="${esc(t.preview)}" data-at="${t.moment}" data-seek
         aria-label="Escuchar el fragmento desde el segundo ${t.moment}" title="Escuchar desde acá">${I.play}${clock(t.moment)}</button>`
    : '';
  const text = t.heard || t.why || t.idea || '';
  const unheard = !t.heard && !t.why && !state.listening;
  const status = playAt || unheard
    ? `<div class="rec-status">${playAt}${unheard ? '<span class="why-tag">Sin escuchar el fragmento</span>' : ''}</div>`
    : '';
  return `${status}${text ? `<p class="rec-why">${esc(text)}</p>` : ''}
    ${t.beyond ? `<p class="rec-beyond"><b>En el tema entero:</b> ${esc(t.beyond)}</p>` : ''}`;
}

function card(t, i) {
  const liked = hasId(state.profile.approved, t.id);
  const rejected = hasId(state.profile.rejected, t.id);
  return `<article class="card rec reveal ${liked ? 'is-liked' : ''} ${rejected ? 'is-rejected' : ''}" style="--d:${STAGGER[Math.min(i, STAGGER.length - 1)]}ms" data-id="${esc(t.id)}">
    <div class="cover">
      <img src="${esc(t.coverBig || t.cover)}" alt="" loading="lazy">
      <button class="play" data-play="${esc(t.id)}" data-src="${esc(t.preview)}" data-at="${t.heard && t.moment ? t.moment : 0}" aria-label="Escuchar fragmento">${I.play}${I.pause}</button>
      <div class="prog"><span data-prog="${esc(t.id)}"></span></div>
    </div>
    <div class="rec-body">
      <div class="rec-top">
        <div class="t-meta"><h3 class="rec-title">${esc(t.title)}</h3><p class="rec-artist">${esc(t.artist)}</p></div>
        ${t.score != null ? `<span class="match" title="Qué tan parecido suena, según la IA">${t.score}%</span>` : ''}
      </div>
      <div class="rec-detail">${whyBlock(t)}</div>
      <div class="rec-foot">
        <p class="rec-listen">Entera en
          <a href="${esc(spotifyHref(t))}" target="_blank" rel="noopener">Spotify${I.ext}</a>
          <a href="${esc(t.link)}" target="_blank" rel="noopener">Deezer${I.ext}</a>
        </p>
        <div class="rec-actions">
          <button class="fb up" data-fb="up" aria-pressed="${liked}">${I.heart}<span>Me gusta</span></button>
          <button class="fb down" data-fb="down" aria-pressed="${rejected}">${I.x}<span>No</span></button>
        </div>
      </div>
    </div>
  </article>`;
}

function renderRecs() {
  const tracks = state.tracks || [];
  $('#recs').hidden = !tracks.length;
  if (!tracks.length) return;

  const ramas = (state.analysis?.ramas || []).filter((r) => tracks.some((t) => t.branch === r.id));
  if (!ramas.some((r) => r.id === state.branch)) state.branch = ramas[0]?.id ?? null;
  const multi = ramas.length > 1;

  const tabs = $('#branches');
  tabs.hidden = !multi;
  tabs.innerHTML = ramas
    .map((r) => `<button class="tab" role="tab" data-branch="${esc(r.id)}" aria-selected="${r.id === state.branch}">${esc(r.nombre)}</button>`)
    .join('');
  $('#branch-desc').textContent = ramas.find((r) => r.id === state.branch)?.descripcion || '';

  const note = $('#audio-note');
  note.hidden = !state.audioNote && !state.listening;
  note.classList.toggle('listening', Boolean(state.listening));
  note.textContent = state.listening
    ? 'Ya las podés escuchar. La IA está escuchando el audio para ordenarlas por parecido: en un rato se actualizan.'
    : state.audioNote || '';

  const shown = multi ? tracks.filter((t) => t.branch === state.branch) : tracks;
  $('#grid').innerHTML = shown.map(card).join('');
  observe($('#grid'));
  renderAlbum();
  syncPlayButtons();
}

// Un disco por ronda, para escuchar entero
function renderAlbum() {
  const a = state.album;
  const el = $('#album');
  el.hidden = !a;
  if (!a) return;
  const s = a.start;
  const kind = a.type === 'ep' ? 'EP' : '';
  const meta = [a.artist, a.year, kind, a.nbTracks ? `${a.nbTracks} ${a.nbTracks === 1 ? 'tema' : 'temas'}` : ''].filter(Boolean);
  el.innerHTML = `
    <div class="album-cover"><img src="${esc(a.coverBig || a.cover)}" alt="" loading="lazy"></div>
    <div class="album-body">
      <p class="album-eyebrow">El disco de esta ronda · para escuchar entero</p>
      <h3 class="album-title">${esc(a.title)}</h3>
      <p class="album-meta">${esc(meta.join(' · '))}</p>
      ${a.why ? `<p class="album-why">${esc(a.why)}</p>` : ''}
      <div class="album-start">
        <button class="play-round" data-play="${esc(s.id)}" data-src="${esc(s.preview)}" data-at="${s.heard && s.moment ? s.moment : 0}"
          aria-label="Escuchar fragmento de ${esc(s.title)}">${I.play}${I.pause}</button>
        <div class="t-meta">
          <div class="album-start-label">Empezá por</div>
          <div class="t-title">${esc(s.title)}</div>
          <div class="album-prog"><span data-prog="${esc(s.id)}"></span></div>
        </div>
      </div>
      ${s.heard || s.beyond ? `<div class="rec-detail">${whyBlock(s)}</div>` : ''}
      <p class="rec-listen">Entero en
        <a href="${esc(a.spotify || `https://open.spotify.com/search/${encodeURIComponent(`${a.title} ${a.artist}`)}`)}" target="_blank" rel="noopener">Spotify${I.ext}</a>
        <a href="${esc(a.link)}" target="_blank" rel="noopener">Deezer${I.ext}</a>
      </p>
    </div>`;
}

/** kind: 'up' (me gusta), 'down' (no) o 'unsave' (quitar de tus guardadas) */
function feedback(id, kind) {
  const byId = (x) => String(x.id) === String(id);
  const t = state.tracks.find(byId) || state.saved.find(byId) || state.profile.approved.find(byId);
  if (!t) return;
  const p = state.profile;
  const on = kind === 'up' ? !hasId(p.approved, id) : kind === 'down' ? !hasId(p.rejected, id) : false;
  p.approved = without(p.approved, id);
  p.rejected = without(p.rejected, id);
  state.saved = without(state.saved, id);
  if (on && kind === 'up') {
    p.approved.push(mini(t));
    state.saved.push(mini(t));
    toast('Guardada. Para sumarla a tus likes de Spotify, abrila con el botón de Spotify.');
  } else if (on && kind === 'down') {
    p.rejected.push(mini(t));
  }
  save();
  const el = $(`.rec[data-id="${CSS.escape(String(id))}"]`);
  if (el) {
    const liked = hasId(p.approved, id);
    const rejected = hasId(p.rejected, id);
    el.classList.toggle('is-liked', liked);
    el.classList.toggle('is-rejected', rejected);
    el.querySelector('.fb.up').setAttribute('aria-pressed', liked);
    el.querySelector('.fb.down').setAttribute('aria-pressed', rejected);
  }
  renderProfile();
  renderSaved();
  renderJourney();
}

// ───────── perfil y guardadas ─────────

function pchip(kind, text) {
  const icon = kind === 'like' ? I.heart : kind === 'dislike' ? I.x : '';
  return `<span class="pchip ${kind}">${icon}<span>${esc(cap(text))}</span><button data-unprofile="${kind}" data-text="${esc(text)}" aria-label="Quitar ${esc(text)}">${I.x}</button></span>`;
}

function renderQuick() {
  const custom = state.profile.notes.filter((n) => !QUICK.includes(n));
  $('#quick').innerHTML = QUICK.map((qk) => `<button class="chip" data-quick="${esc(qk)}" aria-pressed="${state.profile.notes.includes(qk)}">${esc(qk)}</button>`).join('');
  return custom;
}

function renderProfile() {
  const p = state.profile;
  const custom = renderQuick();
  const chips = [...p.likes.map((t) => pchip('like', t)), ...p.dislikes.map((t) => pchip('dislike', t)), ...custom.map((t) => pchip('note', t))];
  const counts = [];
  if (p.approved.length) counts.push(`${p.approved.length} ${p.approved.length === 1 ? 'te gustó' : 'te gustaron'}`);
  if (p.rejected.length) counts.push(`${p.rejected.length} ${p.rejected.length === 1 ? 'descartada' : 'descartadas'}`);
  $('#profile').innerHTML =
    chips.length || counts.length
      ? `<span class="profile-label">Tu perfil:</span>${chips.join('')}${counts.length ? `<span class="profile-count">${counts.join(' · ')}</span>` : ''}`
      : '<span class="profile-label">Marcá canciones y rasgos para que la próxima ronda sea más precisa.</span>';
}

function renderSaved() {
  const list = state.saved;
  $('#saved').hidden = !list.length;
  $('#saved-list').innerHTML = list
    .map((t) =>
      seedRow(
        t,
        `<button class="icon-btn text" data-seedify="${esc(t.id)}" title="Usarla como canción base">${I.plus}base</button>
         <a class="icon-btn" href="${esc(spotifyHref(t))}" target="_blank" rel="noopener" aria-label="Abrir en Spotify" title="Abrir en Spotify">${I.spotify}</a>
         <button class="icon-btn" data-fb-saved="${esc(t.id)}" aria-label="Quitar de guardadas">${I.x}</button>`,
      ),
    )
    .join('');
  syncPlayButtons();
}

function toggleNote(text) {
  const p = state.profile;
  p.notes = p.notes.includes(text) ? p.notes.filter((n) => n !== text) : [...p.notes, text].slice(-12);
  save();
  renderProfile();
}

// ───────── clicks ─────────

document.addEventListener('click', (e) => {
  const t = e.target;
  let el;
  if ((el = t.closest('[data-play]'))) {
    e.preventDefault();
    play(el.dataset.play, el.dataset.src, Number(el.dataset.at) || 0, el.hasAttribute('data-seek'));
  } else if ((el = t.closest('[data-round]'))) {
    goToRound(el.dataset.round);
  } else if ((el = t.closest('[data-remove-seed]'))) {
    state.seeds = without(state.seeds, el.dataset.removeSeed);
    renderSeeds();
    save();
  } else if ((el = t.closest('[data-trait]'))) {
    cycleTrait(el.dataset.trait);
  } else if ((el = t.closest('[data-branch]'))) {
    state.branch = el.dataset.branch;
    renderRecs();
    save();
  } else if ((el = t.closest('[data-fb]'))) {
    feedback(el.closest('.rec').dataset.id, el.dataset.fb);
  } else if ((el = t.closest('[data-fb-saved]'))) {
    feedback(el.dataset.fbSaved, 'unsave');
  } else if ((el = t.closest('[data-quick]'))) {
    toggleNote(el.dataset.quick);
  } else if ((el = t.closest('[data-unprofile]'))) {
    const { unprofile: kind, text } = el.dataset;
    const p = state.profile;
    if (kind === 'like') p.likes = p.likes.filter((x) => x !== text);
    else if (kind === 'dislike') p.dislikes = p.dislikes.filter((x) => x !== text);
    else p.notes = p.notes.filter((x) => x !== text);
    save();
    renderProfile();
    renderDNA();
  } else if ((el = t.closest('[data-seedify]'))) {
    const tr = state.saved.find((x) => String(x.id) === el.dataset.seedify);
    if (tr) {
      addSeed(tr);
      if (hasId(state.seeds, tr.id)) toast(`"${tr.title}" ahora es una de tus canciones base.`);
    }
  }
});

$('#go').addEventListener('click', run);
$('#again').addEventListener('click', run);
$('#note').addEventListener('change', () => {
  state.note = $('#note').value.trim();
  save();
});

$('#tweak-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#tweak').value.trim().slice(0, 160);
  if (!v) return;
  if (!state.profile.notes.includes(v)) toggleNote(v);
  $('#tweak').value = '';
});

// Empieza un recorrido nuevo. Tus guardadas se mantienen.
$('#reset').addEventListener('click', () => {
  audio.pause();
  const keep = state.saved;
  state = blankState();
  state.saved = keep;
  save();
  $('#note').value = '';
  $('#results').hidden = true;
  $('#refine').hidden = true;
  renderSeeds();
  renderDNA();
  renderRecs();
  renderProfile();
  renderSaved();
  renderJourney();
  $('#app').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  setTimeout(() => q.focus({ preventScroll: true }), 600);
});

// ───────── animaciones ─────────

// Divide un título en palabras para que aparezcan una por una.
function splitWords(root) {
  let i = 0;
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        const frag = document.createDocumentFragment();
        for (const part of child.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) {
            frag.append(' ');
            continue;
          }
          const s = document.createElement('span');
          s.className = 'word';
          s.style.setProperty('--i', i++);
          s.textContent = part;
          frag.append(s);
        }
        child.replaceWith(frag);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        walk(child);
      }
    }
  };
  walk(root);
}

const io = new IntersectionObserver(
  (entries) =>
    entries.forEach((en) => {
      if (en.isIntersecting) {
        const el = en.target;
        el.classList.add('in');
        io.unobserve(el);
        // una vez que apareció: sin retraso y transiciones cortas para el hover
        setTimeout(() => {
          el.style.setProperty('--d', '0ms');
          el.classList.add('settled');
        }, 1300);
      }
    }),
  { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
);
function observe(root = document) {
  $$('.reveal:not(.in), .split:not(.in)', root).forEach((el) => {
    if (el.id === 'hero-title') return;
    io.observe(el);
  });
}

// El hero se aleja y se desenfoca a medida que scrolleás.
const hero = $('#hero');
let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    const p = Math.min(1, Math.max(0, scrollY / (innerHeight * 0.85)));
    hero.style.setProperty('--p', p.toFixed(3));
    ticking = false;
  });
}

// Vista previa de la portada: aparece, "escucha" unos segundos y muestra resultados. Una sola vez.
function playPreview() {
  const pv = $('#preview');
  if (!pv) return;
  $('.pv-wave', pv).innerHTML = Array.from({ length: 22 }, (_, i) => {
    const center = 1 - Math.abs(i - 11) / 11;
    const h = 0.35 + center * 0.5 * (0.5 + Math.random() * 0.5) + Math.random() * 0.15;
    return `<span style="--h:${h.toFixed(2)};--t:${(0.35 + Math.random() * 0.3).toFixed(2)}s;--dl:${(-Math.random() * 0.6).toFixed(2)}s"></span>`;
  }).join('');
  if (reduceMotion) {
    pv.classList.add('in', 'done');
    return;
  }
  setTimeout(() => pv.classList.add('in'), 1000);
  setTimeout(() => pv.classList.add('listening'), 1500);
  setTimeout(() => pv.classList.add('done'), 4300);
}

// ───────── inicio ─────────

$$('.split').forEach(splitWords);
playPreview();
observe();
addEventListener('scroll', onScroll, { passive: true });
onScroll();
const showHero = () => $('#hero-title').classList.add('in');
Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 600))]).then(() => requestAnimationFrame(showHero));

state.listening = false; // si se cerró la página a mitad de una búsqueda
$('#note').value = state.note || '';
renderSeeds();
renderProfile();
renderSaved();
if (state.tracks?.length || state.analysis) {
  $('#results').hidden = false;
  renderDNA();
  renderRecs();
  renderJourney();
  $('#refine').hidden = !state.tracks?.length;
}

fetch('/api/health')
  .then((r) => r.json())
  .then((j) => ($('#demo-banner').hidden = j.mode !== 'demo'))
  .catch(() => {});

