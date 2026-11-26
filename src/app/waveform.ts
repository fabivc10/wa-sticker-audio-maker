import { Component, computed, effect, ElementRef, input, OnDestroy, output, signal, viewChild } from '@angular/core';

/** Selector de fragmento estilo Instagram: forma de onda con una ventana arrastrable. */
@Component({
  selector: 'app-waveform',
  template: `
    <div
      #box
      class="wave"
      tabindex="0"
      role="slider"
      aria-label="Fragmento del audio"
      [attr.aria-valuemin]="0"
      [attr.aria-valuemax]="maxStart()"
      [attr.aria-valuenow]="start()"
      [attr.aria-valuetext]="label()"
      (pointerdown)="down($event)"
      (pointermove)="move($event)"
      (pointerup)="up($event)"
      (pointercancel)="up($event)"
      (keydown)="key($event)"
    >
      <canvas #cv></canvas>
    </div>
    <div class="wave-labels">
      <span>{{ label() }}</span>
      <span>Arrastra para elegir el fragmento</span>
    </div>
  `,
})
export class Waveform implements OnDestroy {
  readonly buffer = input.required<AudioBuffer>();
  readonly start = input.required<number>();
  readonly duration = input.required<number>();
  readonly playhead = input<number | null>(null);
  readonly startChange = output<number>();
  /** Se emite al soltar, para reiniciar la reproducción en el nuevo punto. */
  readonly commit = output<void>();

  private readonly box = viewChild.required<ElementRef<HTMLDivElement>>('box');
  private readonly cv = viewChild.required<ElementRef<HTMLCanvasElement>>('cv');
  private readonly width = signal(0);
  private readonly resize = new ResizeObserver(([e]) => this.width.set(e.contentRect.width));
  private drag: { offset: number } | null = null;

  protected readonly total = computed(() => this.buffer().duration);
  protected readonly maxStart = computed(() => Math.max(0, this.total() - this.duration()));
  protected readonly label = computed(() => `${clock(this.start())} – ${clock(this.start() + this.duration())} de ${clock(this.total())}`);

  /** Picos normalizados en alta resolución; se agrupan al dibujar según el ancho. */
  private readonly peaks = computed(() => {
    const buf = this.buffer();
    const n = 1200;
    const out = new Float32Array(n);
    const step = buf.length / n;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) {
        let max = 0;
        const end = Math.min(d.length, Math.floor((i + 1) * step));
        for (let j = Math.floor(i * step); j < end; j += 4) max = Math.max(max, Math.abs(d[j]));
        out[i] = Math.max(out[i], max);
      }
    }
    const top = Math.max(...out) || 1;
    return out.map((v) => v / top);
  });

  constructor() {
    effect(() => this.resize.observe(this.box().nativeElement));
    effect(() => this.draw());
  }

  ngOnDestroy() {
    this.resize.disconnect();
  }

  private draw() {
    const W = this.width();
    const canvas = this.cv().nativeElement;
    const peaks = this.peaks();
    const total = this.total();
    const start = this.start();
    const dur = this.duration();
    const ph = this.playhead();
    if (!W || !total) return;

    const H = 72;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.height = `${H}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);

    const css = getComputedStyle(this.box().nativeElement);
    const accent = css.getPropertyValue('--accent').trim() || '#25d366';
    const muted = (css.getPropertyValue('--muted').trim() || '#8696a0') + '66';
    const text = css.getPropertyValue('--text').trim() || '#fff';

    const x0 = (start / total) * W;
    const x1 = ((start + dur) / total) * W;

    // ventana seleccionada
    ctx.fillStyle = accent + '26';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x0 + 1, 1, Math.max(4, x1 - x0 - 2), H - 2, 10);
    ctx.fill();
    ctx.stroke();

    // barras
    const bar = 3;
    const gap = 2;
    const n = Math.floor(W / (bar + gap));
    for (let i = 0; i < n; i++) {
      const a = Math.floor((i / n) * peaks.length);
      const b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length));
      let v = 0;
      for (let j = a; j < b; j++) v = Math.max(v, peaks[j]);
      const h = Math.max(3, v * (H - 16));
      const x = i * (bar + gap) + gap / 2;
      ctx.fillStyle = x + bar / 2 >= x0 && x + bar / 2 <= x1 ? accent : muted;
      ctx.beginPath();
      ctx.roundRect(x, (H - h) / 2, bar, h, 1.5);
      ctx.fill();
    }

    if (ph !== null) {
      const x = (ph / total) * W;
      ctx.fillStyle = text;
      ctx.fillRect(x - 1, 4, 2, H - 8);
    }
  }

  private timeAt(ev: PointerEvent): number {
    const r = this.box().nativeElement.getBoundingClientRect();
    return ((ev.clientX - r.left) / r.width) * this.total();
  }

  private emit(t: number) {
    this.startChange.emit(Math.round(Math.min(this.maxStart(), Math.max(0, t)) * 10) / 10);
  }

  protected down(ev: PointerEvent) {
    const t = this.timeAt(ev);
    const inside = t >= this.start() && t <= this.start() + this.duration();
    // tocar fuera de la ventana la centra en ese punto
    this.drag = { offset: inside ? t - this.start() : this.duration() / 2 };
    if (!inside) this.emit(t - this.drag.offset);
    this.box().nativeElement.setPointerCapture(ev.pointerId);
  }

  protected move(ev: PointerEvent) {
    if (this.drag) this.emit(this.timeAt(ev) - this.drag.offset);
  }

  protected up(ev: PointerEvent) {
    if (!this.drag) return;
    this.drag = null;
    this.box().nativeElement.releasePointerCapture(ev.pointerId);
    this.commit.emit();
  }

  protected key(ev: KeyboardEvent) {
    const step = ev.shiftKey ? 1 : 0.1;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      this.emit(this.start() + (ev.key === 'ArrowLeft' ? -step : step));
    }
  }
}

function clock(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
}
