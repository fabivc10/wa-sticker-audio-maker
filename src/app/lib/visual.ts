/** Lectura de imágenes, GIF/WebP/APNG animados y videos → cuadros 512×512. */

export const SIDE = 512;

export type VisualKind = 'video' | 'animated' | 'image';
export type FitMode = 'contain' | 'cover';

export interface VisualInfo {
  kind: VisualKind;
  /** Duración en segundos (0 para imágenes fijas). */
  duration: number;
  width: number;
  height: number;
}

export interface Frame {
  bitmap: ImageBitmap;
  /** Duración del cuadro en milisegundos. */
  duration: number;
}

const ANIMATABLE = ['image/gif', 'image/webp', 'image/png', 'image/apng', 'image/avif'];

function canDecodeAnimation(type: string): boolean {
  return typeof ImageDecoder !== 'undefined' && ANIMATABLE.includes(type);
}

async function openDecoder(file: Blob): Promise<ImageDecoder> {
  const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type });
  await dec.tracks.ready;
  await dec.completed;
  return dec;
}

export async function probeVisual(file: File): Promise<VisualInfo> {
  if (file.type.startsWith('video/')) {
    const { el, duration } = await loadVideo(file);
    const info: VisualInfo = { kind: 'video', duration, width: el.videoWidth, height: el.videoHeight };
    releaseVideo(el);
    return info;
  }
  if (!file.type.startsWith('image/')) throw new Error('Formato no soportado. Usa una imagen, GIF o video.');

  if (canDecodeAnimation(file.type)) {
    const dec = await openDecoder(file);
    try {
      const track = dec.tracks.selectedTrack!;
      const { image } = await dec.decode({ frameIndex: 0 });
      const width = image.displayWidth;
      const height = image.displayHeight;
      image.close();
      if (track.animated && track.frameCount > 1) {
        let total = 0;
        for (let i = 0; i < track.frameCount; i++) {
          const f = await dec.decode({ frameIndex: i });
          total += frameMs(f.image.duration);
          f.image.close();
        }
        return { kind: 'animated', duration: total / 1000, width, height };
      }
      return { kind: 'image', duration: 0, width, height };
    } finally {
      dec.close();
    }
  }
  const bmp = await createImageBitmap(file);
  const info: VisualInfo = { kind: 'image', duration: 0, width: bmp.width, height: bmp.height };
  bmp.close();
  return info;
}

/** Duración de un cuadro de ImageDecoder (µs) en ms; los GIF con 0 se tratan como 100 ms. */
function frameMs(us: number | null): number {
  const ms = (us ?? 0) / 1000;
  return ms < 20 ? 100 : ms;
}

function makeCanvas() {
  const canvas = new OffscreenCanvas(SIDE, SIDE);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

function draw(ctx: OffscreenCanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, fit: FitMode) {
  ctx.clearRect(0, 0, SIDE, SIDE);
  const scale = fit === 'contain' ? Math.min(SIDE / sw, SIDE / sh) : Math.max(SIDE / sw, SIDE / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  ctx.drawImage(src, (SIDE - dw) / 2, (SIDE - dh) / 2, dw, dh);
}

// ------------------------------------------------------------------ video
interface LoadedVideo {
  el: HTMLVideoElement;
  /** Marca de tiempo del primer cuadro (algunos videos recortados no empiezan en 0). */
  offset: number;
  /** Duración real desde el primer cuadro. */
  duration: number;
}

async function loadVideo(file: Blob): Promise<LoadedVideo> {
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.preload = 'auto';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('El video tardó demasiado en cargar.')), 30_000);
    el.onloadeddata = () => {
      clearTimeout(timer);
      resolve();
    };
    el.onerror = () => {
      clearTimeout(timer);
      reject(new Error('No se pudo leer el video. Prueba con MP4 o WebM.'));
    };
    el.src = URL.createObjectURL(file);
  });
  // Chrome se posiciona en el primer cuadro real: si no es 0, ese es el desfase.
  const offset = Number.isFinite(el.currentTime) ? el.currentTime : 0;
  // Algunos archivos (p. ej. WebM grabados en el navegador) no traen la duración, o la traen corta:
  // Chrome solo la corrige al llegar al final, así que se salta al final hasta que deje de crecer.
  for (let i = 0; i < 8; i++) {
    const before = el.duration;
    await seek(el, Number.isFinite(before) ? Math.max(0, before - 0.01) : 1e9);
    if (Number.isFinite(before) && !(el.duration > before + 0.01)) break;
  }
  await seek(el, offset);
  const duration = Number.isFinite(el.duration) ? Math.max(0, el.duration - offset) : 0;
  if (!duration) {
    releaseVideo(el);
    throw new Error('No se pudo determinar la duración del video.');
  }
  return { el, offset, duration };
}

