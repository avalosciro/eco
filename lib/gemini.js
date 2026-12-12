// Llamadas a la API de Gemini (Google AI Studio) con salida JSON estructurada.
// La clave se lee del entorno en cada llamada; nunca llega al navegador.

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export class GeminiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
  }
}

export const hasKey = () => Boolean(process.env.GEMINI_API_KEY?.trim());

// Modelos en orden de preferencia. Medido en dic. 2026 con el plan gratis: con solo texto, 3.6 y 3.5
// responden en ~10-15 s y recomiendan muy bien; el último Flash tardaba 30-50 s. Con audio, todos
// tardan 45-90 s por pedido y los pedidos en paralelo chocan con el límite por minuto, así que
// la escucha va en un solo pedido, con el Flash más nuevo primero (ver recommend.js).
// Si uno está saturado (503), sin cuota (429) o ya no existe (404), se prueba el siguiente.
const DEFAULT_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-flash-latest'];
export const modelList = () => {
  const custom = (process.env.GEMINI_MODEL || '').split(',').map((s) => s.trim()).filter(Boolean);
  return [...new Set([...custom, ...DEFAULT_MODELS])];
};
export const modelName = () => modelList()[0];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const audioPart = (buf) => ({ inlineData: { mimeType: 'audio/mp3', data: buf.toString('base64') } });

/**
 * Pide una respuesta JSON que cumpla `schema`.
 * Si un modelo está saturado o sin cuota, prueba el siguiente, siempre dentro del mismo plazo total.
 * @param {{system: string, parts: object[], schema: object, temperature?: number, timeoutMs?: number, deadline?: number}} opts
 */
export async function generateJSON(opts) {
  const deadline = opts.deadline || Date.now() + (opts.timeoutMs || 90_000);
  let lastError;
  const models = opts.models ? [...new Set([...opts.models, ...modelList()])] : modelList();
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 8_000) break; // no alcanza el tiempo para otro intento
    try {
      return await generateWith(model, { ...opts, timeoutMs: left });
    } catch (e) {
      lastError = e;
      // otro modelo solo ayuda si el problema es de ese modelo (saturado, sin cuota, inexistente)
      if (![404, 429, 500, 503].includes(e.status)) throw e;
      console.warn(`[gemini] ${model} falló (${e.status}), pruebo el siguiente`);
    }
  }
  throw lastError || new GeminiError('La IA tardó demasiado', 504);
}

async function generateWith(model, { system, parts, schema, temperature = 1, timeoutMs = 90_000 }) {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature,
    },
  });

  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    let r;
    try {
      r = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY.trim() },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      if (e.name === 'TimeoutError') throw new GeminiError('La IA tardó demasiado', 504);
      lastError = new GeminiError(`Sin conexión con la IA: ${e.message}`, 502);
      continue;
    }

    if (!r.ok) {
      const raw = await r.text();
      let msg = raw;
      try { msg = JSON.parse(raw).error?.message || raw; } catch {}
      lastError = new GeminiError(String(msg).slice(0, 400), r.status);
      if (r.status === 500 && attempt === 0) {
        await sleep(2000);
        continue;
      }
      throw lastError; // 503/429/404: que generateJSON pruebe otro modelo enseguida
    }

    const j = await r.json();
    const cand = j.candidates?.[0];
    const text = (cand?.content?.parts || [])
      .filter((p) => p.text && !p.thought)
      .map((p) => p.text)
      .join('');
    if (!text) {
      lastError = new GeminiError(`Respuesta vacía (${cand?.finishReason || j.promptFeedback?.blockReason || 'sin motivo'})`, 502);
      continue;
    }
    try {
      return JSON.parse(text);
    } catch {
      lastError = new GeminiError('La IA devolvió un JSON inválido', 502);
    }
  }
  throw lastError;
}
