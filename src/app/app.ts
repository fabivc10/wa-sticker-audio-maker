import { Component, computed, effect, ElementRef, OnDestroy, signal, untracked, viewChild } from '@angular/core';
import { CONFIG } from './config';
import { decodeAudio } from './lib/audio';
import { downloadGiphy, giphyEnabled, searchGiphy, type GiphyItem, type GiphyKind } from './lib/giphy';
import { downloadPreview, searchSongs, type Song } from './lib/music';
import { createSticker } from './lib/sticker';
import { probeVisual, type FitMode, type VisualInfo } from './lib/visual';
import { Legal } from './legal';
import { Waveform } from './waveform';

interface VisualState {
  file: File;
  info: VisualInfo;
  url: string;
}

interface AudioState {
  name: string;
  buffer: AudioBuffer;
  fromVideo: boolean;
  song?: Song;
}

interface ResultState {
  webp: File;
  ogg: File;
  webpUrl: string;
  oggUrl: string;
  duration: number;
  quality: number;
}

@Component({
  selector: 'app-root',
  imports: [Waveform, Legal],
  templateUrl: './app.html',
})
export class App implements OnDestroy {
  protected readonly cfg = CONFIG;
  protected readonly giphyOn = giphyEnabled();

  protected readonly tab = signal<'upload' | 'giphy'>('upload');

  // visual
  protected readonly visual = signal<VisualState | null>(null);
  protected readonly visualError = signal('');
  protected readonly loadingVisual = signal(false);
  private videoAudio: AudioBuffer | null = null;
  protected readonly videoHasAudio = signal(false);
  private readonly previewVideo = viewChild<ElementRef<HTMLVideoElement>>('previewVideo');
  protected readonly legal = viewChild.required(Legal);

  // GIPHY
  protected readonly gQuery = signal('');
  protected readonly gKind = signal<GiphyKind>('gifs');
  protected readonly gItems = signal<GiphyItem[]>([]);
  protected readonly gLoading = signal(false);
  protected readonly gError = signal('');
  protected readonly gTotal = signal(0);
  protected readonly gPicking = signal('');

  // audio
  protected readonly audio = signal<AudioState | null>(null);
  protected readonly audioError = signal('');
  protected readonly loadingAudio = signal(false);
  private player: { ctx: AudioContext; src: AudioBufferSourceNode; raf: number } | null = null;
  protected readonly playing = signal(false);
  protected readonly playhead = signal<number | null>(null);

  // canciones (vistas previas de Apple Music)
  protected readonly audioTab = signal<'upload' | 'music'>('upload');
  protected readonly mQuery = signal('');
  protected readonly mResults = signal<Song[]>([]);
  protected readonly mLoading = signal(false);
  protected readonly mSearched = signal(false);
  protected readonly mError = signal('');
  protected readonly mPicking = signal<number | null>(null);
  protected readonly mListening = signal<number | null>(null);
  private songPreview: HTMLAudioElement | null = null;

  // ajustes
  protected readonly videoStart = signal(0);
  protected readonly audioStart = signal(0);
  private readonly durationWanted = signal<number>(DEFAULT_SECONDS);
  protected readonly fit = signal<FitMode>('contain');
  protected readonly repeat = signal(true);

  protected readonly maxVideoStart = computed(() => {
    const v = this.visual();
    return v?.info.kind === 'video' ? Math.max(0, v.info.duration - 0.2) : 0;
  });
  protected readonly maxDuration = computed(() => {
    const a = this.audio();
    return a ? Math.max(0.3, Math.min(CONFIG.maxSeconds, a.buffer.duration)) : CONFIG.maxSeconds;
  });
  protected readonly duration = computed(() => Math.min(this.durationWanted(), this.maxDuration()));
  /** Inicio del fragmento de audio, siempre dentro del audio para la duración elegida. */
  protected readonly effectiveAudioStart = computed(() => {
    const a = this.audio();
    if (!a) return 0;
    const raw = a.fromVideo ? this.videoStart() : this.audioStart();
    return Math.min(Math.max(0, raw), Math.max(0, a.buffer.duration - this.duration()));
  });
  protected readonly effectiveVideoStart = computed(() => (this.audio()?.fromVideo ? this.effectiveAudioStart() : this.videoStart()));

  // generación
  protected readonly busy = signal(false);
  protected readonly progressLabel = signal('');
  protected readonly progress = signal(0);
  protected readonly error = signal('');
  protected readonly result = signal<ResultState | null>(null);
  protected readonly notice = signal('');

