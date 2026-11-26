/** Armado de WebP animado 512×512 con el EXIF que usa WhatsApp para stickers. */
import { ascii, concat } from './audio';
import { SIDE } from './visual';

export const MIN_FRAME_MS = 8;

export interface EncodedFrame {
  /** Chunks ALPH/VP8/VP8L sin la cabecera RIFF. */
  data: Uint8Array;
  hasAlpha: boolean;
}


export async function encodeFrame(bitmap: ImageBitmap, quality: number): Promise<EncodedFrame> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
  if (blob.type !== 'image/webp') {
    throw new Error('Tu navegador no puede crear imágenes WebP (Safari no lo permite). Usa Chrome, Edge o Firefox.');
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts: Uint8Array[] = [];
  let hasAlpha = false;
  for (let off = 12; off + 8 <= bytes.length; ) {
    const fourcc = ascii(bytes, off, 4);
    const size = bytes[off + 4] | (bytes[off + 5] << 8) | (bytes[off + 6] << 16) | (bytes[off + 7] << 24);
    const next = off + 8 + size + (size & 1);
    if (fourcc === 'ALPH' || fourcc === 'VP8 ' || fourcc === 'VP8L') {
      parts.push(bytes.subarray(off, Math.min(next, bytes.length)));
      if (fourcc !== 'VP8 ') hasAlpha = true;
    }
    off = next;
  }
  return { data: concat(parts), hasAlpha };
}


function u24(b: Uint8Array, off: number, v: number) {
  b[off] = v & 255;
  b[off + 1] = (v >> 8) & 255;
  b[off + 2] = (v >> 16) & 255;
}

function chunk(fourcc: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length & 1;
  const out = new Uint8Array(8 + payload.length + pad);
  out.set(new TextEncoder().encode(fourcc), 0);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

export interface StickerMeta {
  packId: string;
  packName: string;
  publisher: string;
  emojis: string[];
  soundSha256?: string;
}

/**
 * Bloque EXIF igual al de los stickers reales de WhatsApp: TIFF big-endian ("MM") con un IFD de
 * una sola entrada, tag 0x5741 ("WA"), tipo UNDEFINED, cuyo valor es el JSON de metadatos.
 */
function stickerExif(meta: StickerMeta): Uint8Array {
  const json = new TextEncoder().encode(
    JSON.stringify({
      'sticker-pack-id': meta.packId,
      'sticker-pack-name': meta.packName,
      'sticker-pack-publisher': meta.publisher,
      emojis: meta.emojis,
      ...(meta.soundSha256 ? { 'sound-sha256': meta.soundSha256 } : {}),
    }),
  );
  const head = new Uint8Array(26);
  const v = new DataView(head.buffer);
  head.set([0x4d, 0x4d, 0x00, 0x2a]); // "MM", 42
  v.setUint32(4, 8); // el IFD empieza en el byte 8
  v.setUint16(8, 1); // 1 entrada
  v.setUint16(10, 0x5741); // tag "WA"
  v.setUint16(12, 7); // tipo UNDEFINED
  v.setUint32(14, json.length); // cantidad de bytes
  v.setUint32(18, 26); // el valor empieza tras la cabecera
  v.setUint32(22, 0); // no hay más IFD
  return concat([head, json]);
}

export function buildAnimatedWebp(entries: { frame: EncodedFrame; duration: number }[], meta: StickerMeta): Blob {
  const exif = stickerExif(meta);
  const alpha = entries.some((e) => e.frame.hasAlpha);

  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x02 | 0x08 | (alpha ? 0x10 : 0); // animación + EXIF (+ alfa)
  u24(vp8x, 4, SIDE - 1);
  u24(vp8x, 7, SIDE - 1);

  const anim = new Uint8Array(6); // fondo transparente, bucle infinito

  const frames = entries.map(({ frame, duration }) => {
    const head = new Uint8Array(16);
    u24(head, 6, SIDE - 1);
    u24(head, 9, SIDE - 1);
    // la guía de stickers de WhatsApp exige al menos 8 ms por cuadro
    u24(head, 12, Math.max(MIN_FRAME_MS, Math.min(0xffffff, Math.round(duration))));
    head[15] = 0x02; // sin mezcla: cada cuadro reemplaza al anterior (respeta la transparencia)
    return chunk('ANMF', concat([head, frame.data]));
  });

  const body = concat([new TextEncoder().encode('WEBP'), chunk('VP8X', vp8x), chunk('ANIM', anim), ...frames, chunk('EXIF', exif)]);
  const riff = new Uint8Array(8);
  riff.set(new TextEncoder().encode('RIFF'), 0);
  new DataView(riff.buffer).setUint32(4, body.length, true);
  return new Blob([riff as BlobPart, body as BlobPart], { type: 'image/webp' });
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
