/**
 * Video cuadrado con el fragmento de audio, para crear un sticker con sonido "de verdad" dentro de
 * WhatsApp: Teclado de stickers → Crear sticker → elegir este video → conservar su audio.
 *
 * Se arma a partir del sticker y el audio ya generados, así el video coincide exactamente con ellos.
 * MP4 (H.264 + AAC) es lo más compatible con la galería de Android/iPhone y con WhatsApp.
 */
import {
  AudioBufferSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  WebMOutputFormat,
} from 'mediabunny';

const FPS = 30;
const SIDE = 512;

let aacReady: Promise<void> | null = null;

/** Si el navegador no trae codificador AAC (p. ej. Chrome en Linux), carga el de FFmpeg (WASM) solo entonces. */
function ensureAac(): Promise<void> {
  aacReady ??= (async () => {
    if (await canEncodeAudio('aac')) return;
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    registerAacEncoder();
  })();
  return aacReady;
}

interface TimedFrame {
  image: VideoFrame;
  end: number; // segundos
}

async function decodeSticker(webp: Blob): Promise<{ frames: TimedFrame[]; duration: number }> {
  const dec = new ImageDecoder({ data: await webp.arrayBuffer(), type: 'image/webp' });
  await dec.tracks.ready;
  await dec.completed;
  const count = dec.tracks.selectedTrack!.frameCount;
  const frames: TimedFrame[] = [];
  let t = 0;
  for (let i = 0; i < count; i++) {
    const { image } = await dec.decode({ frameIndex: i });
    t += (image.duration ?? 100_000) / 1e6;
    frames.push({ image, end: t });
  }
  dec.close();
  return { frames, duration: t };
}

export async function makeStickerVideo(
  webp: Blob,
  ogg: Blob,
  background: string,
  onProgress?: (p: number) => void,
): Promise<File> {
  const mp4 = await canEncodeVideo('avc', { width: SIDE, height: SIDE });
  if (mp4) await ensureAac();
  const useMp4 = mp4 && (await canEncodeAudio('aac'));
  if (!useMp4 && !(await canEncodeVideo('vp9', { width: SIDE, height: SIDE }))) {
    throw new Error('Tu navegador no puede crear videos. Usa Chrome, Edge o Firefox actualizados.');
  }

  const audio = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(await ogg.arrayBuffer());
  const { frames, duration: animDuration } = await decodeSticker(webp);
  const duration = Math.max(audio.duration, 0.1);

  const canvas = new OffscreenCanvas(SIDE, SIDE);
  const ctx = canvas.getContext('2d')!;

  const output = new Output({
    format: useMp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const video = new CanvasSource(canvas, { codec: useMp4 ? 'avc' : 'vp9', bitrate: QUALITY_HIGH });
  const sound = new AudioBufferSource({ codec: useMp4 ? 'aac' : 'opus', bitrate: QUALITY_MEDIUM });
  output.addVideoTrack(video, { frameRate: FPS });
  output.addAudioTrack(sound);

  try {
    await output.start();
    const n = Math.max(1, Math.round(duration * FPS));
    for (let i = 0; i < n; i++) {
      // la animación se repite si es más corta que el audio, igual que el sticker en el chat
      const t = (i / FPS) % animDuration;
      const frame = frames.find((f) => f.end > t) ?? frames[frames.length - 1];
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, SIDE, SIDE); // los videos no tienen transparencia
      ctx.drawImage(frame.image, 0, 0, SIDE, SIDE);
      await video.add(i / FPS, 1 / FPS);
      onProgress?.((i + 1) / n);
    }
    await sound.add(audio);
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    for (const f of frames) f.image.close();
  }

  const buffer = (output.target as BufferTarget).buffer!;
  const ext = useMp4 ? 'mp4' : 'webm';
  return new File([buffer], `sticker-video-${Date.now().toString(36)}.${ext}`, { type: useMp4 ? 'video/mp4' : 'video/webm' });
}