  // video para el creador de stickers de WhatsApp
  protected readonly stickerVideo = signal<{ file: File; url: string } | null>(null);
  protected readonly videoBusy = signal(false);
  protected readonly videoProgress = signal(0);
  protected readonly videoError = signal('');
  protected readonly videoBg = signal('#ffffff');
  protected readonly canShareVideo = computed(() => {
    const v = this.stickerVideo();
    return !!v && !!navigator.canShare?.({ files: [v.file] });
  });
  private videoJob = 0;
  protected readonly waIcon = WA_ICON;
  protected readonly canGenerate = computed(() => !!this.visual() && !!this.audio() && !this.busy());

  constructor() {
    // mantener la vista previa del video en el inicio elegido
    effect(() => {
      const el = this.previewVideo()?.nativeElement;
      const t = this.effectiveVideoStart();
      if (el && !untracked(() => this.playing())) el.currentTime = t;
    });
    // cualquier cambio invalida el resultado anterior
    effect(() => {
      this.visual();
      this.audio();
      this.videoStart();
      this.audioStart();
      this.duration();
      this.fit();
      this.repeat();
      untracked(() => this.clearResult());
    });
  }

  ngOnDestroy() {
    this.stop();
    this.stopSongPreview();
    this.clearResult();
    const v = this.visual();
    if (v) URL.revokeObjectURL(v.url);
  }

  // ------------------------------------------------------------ visual
  protected onVisualInput(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.setVisual(file);
  }

  protected onDrop(ev: DragEvent, target: 'visual' | 'audio') {
    ev.preventDefault();
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    if (target === 'visual') void this.setVisual(file);
    else void this.setAudio(file);
  }

  protected allowDrop(ev: DragEvent) {
    ev.preventDefault();
  }

  private async setVisual(file: File) {
    this.visualError.set('');
    if (file.size > CONFIG.maxVisualBytes) {
      this.visualError.set(`El archivo pesa ${fmtBytes(file.size)}; el máximo es ${fmtBytes(CONFIG.maxVisualBytes)}.`);
      return;
    }
    this.loadingVisual.set(true);
    try {
      const info = await probeVisual(file);
      const prev = this.visual();
      if (prev) URL.revokeObjectURL(prev.url);
      this.visual.set({ file, info, url: URL.createObjectURL(file) });
      this.videoStart.set(0);

      this.videoAudio = null;
      this.videoHasAudio.set(false);
      if (this.audio()?.fromVideo) this.audio.set(null);
      if (info.kind === 'video') {
        try {
          this.videoAudio = await decodeAudio(file);
          this.videoHasAudio.set(true);
          if (!this.audio()) this.useVideoAudio();
        } catch {
          /* el video no tiene pista de audio */
        }
      }
    } catch (e) {
      this.visualError.set(errMsg(e));
    } finally {
      this.loadingVisual.set(false);
    }
  }

  protected clearVisual() {
    const v = this.visual();
    if (v) URL.revokeObjectURL(v.url);
    this.visual.set(null);
    this.videoHasAudio.set(false);
    this.videoAudio = null;
    if (this.audio()?.fromVideo) this.audio.set(null);
  }

  // ------------------------------------------------------------ GIPHY
  protected async searchGiphy(append = false) {
    this.gError.set('');
    this.gLoading.set(true);
    try {
      const offset = append ? this.gItems().length : 0;
      const { items, total } = await searchGiphy(this.gQuery(), this.gKind(), offset);
      this.gItems.set(append ? [...this.gItems(), ...items] : items);
      this.gTotal.set(total);
    } catch (e) {
      this.gError.set(errMsg(e));
    } finally {
      this.gLoading.set(false);
    }
  }

  protected setGiphyKind(kind: GiphyKind) {
    this.gKind.set(kind);
    void this.searchGiphy();
  }

  protected openGiphyTab() {
    this.tab.set('giphy');
    if (this.giphyOn && !this.gItems().length) void this.searchGiphy();
  }

  protected async pickGiphy(item: GiphyItem) {
    this.gPicking.set(item.id);
    this.visualError.set('');
    try {
      await this.setVisual(await downloadGiphy(item));
    } catch (e) {
      this.visualError.set(errMsg(e));
    } finally {
      this.gPicking.set('');
    }
  }

  // ------------------------------------------------------------ audio
  protected onAudioInput(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.setAudio(file);
  }

