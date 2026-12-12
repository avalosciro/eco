// El circuito completo de una recomendación:
//   1. Cargar las semillas (y empezar a bajar su audio en segundo plano)
//   2. La IA analiza las semillas por lo que sabe de ellas y propone candidatas (solo texto: ~10 s)
//   3. Cada candidata se busca en Deezer (si no existe, se descarta)
//   4. La IA ESCUCHA semillas y candidatas y puntúa cuánto se parecen de verdad
//      (con audio Gemini tarda 45-90 s; mientras tanto la página ya muestra las canciones sin puntaje)
//   5. Se ordenan y se devuelven las mejores

import * as deezer from './deezer.js';
import { generateJSON, hasKey, audioPart } from './gemini.js';
import { STAGE1_SYSTEM, STAGE1_SCHEMA, STAGE2_SYSTEM, STAGE2_SCHEMA, buildStage1Text, buildStage2Text } from './prompts.js';
import * as demo from './demo.js';

const SEED_AUDIO_BYTES = 400_000; // ~25 s a 128 kbps
const CAND_AUDIO_BYTES = 260_000; // ~16 s por candidata
const PER_BATCH = 24;             // candidatas por pedido: en el plan gratis, varios pedidos a la vez chocan con el límite por minuto
const COMPARE_BUDGET = 120_000;   // plazo total para escuchar; si Gemini tarda más, queda el orden de la IA
const LISTEN_MODELS = ['gemini-flash-latest', 'gemini-3.6-flash']; // en dic. 2026 el más nuevo era el único que terminaba a tiempo con audio
const CANDIDATES = 22;            // cuántas le pedimos a la IA
const MIN_SCORE = 50;             // debajo de esto no se muestra
const PER_BRANCH = 6;             // máximo de resultados por rama

export class UserError extends Error {}

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const arr = (v) => (Array.isArray(v) ? v : []);
const clamp = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

/**
 * @param {{seeds: ({id: number} | {text: string})[], note: string, profile: object}} input  datos ya validados
 * @param {(event: object) => void} emit  manda eventos de progreso al navegador
 */
export async function recommend({ seeds: seedsIn, note, profile }, emit) {
  const live = hasKey();
  emit({ type: 'mode', demo: !live });

  // 1 ─ Semillas (las escritas a mano no tienen audio: la IA usa lo que sabe)
  emit({ type: 'stage', stage: 'listen' });
  const seeds = (
    await Promise.all(
      seedsIn.map((s, i) =>
        s.text
          ? { id: `txt-${i}`, title: s.text, artist: '', album: '', preview: '', bpm: 0, typed: true }
          : deezer.getTrack(s.id).catch(() => null),
      ),
    )
  ).filter(Boolean);
  if (!seeds.length) throw new UserError('No pude cargar esas canciones desde Deezer. Probá de nuevo.');
  seeds.forEach((s, i) => (s.key = `s${i + 1}`));
  // el audio de las semillas se baja mientras la IA piensa; recién se usa en el paso 4
  const seedAudioP = Promise.all(
    seeds.map((s) => (s.preview ? deezer.fetchAudio(s.preview, SEED_AUDIO_BYTES).catch(() => null) : null)),
  );

  // 2 ─ Análisis + candidatas
  emit({ type: 'stage', stage: 'think' });
  let s1;
  if (live) {
    const parts = [{ text: buildStage1Text({ seeds, note, profile, count: CANDIDATES }) }];
    s1 = await generateJSON({ system: STAGE1_SYSTEM, parts, schema: STAGE1_SCHEMA, temperature: 1, timeoutMs: 60_000 });
  } else {
    s1 = demo.stage1(seeds);
  }

  let ramas = arr(s1.ramas).slice(0, 2).map((r, i) => ({
    id: str(r.id, 8) || 'ab'[i],
    nombre: str(r.nombre, 60) || `Rama ${i + 1}`,
    descripcion: str(r.descripcion, 240),
  }));
  if (!ramas.length) ramas = [{ id: 'a', nombre: 'Recomendaciones', descripcion: '' }];
  const ramaIds = new Set(ramas.map((r) => r.id));

  const analysis = {
    analisis: arr(s1.analisis)
      .map((a) => {
        const seed = seeds.find((s) => s.key === a.id);
        return seed && {
          id: seed.id,
          title: seed.title,
          artist: seed.artist,
          rasgos: arr(a.rasgos).map((x) => str(x, 90)).filter(Boolean).slice(0, 6),
          resumen: str(a.resumen, 500),
        };
      })
      .filter(Boolean),
    hilo: arr(s1.hilo_en_comun).map((x) => str(x, 90)).filter(Boolean).slice(0, 6),
    ramas,
  };
  emit({ type: 'analysis', data: analysis });

  // 3 ─ Verificar en el catálogo
  emit({ type: 'stage', stage: 'verify' });
  const known = [...seeds, ...profile.seen, ...profile.approved, ...profile.rejected];
  const blockedIds = new Set(known.map((t) => String(t.id)));
  const blockedKeys = new Set(known.map((t) => deezer.trackKey(t.title, t.artist)));

  const proposals = arr(s1.candidatas).slice(0, CANDIDATES + 6);
  const found = await Promise.all(
    proposals.map((c) =>
      deezer
        .findTrack(str(c.titulo, 150), str(c.artista, 150))
        .then((t) => t && { ...t, branch: ramaIds.has(String(c.rama)) ? String(c.rama) : ramas[0].id, idea: str(c.por_que, 300) })
        .catch(() => null),
    ),
  );

  const verified = [];
  const keysNow = new Set();
  const perArtist = new Map();
  for (const t of found) {
    if (!t || !t.preview) continue;
    const k = deezer.trackKey(t.title, t.artist);
    if (blockedIds.has(String(t.id)) || blockedKeys.has(k) || keysNow.has(k)) continue;
    const a = deezer.norm(t.artist);
    if ((perArtist.get(a) || 0) >= 2) continue;
    perArtist.set(a, (perArtist.get(a) || 0) + 1);
    keysNow.add(k);
    verified.push(t);
  }
  if (!verified.length) {
    throw new UserError('La IA no propuso canciones que pudiera encontrar en el catálogo. Probá de nuevo o sumá otra canción.');
  }

  // Primera tanda: las canciones ya se pueden escuchar mientras la IA compara el audio
  if (live) emit({ type: 'results', data: { tracks: pack(verified, null), audioChecked: false, partial: true } });

  // 4 ─ Comparar el audio
  emit({ type: 'stage', stage: 'compare', detail: `${verified.length} candidatas` });
  let scores = null;
  let audioNote = null;
  if (live) {
    try {
      scores = await compareAudio({ seeds, seedAudio: await seedAudioP, cands: verified, hilo: analysis.hilo, note, profile });
    } catch (e) {
      console.warn('[comparación de audio]', e.status || '', e.message);
      audioNote = e.status === 429
        ? 'La IA llegó a su límite gratuito por ahora, así que esta vez no pude comparar el audio: el orden es aproximado.'
        : e.status === 504
          ? 'La IA estaba muy cargada y no llegó a escuchar el audio a tiempo: el orden es aproximado.'
          : 'Esta vez no pude comparar el audio: el orden es aproximado.';
    }
  } else {
    scores = demo.stage2(verified);
  }

  // 5 ─ Ordenar y devolver
  emit({ type: 'results', data: { tracks: pack(verified, scores), audioChecked: Boolean(scores?.size), note: audioNote } });
}

