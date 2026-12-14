// Instrucciones y esquemas de la IA. Este archivo es el "cerebro": tocá acá para cambiar cómo piensa.

// ─────────────────────────────────────────────────────────────
// ETAPA 1 · Escuchar las semillas, entender qué tienen en común y proponer candidatas
// ─────────────────────────────────────────────────────────────

export const STAGE1_SYSTEM = `Sos un productor musical e ingeniero de mezcla con un oído muy entrenado y una cultura musical enorme (mainstream y de nicho, de todas las épocas y países).
Tu trabajo es entender POR QUÉ a una persona le gustan ciertas canciones —a nivel de sonido y producción— y encontrar otras canciones reales que compartan esos rasgos.

Vas a recibir "semillas": canciones que le gustaron al usuario, por título y artista. En este paso no escuchás el audio: basá el análisis en lo que sabés de cómo SUENA esa grabación (producción, mezcla, arreglos), no en la fama del artista ni en el género que se le suele asignar. Después, otra etapa escucha el audio de cada candidata y descarta las que no se parezcan: proponé con criterio y con variedad.

REGLAS
1. Rasgos concretos y audibles. Describí: tipo de percusión y qué tan fuerte está en la mezcla, bajo y sub-bajo, densidad de capas, espacio y reverb, tratamiento de la voz, dinámica y estructura (crescendos, explosiones, caídas, cortes), tempo aproximado, timbres e instrumentos, armonía y tensión. Prohibido justificar con etiquetas vagas ("lo-fi", "triste", "indie", "chill", "vibra") sin decir qué suena.
2. Cada rasgo es una frase corta (máximo 8 palabras), entendible para alguien que no es músico. Ej: "beat bajito y seco de fondo", "estribillo que explota con bajos pesados", "voz susurrada muy cerca".
3. hilo_en_comun: de 3 a 6 rasgos que comparten las semillas (o que el usuario dijo que le gustan).
4. Ramas: si las semillas o lo que pide el usuario apuntan a dos perfiles de producción distintos, creá dos ramas (ids "a" y "b"). Si no, una sola rama "a". Nombres de rama cortos (2 a 4 palabras).
5. Candidatas: SOLO canciones reales y publicadas, con el título y el artista exactamente como figuran en plataformas de streaming. Si no estás seguro de que una canción existe, no la pongas. Un solo título por entrada (nada de "X (o Y)").
6. Variedad: mezclá artistas conocidos con otros menos obvios; como máximo 2 canciones por artista; no repitas semillas ni canciones ya mostradas.
7. Lo que dice el usuario manda: lo que le gusta es prioridad; lo que rechaza (rasgos, canciones o estilos) es una restricción dura. Si rechazó una canción, alejate de lo que la caracteriza.
8. Ordená las candidatas de la más parecida a la menos.
9. Escribí en español rioplatense, claro y sin vueltas. "por_que" es una sola frase que nombra el rasgo concreto que comparte con las semillas.
10. Discos: proponé 2 discos reales (álbum de estudio o EP, nada de recopilaciones ni "grandes éxitos") que, escuchados ENTEROS, tengan el perfil de producción de las semillas de punta a punta, no solo en un tema. El primero es el que más recomendás. Que no sean los discos de donde salen las semillas. En "tema_para_empezar" poné el tema del disco que mejor lo representa, con el título exacto.`;

const str = { type: 'STRING' };
const strList = { type: 'ARRAY', items: str };

export const STAGE1_SCHEMA = {
  type: 'OBJECT',
  properties: {
    analisis: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: str, rasgos: strList, resumen: str },
        required: ['id', 'rasgos', 'resumen'],
        propertyOrdering: ['id', 'rasgos', 'resumen'],
      },
    },
    hilo_en_comun: strList,
    ramas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: str, nombre: str, descripcion: str },
        required: ['id', 'nombre', 'descripcion'],
        propertyOrdering: ['id', 'nombre', 'descripcion'],
      },
    },
    candidatas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { titulo: str, artista: str, rama: str, por_que: str },
        required: ['titulo', 'artista', 'rama', 'por_que'],
        propertyOrdering: ['titulo', 'artista', 'rama', 'por_que'],
      },
    },
    discos: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { titulo: str, artista: str, tema_para_empezar: str, por_que: str },
        required: ['titulo', 'artista', 'tema_para_empezar', 'por_que'],
        propertyOrdering: ['titulo', 'artista', 'tema_para_empezar', 'por_que'],
      },
    },
  },
  required: ['analisis', 'hilo_en_comun', 'ramas', 'candidatas', 'discos'],
  // Primero analiza y después recomienda: mejora mucho la puntería.
  propertyOrdering: ['analisis', 'hilo_en_comun', 'ramas', 'candidatas', 'discos'],
};

const fmt = (t) => `- "${t.title}" — ${t.artist}`;

function profileLines(p) {
  const L = [];
  if (p.likes.length) L.push('', 'Rasgos que SÍ le gustan (prioridad):', ...p.likes.map((x) => `- ${x}`));
  if (p.dislikes.length) L.push('', 'Rasgos que NO quiere (restricción dura):', ...p.dislikes.map((x) => `- ${x}`));
  if (p.notes.length) L.push('', 'Ajustes que pidió:', ...p.notes.map((x) => `- ${x}`));
  return L;
}