  private async setAudio(file: File, song?: Song) {
    this.audioError.set('');
    if (file.size > CONFIG.maxAudioBytes) {
      this.audioError.set(`El audio pesa ${fmtBytes(file.size)}; el máximo es ${fmtBytes(CONFIG.maxAudioBytes)}.`);
      return;
    }
    if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) {
      this.audioError.set('Elige un archivo de audio (MP3, OGG, M4A, WAV…) o un video con sonido.');
      return;
    }
    this.loadingAudio.set(true);
    this.stop();
    try {
      const buffer = await decodeAudio(file);
      this.audio.set({ name: song ? `${song.title} · ${song.artist}` : file.name, buffer, fromVideo: false, song });
      // las vistas previas suelen empezar en el coro: arrancar un poco adentro
      this.audioStart.set(song ? Math.min(8, Math.max(0, buffer.duration - DEFAULT_SECONDS)) : 0);
      this.durationWanted.set(DEFAULT_SECONDS);
    } catch {
      this.audioError.set('No se pudo leer ese audio. Prueba con MP3, OGG, M4A o WAV.');
    } finally {
      this.loadingAudio.set(false);
    }
  }

  protected useVideoAudio() {
    if (!this.videoAudio) return;
    this.stop();
    this.audio.set({ name: 'Audio del video', buffer: this.videoAudio, fromVideo: true });
    this.durationWanted.set(DEFAULT_SECONDS);
  }

  protected clearAudio() {
    this.stop();
    this.audio.set(null);
  }

  /** Reproduce el tramo elegido (y el video desde su inicio, sincronizado). */
  protected async togglePlay() {
    if (this.playing()) return this.stop();
    const a = this.audio();
    if (!a) return;
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = a.buffer;
    src.connect(ctx.destination);
    src.onended = () => this.stop();
    const from = this.effectiveAudioStart();
    src.start(0, from, this.duration());
    const t0 = ctx.currentTime;
    const tick = () => {
      if (!this.player) return;
      this.playhead.set(from + ctx.currentTime - t0);
      this.player.raf = requestAnimationFrame(tick);
    };
    this.player = { ctx, src, raf: requestAnimationFrame(tick) };
    this.playing.set(true);
    this.stopSongPreview();
    const v = this.previewVideo()?.nativeElement;
    if (v) {
      v.currentTime = this.effectiveVideoStart();
      void v.play();
    }
  }

  /** Al soltar la ventana del fragmento, si estaba sonando, reinicia desde el nuevo punto. */
  protected onFragmentCommit() {
    if (!this.playing()) return;
    this.stop();
    void this.togglePlay();
  }

  protected setFragmentStart(t: number) {
    if (this.audio()?.fromVideo) this.videoStart.set(t);
    else this.audioStart.set(t);
  }

  private stop() {
    if (this.player) {
      this.player.src.onended = null;
      cancelAnimationFrame(this.player.raf);
      try {
        this.player.src.stop();
      } catch {
        /* ya terminó */
      }
      void this.player.ctx.close();
      this.player = null;
    }
    const v = this.previewVideo()?.nativeElement;
    if (v) {
      v.pause();
      v.currentTime = this.effectiveVideoStart();
    }
    this.playing.set(false);
    this.playhead.set(null);
  }

  // ------------------------------------------------------------ canciones
  protected async searchMusic() {
    const q = this.mQuery().trim();
    if (!q) return;
    this.mError.set('');
    this.mLoading.set(true);
    try {
      this.mResults.set(await searchSongs(q));
      this.mSearched.set(true);
    } catch (e) {
      this.mError.set(errMsg(e));
    } finally {
      this.mLoading.set(false);
    }
  }

  protected toggleSongPreview(song: Song) {
    if (this.mListening() === song.id) return this.stopSongPreview();
    this.stopSongPreview();
    this.stop();
    const el = new Audio(song.preview);
    el.onended = () => this.stopSongPreview();
    void el.play();
    this.songPreview = el;
    this.mListening.set(song.id);
  }

  private stopSongPreview() {
    this.songPreview?.pause();
    this.songPreview = null;
    this.mListening.set(null);
  }

  protected async useSong(song: Song) {
    this.stopSongPreview();
    this.mPicking.set(song.id);
    this.audioError.set('');
    try {
      await this.setAudio(await downloadPreview(song), song);
    } catch (e) {
      this.audioError.set(errMsg(e));
    } finally {
      this.mPicking.set(null);
    }
  }

  // ------------------------------------------------------------ ajustes
  protected num(ev: Event): number {
    return Number((ev.target as HTMLInputElement).value);
  }

  protected setDuration(v: number) {
    this.durationWanted.set(v);
  }

  // ------------------------------------------------------------ generar
  protected async generate() {
    const v = this.visual();
    const a = this.audio();
    if (!v || !a || this.busy()) return;
    this.stop();
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    this.clearResult();
    try {
      const r = await createSticker({
        visual: v.file,
        visualInfo: v.info,
        videoStart: this.effectiveVideoStart(),
        audio: a.buffer,
        audioStart: this.effectiveAudioStart(),
        duration: this.duration(),
        fit: this.fit(),
        repeat: this.repeat(),
        onProgress: (label, p) => {
          this.progressLabel.set(label);
          this.progress.set(p);
        },
      });
      const stamp = Date.now().toString(36);
      const webp = new File([r.webp], `sticker-${stamp}.webp`, { type: 'image/webp' });
      const ogg = new File([r.ogg], `sticker-${stamp}.ogg`, { type: 'audio/ogg' });
      this.result.set({
        webp,
        ogg,
        webpUrl: URL.createObjectURL(webp),
        oggUrl: URL.createObjectURL(ogg),
        duration: r.duration,
        quality: r.quality,
      });
      void this.buildVideo();
    } catch (e) {
      this.error.set(errMsg(e));
    } finally {
      this.busy.set(false);
    }
  }

  private async buildVideo() {
    const r = this.result();
    if (!r) return;
    const job = ++this.videoJob;
    this.clearVideo();
    this.videoBusy.set(true);
    this.videoError.set('');
    this.videoProgress.set(0);
    try {
      const { makeStickerVideo } = await import('./lib/video');
      const file = await makeStickerVideo(r.webp, r.ogg, this.videoBg(), (p) => job === this.videoJob && this.videoProgress.set(p));
      if (job !== this.videoJob || this.result() !== r) return; // quedó obsoleto
      this.stickerVideo.set({ file, url: URL.createObjectURL(file) });
    } catch (e) {
      if (job === this.videoJob) this.videoError.set('No se pudo crear el video: ' + errMsg(e));
    } finally {
      if (job === this.videoJob) this.videoBusy.set(false);
    }
  }

  protected setVideoBg(color: string) {
    if (this.videoBg() === color) return;
    this.videoBg.set(color);
    void this.buildVideo();
  }

  private clearVideo() {
    const v = this.stickerVideo();
    if (v) URL.revokeObjectURL(v.url);
    this.stickerVideo.set(null);
  }

  protected async shareVideo() {
    const v = this.stickerVideo();
    if (!v) return;
    try {
      await navigator.share({ files: [v.file], title: 'Video para sticker con sonido' });
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') this.videoError.set('No se pudo compartir: ' + errMsg(e));
    }
  }

  protected downloadVideo() {
    const v = this.stickerVideo();
    if (v) download(v.file);
  }

  private clearResult() {
    this.videoJob++;
    this.videoBusy.set(false);
    this.clearVideo();
    const r = this.result();
    if (!r) return;
    URL.revokeObjectURL(r.webpUrl);
    URL.revokeObjectURL(r.oggUrl);
    this.result.set(null);
  }

  protected playResult(img: HTMLImageElement, audioEl: HTMLAudioElement) {
    const src = img.src;
    img.src = '';
    img.src = src; // reinicia la animación
    audioEl.currentTime = 0;
    void audioEl.play();
  }

  // ------------------------------------------------------------ compartir
  protected async share(which: 'both' | 'sticker' | 'audio') {
    const r = this.result();
    if (!r) return;
    this.notice.set('');
    const files = which === 'both' ? [r.webp, r.ogg] : which === 'sticker' ? [r.webp] : [r.ogg];
    if (navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files, title: 'Sticker con audio' });
      } catch (e) {
        if ((e as DOMException).name !== 'AbortError') this.notice.set('No se pudo compartir: ' + errMsg(e));
      }
      return;
    }
    if (which === 'both' && navigator.canShare?.({ files: [r.webp] })) {
      this.notice.set('Tu navegador solo permite compartir un archivo a la vez: usa los botones de sticker y audio por separado.');
      return;
    }
    files.forEach((f) => download(f));
    this.notice.set(
      'Este navegador no puede compartir archivos directamente, así que se descargaron. Ábrelos o arrástralos a WhatsApp (Web o Escritorio).',
    );
  }

  protected download(which: 'sticker' | 'audio') {
    const r = this.result();
    if (r) download(which === 'sticker' ? r.webp : r.ogg);
  }

  protected readonly fmtBytes = fmtBytes;
  protected fmtSec(s: number) {
    return `${s.toFixed(1)} s`;
  }
}

const WA_ICON =
  'M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z';

/** Duración inicial del fragmento: corta, como en las historias. */
const DEFAULT_SECONDS = 5;

function download(file: File) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