// Arma la lista final: con puntajes, ordena y filtra; sin puntajes, respeta el orden de la IA
function pack(verified, scores) {
  let tracks = verified.map((t, i) => {
    const s = scores?.get(i);
    return {
      id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      cover: t.cover,
      coverBig: t.coverBig,
      preview: t.preview,
      link: t.link,
      branch: t.branch,
      score: s ? clamp(s.score) : null,
      why: (s && str(s.reason, 300)) || t.idea || '',
    };
  });

  if (scores?.size) {
    tracks = tracks.filter((t) => t.score !== null).sort((a, b) => b.score - a.score);
    const good = tracks.filter((t) => t.score >= MIN_SCORE);
    tracks = good.length >= 4 ? good : tracks.slice(0, 4);
  }

  const perBranch = new Map();
  const out = [];
  for (const t of tracks) {
    const n = perBranch.get(t.branch) || 0;
    if (n >= PER_BRANCH) continue;
    perBranch.set(t.branch, n + 1);
    out.push(t);
  }
  return out;
}

async function compareAudio({ seeds, seedAudio, cands, hilo, note, profile }) {
  const candAudio = await Promise.all(cands.map((c) => deezer.fetchAudio(c.preview, CAND_AUDIO_BYTES).catch(() => null)));

  // Repartir las candidatas en pedidos chicos y parejos, que corren todos a la vez
  const withAudio = candAudio.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
  const nBatches = Math.ceil(withAudio.length / PER_BATCH);
  const batches = Array.from({ length: nBatches }, (_, b) => withAudio.filter((_, k) => k % nBatches === b));
  if (!batches.length) throw new Error('No se pudo bajar el audio de ninguna candidata');

  const deadline = Date.now() + COMPARE_BUDGET;
  const runBatch = async (idxs) => {
    const ids = idxs.map((i) => `c${i + 1}`);
    const parts = [{ text: buildStage2Text({ hilo, note, profile, candIds: ids }) }];
    seeds.forEach((s, i) => {
      if (seedAudio[i]) parts.push({ text: `SEMILLA ${s.key}: "${s.title}" — ${s.artist}` }, audioPart(seedAudio[i]));
      else if (s.typed) parts.push({ text: `SEMILLA ${s.key} (sin audio, usá lo que sepas): "${s.title}"` });
    });
    idxs.forEach((i) => {
      parts.push({ text: `CANDIDATA c${i + 1}: "${cands[i].title}" — ${cands[i].artist}` }, audioPart(candAudio[i]));
    });
    parts.push({ text: `Evaluá ahora: ${ids.join(', ')}.` });
    const r = await generateJSON({ system: STAGE2_SYSTEM, parts, schema: STAGE2_SCHEMA, temperature: 0.3, deadline, models: LISTEN_MODELS });
    return arr(r.evaluaciones);
  };

  const settled = await Promise.allSettled(batches.map(runBatch));
  const scores = new Map();
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const ev of s.value) {
      const i = Number(String(ev.id).replace(/\D/g, '')) - 1;
      if (Number.isInteger(i) && i >= 0 && i < cands.length) scores.set(i, { score: ev.puntaje, reason: ev.motivo });
    }
  }
  if (!scores.size) throw settled.find((s) => s.status === 'rejected')?.reason || new Error('Sin puntajes');
  return scores;
}