function releaseVideo(el: HTMLVideoElement) {
  URL.revokeObjectURL(el.src);
  el.removeAttribute('src');
  el.load();
}

function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - t) < 1e-4) return resolve();
    const timer = setTimeout(done, 3000);
    function done() {
      clearTimeout(timer);
      v.removeEventListener('seeked', done);
      resolve();
    }
    v.addEventListener('seeked', done);
    v.currentTime = t;
  });
}

export async function captureVideo(
  file: Blob,
  start: number,
  duration: number,
  fps: number,
  fit: FitMode,
  onProgress?: (p: number) => void,
): Promise<Frame[]> {
  const { el: v, offset, duration: total } = await loadVideo(file);
  try {
    const { ctx, canvas } = makeCanvas();
    const n = Math.max(1, Math.round(duration * fps));
    const step = duration / n;
    const frames: Frame[] = [];
    for (let i = 0; i < n; i++) {
      // tomar el cuadro a mitad de su intervalo evita que el navegador entregue el anterior;
      // los tiempos son relativos al primer cuadro (offset)
      await seek(v, offset + Math.min(start + (i + 0.5) * step, total - 0.001));
      draw(ctx, v, v.videoWidth, v.videoHeight, fit);
      frames.push({ bitmap: await createImageBitmap(canvas), duration: step * 1000 });
      onProgress?.((i + 1) / n);
    }
    return frames;
  } finally {
    releaseVideo(v);
  }
}

// ------------------------------------------------------------------ animaciones
export async function captureAnimation(
  file: Blob,
  maxMs: number,
  fps: number,
  fit: FitMode,
  onProgress?: (p: number) => void,
): Promise<Frame[]> {
  const dec = await openDecoder(file);
  try {
    const count = dec.tracks.selectedTrack!.frameCount;
    const { ctx, canvas } = makeCanvas();
    const minMs = 1000 / fps;
    const frames: Frame[] = [];
    let elapsed = 0;
    let carry = 0; // cuadros muy cortos se fusionan con el siguiente para respetar los fps
    for (let i = 0; i < count && elapsed < maxMs; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const ms = frameMs(image.duration);
      carry += ms;
      if (carry >= minMs - 2 || i === count - 1) {
        draw(ctx, image, image.displayWidth, image.displayHeight, fit);
        const d = Math.min(carry, maxMs - elapsed);
        frames.push({ bitmap: await createImageBitmap(canvas), duration: d });
        elapsed += d;
        carry = 0;
      }
      image.close();
      onProgress?.((i + 1) / count);
    }
    return frames;
  } finally {
    dec.close();
  }
}

export async function captureImage(file: Blob, fit: FitMode): Promise<Frame> {
  const src = await createImageBitmap(file);
  const { ctx, canvas } = makeCanvas();
  draw(ctx, src, src.width, src.height, fit);
  src.close();
  return { bitmap: await createImageBitmap(canvas), duration: 0 };
}

/**
 * Ajusta la línea de tiempo a `targetMs`: corta si sobra y, con `repeat`, repite la
 * animación hasta cubrir la duración del audio.
 */
export function fitTimeline(frames: Frame[], targetMs: number, repeat: boolean): { idx: number; duration: number }[] {
  const total = frames.reduce((s, f) => s + f.duration, 0);
  const out: { idx: number; duration: number }[] = [];
  if (!frames.length) return out;
  if (frames.length === 1 || total <= 0) return [{ idx: 0, duration: targetMs }];
  const limit = repeat ? targetMs : Math.min(total, targetMs);
  let acc = 0;
  for (let i = 0; acc < limit - 0.5; i = (i + 1) % frames.length) {
    const d = Math.min(frames[i].duration, limit - acc);
    if (d < 10 && out.length) out[out.length - 1].duration += d;
    else out.push({ idx: i, duration: d });
    acc += d;
  }
  return out;
}

/** Quita cuadros alternos (sumando su duración) para bajar el peso. */
export function decimate(frames: Frame[]): Frame[] {
  const out: Frame[] = [];
  for (let i = 0; i < frames.length; i += 2) {
    const next = frames[i + 1];
    out.push({ bitmap: frames[i].bitmap, duration: frames[i].duration + (next?.duration ?? 0) });
  }
  return out;
}
