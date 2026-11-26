/** Búsqueda en GIPHY (https://developers.giphy.com/docs/api/endpoint). */
import { CONFIG } from '../config';

export type GiphyKind = 'gifs' | 'stickers';

export interface GiphyItem {
  id: string;
  title: string;
  preview: string;
  /** Archivo a descargar (WebP animado si cabe en el límite, si no GIF reducido). */
  src: string;
  type: string;
}

interface Rendition {
  url?: string;
  webp?: string;
  webp_size?: string;
  size?: string;
}

interface GiphyRaw {
  id: string;
  title: string;
  images: Record<string, Rendition | undefined>;
}

export function giphyEnabled() {
  return CONFIG.giphyApiKey.trim().length > 0;
}

export async function searchGiphy(query: string, kind: GiphyKind, offset = 0): Promise<{ items: GiphyItem[]; total: number }> {
  const q = query.trim();
  const params = new URLSearchParams({
    api_key: CONFIG.giphyApiKey,
    limit: '24',
    offset: String(offset),
    rating: 'pg-13',
  });
  if (q) {
    params.set('q', q);
    params.set('lang', 'es');
  }
  const res = await fetch(`https://api.giphy.com/v1/${kind}/${q ? 'search' : 'trending'}?${params}`);
  if (!res.ok) throw new Error(`GIPHY respondió ${res.status}. Revisa la API key.`);
  const json = (await res.json()) as { data: GiphyRaw[]; pagination: { total_count: number } };
  const items = json.data.map((g): GiphyItem => {
    const small = g.images['fixed_width_small'] ?? g.images['fixed_width'];
    const orig = g.images['original'];
    const useWebp = !!orig?.webp && Number(orig.webp_size ?? Infinity) <= CONFIG.maxVisualBytes;
    const src = useWebp ? orig!.webp! : (g.images['downsized']?.url ?? orig?.url ?? '');
    return {
      id: g.id,
      title: g.title,
      preview: small?.webp ?? small?.url ?? src,
      src,
      type: useWebp ? 'image/webp' : 'image/gif',
    };
  });
  return { items: items.filter((i) => i.src), total: json.pagination.total_count };
}

export async function downloadGiphy(item: GiphyItem): Promise<File> {
  const url = new URL(item.src);
  if (!url.hostname.endsWith('giphy.com')) throw new Error('URL de GIPHY inválida.');
  const res = await fetch(url);
  if (!res.ok) throw new Error('No se pudo descargar el GIF.');
  const blob = await res.blob();
  const ext = item.type === 'image/webp' ? 'webp' : 'gif';
  return new File([blob], `giphy-${item.id}.${ext}`, { type: item.type });
}
