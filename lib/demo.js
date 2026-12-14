// Modo demo: se usa cuando no hay GEMINI_API_KEY. Devuelve un análisis de ejemplo
// (fijo) para poder probar la página entera; las canciones igual se verifican en Deezer.

const LIST = [
  ['Show Me How', 'Men I Trust', 'a'],
  ['Numb', 'Men I Trust', 'a'],
  ['Over The Moon', 'The Marías', 'a'],
  ['After The Storm', 'Kali Uchis', 'a'],
  ['Japanese Denim', 'Daniel Caesar', 'a'],
  ['Cigarettes out the Window', 'TV Girl', 'a'],
  ['Homage', 'Mild High Club', 'a'],
  ['Space Song', 'Beach House', 'a'],
  ['Sanctuary', 'Joji', 'b'],
  ['Glimpse of Us', 'Joji', 'b'],
  ['Ivy', 'Frank Ocean', 'b'],
  ['Self Care', 'Mac Miller', 'b'],
  ['Call Out My Name', 'The Weeknd', 'b'],
  ['Cherry', 'Chromatics', 'b'],
  // más canciones para poder probar varias rondas (las ya mostradas no se repiten)
  ['Lemon Glow', 'Beach House', 'a'],
  ['Telepatía', 'Kali Uchis', 'a'],
  ['Best Part', 'Daniel Caesar', 'a'],
  ['Tadow', 'Masego', 'a'],
  ['Redbone', 'Childish Gambino', 'a'],
  ['Lovers Rock', 'TV Girl', 'a'],
  ['Electric', 'Alina Baraz', 'a'],
  ['Pink + White', 'Frank Ocean', 'a'],
  ['Slow Dancing in the Dark', 'Joji', 'b'],
  ['Wicked Games', 'The Weeknd', 'b'],
  ['Retrograde', 'James Blake', 'b'],
  ['Limit to Your Love', 'James Blake', 'b'],
  ['Teardrop', 'Massive Attack', 'b'],
  ['Glory Box', 'Portishead', 'b'],
  ['Intro', 'The xx', 'b'],
  ['Crystalised', 'The xx', 'b'],
];

export function stage1(seeds) {
  return {
    analisis: seeds.map((s) => ({
      id: s.key,
      rasgos: ['Ejemplo: beat bajito de fondo', 'Ejemplo: mucho espacio entre capas'],
      resumen: `Análisis de ejemplo para "${s.title}". Con una API key de Gemini acá aparece lo que la IA escucha de verdad.`,
    })),
    hilo_en_comun: [
      'Beat bajito y seco de fondo',
      'Mucho aire entre los instrumentos',
      'Voz cercana, casi susurrada',
      'Estribillo que crece y después se calma',
    ],
    ramas: [
      { id: 'a', nombre: 'Minimal y suave', descripcion: 'Pocos elementos, groove tranquilo y mucho espacio.' },
      { id: 'b', nombre: 'Tensión y caída', descripcion: 'Versos contenidos que explotan con bajos pesados y vuelven a la calma.' },
    ],
    candidatas: LIST.map(([titulo, artista, rama]) => ({
      titulo,
      artista,
      rama,
      por_que: 'Recomendación de ejemplo (modo demo).',
    })),
    discos: [
      { titulo: 'Oncle Jazz', artista: 'Men I Trust', tema_para_empezar: 'Show Me How', por_que: 'Disco de ejemplo (modo demo).' },
      { titulo: 'Depression Cherry', artista: 'Beach House', tema_para_empezar: 'Space Song', por_que: 'Disco de ejemplo (modo demo).' },
      { titulo: 'Mezzanine', artista: 'Massive Attack', tema_para_empezar: 'Teardrop', por_que: 'Disco de ejemplo (modo demo).' },
    ],
  };
}

export function stage2(cands) {
  const scores = new Map();
  cands.forEach((c, i) => {
    // puntaje estable pero variado, solo para ver la interfaz
    const h = [...String(c.id)].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 997, 7);
    scores.set(i, {
      score: 55 + (h % 40),
      heard: 'Descripción de ejemplo: en modo demo la IA no escucha el fragmento.',
      moment: 3 + (h % 20),
      beyond: h % 3 === 0 ? 'Ejemplo de lo que hay fuera del fragmento.' : '',
    });
  });
  return scores;
}
