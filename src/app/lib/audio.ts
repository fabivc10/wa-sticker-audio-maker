/** Decodificación, recorte y codificación de audio a Ogg/Opus mono 48 kHz. */

export const SAMPLE_RATE = 48_000;

/** Decodifica cualquier audio (o la pista de audio de un video) a 48 kHz. */
export async function decodeAudio(file: Blob): Promise<AudioBuffer> {
  const data = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  return ctx.decodeAudioData(data);
}

/** Extrae un tramo en mono con un fundido corto en los bordes para evitar clics. */
export function sliceMono(buf: AudioBuffer, start: number, duration: number): Float32Array {
  const sr = buf.sampleRate;
  const s0 = Math.max(0, Math.floor(start * sr));
  const n = Math.max(0, Math.min(buf.length - s0, Math.round(duration * sr)));
  const out = new Float32Array(n);
  const chs = buf.numberOfChannels;
  for (let c = 0; c < chs; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[s0 + i] / chs;
  }
  const fade = Math.min(Math.floor(n / 2), Math.round(sr * 0.008));
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    out[i] *= g;
    out[n - 1 - i] *= g;
  }
  return sr === SAMPLE_RATE ? out : resample(out, sr, SAMPLE_RATE);
}

function resample(input: Float32Array, from: number, to: number): Float32Array {
  const ratio = from / to;
  const out = new Float32Array(Math.round(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(i0 + 1, input.length - 1);
    out[i] = input[i0] + (input[i1] - input[i0]) * (x - i0);
  }
  return out;
}

interface OpusResult {
  packets: Uint8Array[];
  samples: number[];
  preSkip: number;
}

async function encodeOpus(pcm: Float32Array, bitrate: number): Promise<OpusResult> {
  if (typeof AudioEncoder === 'undefined') {
    throw new Error('Tu navegador no puede codificar Opus (WebCodecs). Usa Chrome, Edge o Firefox actualizados.');
  }
  const base: AudioEncoderConfig = { codec: 'opus', sampleRate: SAMPLE_RATE, numberOfChannels: 1, bitrate };
  let config: AudioEncoderConfig | null = null;
  for (const c of [{ ...base, bitrateMode: 'variable', opus: { frameDuration: 20_000 } } as AudioEncoderConfig, base]) {
    try {
      if ((await AudioEncoder.isConfigSupported(c)).supported) {
        config = c;
        break;
      }
    } catch {
      /* probar la siguiente */
    }
  }
  if (!config) throw new Error('Tu navegador no admite la codificación Opus.');

  const packets: Uint8Array[] = [];
  const samples: number[] = [];
  let preSkip = 312; // lookahead típico de libopus a 48 kHz
  let failure: unknown = null;

  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      packets.push(b);
      samples.push(chunk.duration ? Math.round((chunk.duration * SAMPLE_RATE) / 1e6) : 960);
      const desc = meta?.decoderConfig?.description;
      if (desc) {
        const d = ArrayBuffer.isView(desc)
          ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength)
          : new Uint8Array(desc as ArrayBuffer);
        if (d.length >= 12 && ascii(d, 0, 8) === 'OpusHead') preSkip = d[10] | (d[11] << 8);
      }
    },
    error: (e) => (failure = e),
  });
  enc.configure(config);

  const block = 4800;
  for (let off = 0; off < pcm.length; off += block) {
    const n = Math.min(block, pcm.length - off);
    const data = new AudioData({
      format: 'f32-planar',
      sampleRate: SAMPLE_RATE,
      numberOfFrames: n,
      numberOfChannels: 1,
      timestamp: Math.round((off / SAMPLE_RATE) * 1e6),
      data: pcm.slice(off, off + n),
    });
    enc.encode(data);
    data.close();
  }
  await enc.flush();
  enc.close();
  if (failure) throw failure;
  return { packets, samples, preSkip };
}

// ------------------------------------------------------------------ Ogg
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  return crc;
}

function oggPage(type: number, granule: number, serial: number, seq: number, packets: Uint8Array[]): Uint8Array {
  const lacing: number[] = [];
  for (const p of packets) {
    let len = p.length;
    while (len >= 255) {
      lacing.push(255);
      len -= 255;
    }
    lacing.push(len);
  }
  const bodyLen = packets.reduce((s, p) => s + p.length, 0);
  const page = new Uint8Array(27 + lacing.length + bodyLen);
  const v = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  page[4] = 0;
  page[5] = type;
  v.setUint32(6, granule >>> 0, true);
  v.setUint32(10, Math.floor(granule / 2 ** 32), true);
  v.setUint32(14, serial, true);
  v.setUint32(18, seq, true);
  page[26] = lacing.length;
  page.set(lacing, 27);
  let off = 27 + lacing.length;
  for (const p of packets) {
    page.set(p, off);
    off += p.length;
  }
  v.setUint32(22, oggCrc(page), true);
  return page;
}

function opusHead(preSkip: number): Uint8Array {
  const b = new Uint8Array(19);
  const v = new DataView(b.buffer);
  b.set(new TextEncoder().encode('OpusHead'), 0);
  b[8] = 1; // versión
  b[9] = 1; // canales
  v.setUint16(10, preSkip, true);
  v.setUint32(12, SAMPLE_RATE, true);
  return b;
}

function opusTags(): Uint8Array {
  const vendor = new TextEncoder().encode('wa-sticker-audio-maker');
  const b = new Uint8Array(8 + 4 + vendor.length + 4);
  const v = new DataView(b.buffer);
  b.set(new TextEncoder().encode('OpusTags'), 0);
  v.setUint32(8, vendor.length, true);
  b.set(vendor, 12);
  return b;
}

function buildOgg({ packets, samples, preSkip }: OpusResult, totalSamples: number): Uint8Array {
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages: Uint8Array[] = [oggPage(2, 0, serial, 0, [opusHead(preSkip)]), oggPage(0, 0, serial, 1, [opusTags()])];
  const end = preSkip + totalSamples;
  let seq = 2;
  let granule = preSkip;
  let i = 0;
  while (i < packets.length) {
    const group: Uint8Array[] = [];
    let segs = 0;
    while (i < packets.length) {
      const need = Math.floor(packets[i].length / 255) + 1;
      if (segs + need > 255) break;
      segs += need;
      granule += samples[i];
      group.push(packets[i++]);
    }
    const last = i >= packets.length;
    pages.push(oggPage(last ? 4 : 0, last ? end : Math.min(granule, end), serial, seq++, group));
  }
  return concat(pages);
}

/** PCM mono 48 kHz → archivo Ogg/Opus listo para WhatsApp. */
export async function pcmToOggOpus(pcm: Float32Array, bitrate: number): Promise<Blob> {
  const opus = await encodeOpus(pcm, bitrate);
  const bytes = buildOgg(opus, pcm.length);
  return new Blob([bytes as BlobPart], { type: 'audio/ogg; codecs=opus' });
}

// ------------------------------------------------------------------ utilidades
export function ascii(b: Uint8Array, off: number, len: number): string {
  return String.fromCharCode(...b.subarray(off, off + len));
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export async function sha256Base64(blob: Blob): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return btoa(String.fromCharCode(...hash));
}
