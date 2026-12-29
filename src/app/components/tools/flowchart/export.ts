/** Downloads: picture, PDF, SVG and a file that can be opened again. */
import { Chart } from './model';
import { toSvg } from './render';
import { saveBlob } from '../../../lib/files';

const fileName = (c: Chart, ext: string) => `${c.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'flowchart'}.${ext}`;

export async function toPng(chart: Chart, scale = 2): Promise<{ blob: Blob; w: number; h: number }> {
  const { svg, w, h } = toSvg(chart);
  const k = Math.min(scale, 10000 / Math.max(w, h), Math.sqrt(60e6 / (w * h)));
  const img = new Image(), url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    img.src = url; await img.decode();
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise<Blob | null>(r => cv.toBlob(r, 'image/png'));
    if (!blob) throw new Error('too large');
    return { blob, w, h };
  } finally { URL.revokeObjectURL(url); }
}
export async function savePng(c: Chart) { saveBlob((await toPng(c)).blob, fileName(c, 'png')); }
export function saveSvg(c: Chart) { saveBlob(toSvg(c).svg, fileName(c, 'svg'), 'image/svg+xml'); }
export function saveFile(c: Chart) { saveBlob(new Blob([JSON.stringify({ flowchart: 1, ...c })], { type: 'application/json' }), fileName(c, 'flowchart')); }
/** One A4 page, turned to suit the chart. */
export async function savePdf(c: Chart) {
  const { blob, w, h } = await toPng(c, 3);
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create(), img = await doc.embedPng(await blob.arrayBuffer());
  const [pw, ph] = w > h ? [841.89, 595.28] : [595.28, 841.89], m = 28;
  const k = Math.min((pw - m * 2) / w, (ph - m * 2) / h, 0.85);
  doc.setTitle(c.name);
  doc.addPage([pw, ph]).drawImage(img, { x: (pw - w * k) / 2, y: ph - m - h * k, width: w * k, height: h * k });
  saveBlob(new Blob([await doc.save() as BlobPart], { type: 'application/pdf' }), fileName(c, 'pdf'));
}
