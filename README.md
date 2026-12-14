# eco

Encontrá canciones que **suenan** como la que te gustó. Elegís de 1 a 5 temas, una IA los escucha, entiende qué tienen en común a nivel de producción y te recomienda otros, más un disco para escuchar entero. Después la afinás con me gusta, rasgos y ajustes rápidos, y podés volver a cualquier ronda anterior si el rumbo no te gustó.

## Cómo funciona por dentro

```
Tus canciones ──► Deezer: fragmento de 30 s de cada una
                  │
                  ▼
        Gemini ESCUCHA las semillas ──► rasgos + "hilo en común" + 22 candidatas
                  │
                  ▼
        Deezer: ¿existe cada candidata? (las inventadas se descartan)
                  │
                  ▼
        Gemini ESCUCHA el fragmento de 30 s de cada candidata: puntúa 0-100,
        describe lo que suena EN ESE fragmento y en qué segundo, y avisa
        si lo mejor del tema está fuera del fragmento
                  │
                  ▼
        Las mejores (≥ 50 %), separadas en 1 o 2 "ramas", + 1 disco
```

- **El fragmento coincide con la descripción:** el botón de reproducir arranca en el segundo que describe la IA. Si lo que hace parecido al tema no está en esos 30 s (Deezer no deja elegir qué parte), la tarjeta lo dice en "En el tema entero".
- **Spotify:** cada canción tiene un botón que la abre en Spotify, para guardarla en tus likes con un toque. No conecta cuentas (ver abajo por qué).
- **Recorrido:** cada ronda queda en un mapa. Tocás una anterior y volvés a cómo la viste; si afinás desde ahí, se abre un camino nuevo.

El feedback (me gusta / no, rasgos marcados, "más tranquilo", lo que escribas) y el recorrido se guardan en el navegador. Las canciones y discos ya mostrados no se repiten.

## Ponerlo en marcha

Necesitás **Node 20.12 o más nuevo** (no hay que instalar paquetes).

1. Sacá una API key gratis en **https://aistudio.google.com/apikey**.
2. Copiá `.env.example` como `.env` y pegá la clave en `GEMINI_API_KEY=`.
3. En esta carpeta: `npm start`
4. Abrí **http://localhost:3210**

Sin clave funciona en **modo demo**: la búsqueda y el catálogo son reales, pero el análisis y los puntajes son de ejemplo.

## Archivos

| Archivo | Qué hace |
|---|---|
| `lib/prompts.js` | **El cerebro.** Las instrucciones de la IA y el formato de respuesta. Para cambiar cómo piensa, es acá. |
| `lib/recommend.js` | El circuito completo (escuchar → proponer → verificar → comparar → ordenar). Arriba están los números que podés ajustar: cuántas candidatas, puntaje mínimo, resultados por rama. |
| `lib/gemini.js` | Llamadas a Gemini. |
| `lib/deezer.js` | Búsqueda, verificación de canciones y discos, y descarga de fragmentos. |
| `lib/spotify.js` | Encuentra la misma canción o disco en Spotify (por ISRC/UPC) para el botón "Spotify". |
| `server.js` | Servidor y API. Incluye un límite de búsquedas por persona para cuidar tu cuota gratuita. |
| `public/` | La página: `index.html`, `styles.css` (colores en `:root`), `app.js`. |

## Límites a tener en cuenta

- **Cuota gratuita de Gemini:** cada búsqueda hace 2 llamadas (a veces 3). El límite diario gratis cambia según el modelo y Google lo modifica cada tanto: revisalo en AI Studio. Si se agota, la página igual muestra resultados pero sin la comparación de audio, y lo avisa.
- **En el plan gratis, Google puede usar lo que se envía** para mejorar sus productos. Si la página crece, conviene pasar al plan pago (cuesta centavos por búsqueda).
- **Spotify:** desde febrero de 2026, una app nueva de Spotify solo puede conectar la cuenta del dueño y 5 personas más, y abrirla a todos requiere una empresa registrada. Por eso eco no conecta cuentas: el botón abre el tema y la persona le da like en Spotify. Para que el link sea al tema exacto, creá una app en https://developer.spotify.com/dashboard (la cuenta dueña necesita Premium) y poné `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET` en `.env` (y en Render). Sin eso, el botón abre la búsqueda del tema en Spotify.
- **Tiempo:** las canciones aparecen en unos 30 s; la escucha y el orden por parecido tardan 1-2 minutos más (como mucho 150 s, después queda el orden de la IA).
- **Catálogo:** si una canción no está en Deezer, se puede agregar escribiéndola a mano. La IA la analiza por lo que sabe, sin escuchar el audio.
- **Modelo:** por defecto `gemini-3.6-flash`, y si está saturado o sin cuota pasa a `gemini-3.5-flash` y después a `gemini-flash-latest`. En dic. 2026 el último Flash tardaba 30-50 s por saturación en el plan gratis; los anteriores, 10-15 s y con mejores recomendaciones. Se cambia con `GEMINI_MODEL` en `.env`.

## Publicarlo gratis (Render)

1. Subí la carpeta a un repositorio de GitHub (el `.env` no se sube: está en `.gitignore`).
2. En render.com: **New → Web Service**, elegí el repo.
   - Build command: *(vacío)* · Start command: `npm start`
   - En **Environment** agregá `GEMINI_API_KEY` con tu clave (y, si querés links exactos a Spotify, `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET`).
3. Render te da una URL pública. En el plan gratis, el servidor se "duerme" después de un rato sin uso y la primera visita tarda unos segundos en despertarlo.
