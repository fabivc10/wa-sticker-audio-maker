/** Orquesta la creación: audio Ogg/Opus + WebP animado con `sound-sha256` en su EXIF. */
import { CONFIG } from '../config';
import { pcmToOggOpus, sha256Base64, sliceMono } from './audio';
import {
  captureAnimation,
  captureImage,
  captureVideo,
  decimate,
  fitTimeline,
  type FitMode,
  type Frame,
  type VisualInfo,
} from './visual';
import { buildAnimatedWebp, encodeFrame, sameBytes, type EncodedFrame } from './webp';

export interface CreateOptions {
  visual: File;
  visualInfo: VisualInfo;
  videoStart: number;
  audio: AudioBuffer;
  audioStart: number;
  duration: number;
  fit: FitMode;
  repeat: boolean;
  onProgress: (label: string, p: number) => void;
}

export interface StickerResult {
  webp: Blob;
  ogg: Blob;
  duration: number;
  quality: number;
}

const QUALITIES = [0.8, 0.65, 0.5, 0.38, 0.28, 0.2];

export async function createSticker(o: CreateOptions): Promise<StickerResult> {
  // 1) audio
  o.onProgress('Codificando audio…', 0);
  const pcm = sliceMono(o.audio, o.audioStart, o.duration);
  if (!pcm.length) throw new Error('El tramo de audio está vacío.');
  const ogg = await pcmToOggOpus(pcm, CONFIG.opusBitrate);
  if (ogg.size > CONFIG.maxAudioOutBytes) throw new Error('El audio resultante supera 1 MB; acorta la duración.');
  const soundSha256 = await sha256Base64(ogg);
  const targetMs = o.duration * 1000;

  // 2) cuadros
  let frames: Frame[];
  const cap = (p: number) => o.onProgress('Capturando cuadros…', p);
  if (o.visualInfo.kind === 'video') {
    const len = Math.min(o.duration, o.visualInfo.duration - o.videoStart);
    frames = await captureVideo(o.visual, o.videoStart, len, CONFIG.fps, o.fit, cap);
  } else if (o.visualInfo.kind === 'animated') {
    frames = await captureAnimation(o.visual, CONFIG.maxSeconds * 1000, CONFIG.fps, o.fit, cap);
  } else {
    frames = [await captureImage(o.visual, o.fit)];
  }
  const all = frames;

  // 3) WebP: baja calidad y luego fps hasta caber en el límite de WhatsApp
  const meta = {
    packId: crypto.randomUUID(),
    packName: CONFIG.packName,
    publisher: CONFIG.publisher,
    emojis: ['🔊'],
    soundSha256,
  };
  try {
    for (let pass = 0; pass < 3; pass++) {
      const timeline = fitTimeline(frames, targetMs, o.repeat);
      const used = [...new Set(timeline.map((t) => t.idx))];
      for (const q of QUALITIES) {
        const encoded = new Map<number, EncodedFrame>();
        let done = 0;
        for (const idx of used) {
          encoded.set(idx, await encodeFrame(frames[idx].bitmap, q));
          o.onProgress(`Creando sticker (calidad ${Math.round(q * 100)}%)…`, ++done / used.length);
        }
        const entries: { frame: EncodedFrame; duration: number }[] = [];
        for (const t of timeline) {
          const frame = encoded.get(t.idx)!;
          const prev = entries[entries.length - 1];
          if (prev && (prev.frame === frame || sameBytes(prev.frame.data, frame.data))) prev.duration += t.duration;
          else entries.push({ frame, duration: t.duration });
        }
        const webp = buildAnimatedWebp(entries, meta);
        if (webp.size <= CONFIG.maxStickerBytes) return { webp, ogg, duration: o.duration, quality: q };
      }
      if (frames.length < 2) break;
      frames = decimate(frames);
    }
    throw new Error('No se pudo dejar el sticker bajo 1 MB. Prueba con un tramo más corto o una animación más simple.');
  } finally {
    for (const f of all) f.bitmap.close();
  }
}