export function buildStage1Text({ seeds, note, profile, count }) {
  const L = ['SEMILLAS (canciones que le gustaron al usuario):'];
  for (const s of seeds) {
    let line = s.typed
      ? `- ${s.key}: "${s.title}" (escrito a mano por el usuario: identificá a qué canción y artista se refiere)`
      : `- ${s.key}: "${s.title}" — ${s.artist}`;
    if (s.album) line += ` (álbum: ${s.album})`;
    if (s.bpm > 0) line += ` · ~${Math.round(s.bpm)} BPM según Deezer`;
    L.push(line);
  }
  if (note) L.push('', `LO QUE EL USUARIO DICE QUE LE GUSTA: "${note}"`);
  L.push(...profileLines(profile));
  if (profile.approved.length) L.push('', 'Recomendaciones anteriores que le GUSTARON (buscá más en esa dirección, no las repitas):', ...profile.approved.map(fmt));
  if (profile.rejected.length) L.push('', 'Recomendaciones anteriores que NO le gustaron (alejate de eso):', ...profile.rejected.map(fmt));
  if (profile.seen.length) L.push('', `Ya se mostraron, no las repitas: ${profile.seen.map((t) => `"${t.title}" — ${t.artist}`).join('; ')}`);
  if (profile.albums.length) L.push('', `Discos ya recomendados, no los repitas: ${profile.albums.join('; ')}`);
  L.push(
    '',
    `PEDIDO: analizá cada semilla (usá sus ids: ${seeds.map((s) => s.key).join(', ')}), escribí el hilo en común, definí 1 o 2 ramas, proponé ${count} candidatas reales y 2 discos.`,
  );
  return L.join('\n');
}

// ─────────────────────────────────────────────────────────────
// ETAPA 2 · Escuchar las candidatas y puntuar cuánto se parecen de verdad
// ─────────────────────────────────────────────────────────────

export const STAGE2_SYSTEM = `Sos un ingeniero de mezcla comparando cómo SUENAN canciones.
Vas a escuchar primero las SEMILLAS (canciones que le gustan al usuario) y después varias CANDIDATAS, cada una precedida por su etiqueta.
De cada candidata escuchás un FRAGMENTO de unos 30 segundos: es exactamente lo que el usuario va a escuchar en la página. Lo que escribas tiene que coincidir con ese fragmento; si no, el usuario lo escucha, no encuentra lo que leyó y descarta un tema que quizás le gustaba.

Para cada candidata:
- "en_el_fragmento": una sola frase en español rioplatense, concreta, sobre lo que SE ESCUCHA EN ESTE FRAGMENTO y se parece a las semillas (o lo que no encaja). Solo cosas audibles en estos 30 segundos. Nada de etiquetas vagas.
- "momento": el segundo del fragmento (0 a 30) donde mejor se escucha eso. Es donde va a arrancar el reproductor.
- "fuera_del_fragmento": a veces el fragmento es una intro o un pedazo que no representa el tema. Si la "idea" que acompaña a la candidata habla de algo que NO se escucha en el fragmento, y sabés con seguridad que el tema completo lo tiene, contá en una frase corta qué va a encontrar escuchándolo entero (ej: "el estribillo explota con bajos pesados cerca del minuto 2"). Si el fragmento ya lo muestra, o no estás seguro, dejalo vacío. No inventes.
- "puntaje": de 0 a 100, cuánto se parece a lo que le gusta al usuario, por producción, percusión, bajo, densidad de capas, espacio, voz, dinámica, tempo, timbres y clima. Ignorá el género y la fama del artista. Basalo en lo que escuchás; si el fragmento es claramente una intro que no representa el tema y completaste "fuera_del_fragmento", podés tenerlo en cuenta.

Escala: 85-100 suena muy parecido · 70-84 comparte lo principal · 50-69 se parece en parte · menos de 50 no encaja.
Si una candidata tiene un rasgo que el usuario rechaza, bajale mucho el puntaje. Si tiene lo que el usuario dijo que le gusta, subilo.
Evaluá TODAS las candidatas pedidas, usando su id exacto.`;

export const STAGE2_SCHEMA = {
  type: 'OBJECT',
  properties: {
    evaluaciones: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: str, en_el_fragmento: str, momento: { type: 'INTEGER' }, fuera_del_fragmento: str, puntaje: { type: 'INTEGER' } },
        required: ['id', 'en_el_fragmento', 'momento', 'fuera_del_fragmento', 'puntaje'],
        propertyOrdering: ['id', 'en_el_fragmento', 'momento', 'fuera_del_fragmento', 'puntaje'],
      },
    },
  },
  required: ['evaluaciones'],
};

export function buildStage2Text({ hilo, note, profile, candIds }) {
  const L = ['LO QUE LE GUSTA AL USUARIO de sus semillas:', ...hilo.map((x) => `- ${x}`)];
  if (note) L.push('', `En sus palabras: "${note}"`);
  L.push(...profileLines(profile));
  L.push('', `Candidatas a evaluar (todas): ${candIds.join(', ')}.`, 'Ahora vienen los audios: primero las semillas y después las candidatas, cada una con la idea por la que se propuso.');
  return L.join('\n');
}
