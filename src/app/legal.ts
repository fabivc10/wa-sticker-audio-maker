import { Component, ElementRef, OnDestroy, OnInit, viewChild } from '@angular/core';
import { CONFIG } from './config';

type Doc = 'terminos' | 'privacidad' | 'derechos';
const DOCS: Doc[] = ['terminos', 'privacidad', 'derechos'];

/**
 * Pie de página con los textos legales en diálogos modales.
 * Se pueden abrir con enlaces directos: #terminos, #privacidad, #derechos.
 * Plantilla orientativa: no reemplaza la revisión de un abogado de tu país.
 */
@Component({
  selector: 'app-legal',
  templateUrl: './legal.html',
})
export class Legal implements OnInit, OnDestroy {
  protected readonly cfg = CONFIG;
  protected readonly year = new Date().getFullYear();
  protected readonly owner = CONFIG.legal.owner || 'el responsable de este sitio';
  protected readonly email: string = CONFIG.legal.contactEmail;
  protected readonly jurisdiction: string = CONFIG.legal.jurisdiction;

  private readonly terminos = viewChild.required<ElementRef<HTMLDialogElement>>('terminos');
  private readonly privacidad = viewChild.required<ElementRef<HTMLDialogElement>>('privacidad');
  private readonly derechos = viewChild.required<ElementRef<HTMLDialogElement>>('derechos');
  private readonly dialogs = { terminos: this.terminos, privacidad: this.privacidad, derechos: this.derechos };

  private readonly onHash = () => this.fromHash();

  ngOnInit() {
    window.addEventListener('hashchange', this.onHash);
    queueMicrotask(() => this.fromHash());
  }

  ngOnDestroy() {
    window.removeEventListener('hashchange', this.onHash);
  }

  private fromHash() {
    const id = location.hash.slice(1) as Doc;
    if (DOCS.includes(id)) this.open(id, false);
  }

  open(doc: Doc, pushHash = true) {
    for (const d of DOCS) if (d !== doc) this.dialogs[d]().nativeElement.close();
    const el = this.dialogs[doc]().nativeElement;
    if (!el.open) el.showModal();
    el.scrollTop = 0;
    if (pushHash) history.replaceState(null, '', `#${doc}`);
  }

  protected onClose() {
    if (DOCS.includes(location.hash.slice(1) as Doc)) history.replaceState(null, '', location.pathname + location.search);
  }

  /** Cierra al tocar el fondo oscuro. */
  protected backdrop(ev: MouseEvent) {
    if (ev.target === ev.currentTarget) (ev.currentTarget as HTMLDialogElement).close();
  }
}
