/**
 * Ajustes de la app. La clave de GIPHY es pública por diseño (se usa desde el navegador),
 * pero crea la tuya en https://developers.giphy.com/dashboard/ y pégala aquí.
 */
export const CONFIG = {
  giphyApiKey: 'r0eWTW80HFuOSOo5dkUN4fCCCnHQtm74',

  /** Peso máximo del archivo visual que se sube (imagen, GIF o video). */
  maxVisualBytes: 20 * 1024 * 1024,
  /** Peso máximo del archivo de audio que se sube. */
  maxAudioBytes: 10 * 1024 * 1024,

  /** Duración máxima del sticker/audio en segundos. */
  maxSeconds: 10,
  /** WhatsApp rechaza stickers de ~1 MB o más; dejamos margen. */
  maxStickerBytes: 980_000,
  /** WhatsApp no reproduce audios de sticker mayores a 1.000.000 bytes. */
  maxAudioOutBytes: 1_000_000,

  /** Cuadros por segundo al capturar videos y GIFs. */
  fps: 12,
  /** Bitrate del audio Opus. */
  opusBitrate: 32_000,

  /** Datos que aparecen en los textos legales. Complétalos antes de publicar. */
  legal: {
    /** Nombre de la persona o empresa responsable del sitio. */
    owner: '',
    /** Correo para consultas y reclamos de derechos de autor. */
    contactEmail: '',
    /** País cuyas leyes rigen los términos, p. ej. 'Costa Rica'. */
    jurisdiction: '',
    updated: '25 de noviembre de 2026',
  },

  packName: 'Stickers con audio',
  publisher: 'WA Sticker Audio Maker',
} as const;
