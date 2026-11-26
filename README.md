# Sticker con audio

Single page (Angular + Vite dev server + pnpm + CSS puro) para crear stickers con sonido para WhatsApp.
Todo se procesa en el navegador; no hay backend.

## Uso

```bash
pnpm install
pnpm start        # http://localhost:4200
pnpm build        # dist/wa-sticker-audio-maker/browser
```

Para la búsqueda en GIPHY pega tu API key en `src/app/config.ts` (`giphyApiKey`).
Ahí mismo están los límites: peso de subida (20 MB visual / 10 MB audio), duración máxima (10 s), fps, bitrate.

## Qué genera

- `sticker.webp`: WebP animado 512×512, < 1 MB, con EXIF de WhatsApp
  (`sticker-pack-id`, `sticker-pack-name`, `sticker-pack-publisher`, `emojis`, `sound-sha256`).
- `sticker.ogg`: audio Ogg/Opus mono 48 kHz ~32 kbps; su SHA-256 es el `sound-sha256` del sticker.

Entradas: imagen fija, GIF/WebP/APNG animado (WebCodecs `ImageDecoder`), video (MP4/WebM) o GIF de GIPHY;
audio desde un archivo, desde la pista del propio video o buscando una canción
(vistas previas de 30 s de la iTunes Search API, gratis y sin key).

El fragmento se elige estilo Instagram: forma de onda con una ventana arrastrable (también con flechas ←/→,
Shift para saltos de 1 s). Duración inicial 5 s, máximo 10 s.

> Un fragmento corto **no** elimina los derechos de autor de una canción. Instagram/TikTok pagan licencias;
> esta app no. Úsalo para chats personales.

- `sticker-video.mp4`: video 512×512 (H.264 + AAC, fast start) con el mismo fragmento, para el **camino que sí
  funciona**: en WhatsApp, Stickers → Crear sticker → elegir el video → conservar su audio. Se genera con
  [Mediabunny](https://mediabunny.dev) (MPL-2.0); si el navegador no trae AAC (p. ej. Chrome en Linux) se carga bajo
  demanda el codificador AAC de FFmpeg en WASM (`@mediabunny/aac-encoder`, LGPL-2.1, ~230 KB comprimido).

## Limitación importante

Un sticker con sonido son dos archivos que WhatsApp enlaza **dentro del mensaje** (protobuf `audioStickerMessage`).
Una web no puede construir ese mensaje: compartir el .webp y el .ogg los entrega por separado. Por eso la app
genera además el video para el creador de stickers de WhatsApp (función en beta desde noviembre de 2026; si la cuenta
no la tiene, no aparece el botón de audio en el editor). Enviarlo "unido" requiere las herramientas internas de WhatsApp
(lo que hace la extensión de referencia parcheando WhatsApp Web, algo que este proyecto evita a propósito).

## Navegadores

Chrome / Edge / Firefox actualizados (WebCodecs `AudioEncoder` + codificación WebP en canvas).
Safari no puede codificar WebP desde canvas. Compartir archivos funciona en móviles y en Chrome de Windows/macOS;
en el resto se descargan.
