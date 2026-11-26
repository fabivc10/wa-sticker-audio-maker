/**
 * Búsqueda de canciones con la iTunes Search API (gratis, sin key).
 * Solo da vistas previas oficiales de ~30 s; de ahí el usuario elige un fragmento corto.
 * https://performance-partners.apple.com/search-api
 */

export interface Song {
  id: number;
  title: string;
  artist: string;
  artwork: string;
  preview: string;
  url: string;
}

interface ItunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackViewUrl?: string;
}

function country(): string {
  const region = navigator.language.split('-')[1];
  return region && /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : 'US';
}

export async function searchSongs(term: string): Promise<Song[]> {
  const params = new URLSearchParams({
    term: term.trim(),
    media: 'music',
    entity: 'song',
    limit: '25',
    country: country(),
  });
  const res = await fetch(`https://itunes.apple.com/search?${params}`);
  if (!res.ok) throw new Error(`La búsqueda falló (${res.status}). Intenta de nuevo en un momento.`);
  const json = (await res.json()) as { results: ItunesTrack[] };
  return json.results
    .filter((t) => t.previewUrl)
    .map((t) => ({
      id: t.trackId,
      title: t.trackName,
      artist: t.artistName,
      artwork: t.artworkUrl100 ?? '',
      preview: t.previewUrl!,
      url: t.trackViewUrl ?? '',
    }));
}

export async function downloadPreview(song: Song): Promise<File> {
  const url = new URL(song.preview);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.apple.com')) throw new Error('URL de vista previa inválida.');
  const res = await fetch(url);
  if (!res.ok) throw new Error('No se pudo descargar la vista previa de la canción.');
  return new File([await res.blob()], `${song.artist} - ${song.title}.m4a`, { type: 'audio/mp4' });
}
