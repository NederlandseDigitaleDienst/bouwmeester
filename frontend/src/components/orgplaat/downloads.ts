/**
 * Downloads of the plate as it is on screen (plate and Namen), always in light
 * colours, with the plate title above it. SVG stays editable, PNG is an image,
 * PDF one A4 page for printing. Styles are inlined with colours as plain rgb
 * and RijksSans embedded, so the SVG opens elsewhere too. Nothing is fetched
 * from another host: the font comes from our own origin.
 */

const NS = 'http://www.w3.org/2000/svg';

const EXPORT_PROPS = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'paint-order',
  'text-anchor',
];
const COLOR_PROPS = new Set(['fill', 'stroke']);

let probe: CanvasRenderingContext2D | null = null;
const colorCache: Record<string, string> = {};

/** Any CSS colour (oklch, light-dark, ...) as plain rgb, so other programs read the file too. */
function toPlainColor(color: string): string {
  if (!color || color === 'none' || color.startsWith('url(')) return color;
  if (colorCache[color]) return colorCache[color];
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probe) return color;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  const out = a === 255 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`;
  colorCache[color] = out;
  return out;
}

/** The computed value of a property set to `value` inside `scope` (where the role tokens live). */
function resolved(scope: Element, prop: string, value: string): string {
  const probeEl = document.createElement('span');
  probeEl.style.setProperty(prop, value);
  scope.append(probeEl);
  const v = getComputedStyle(probeEl).getPropertyValue(prop);
  probeEl.remove();
  return v;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

let fontFacePromise: Promise<string> | null = null;

/**
 * The upright RijksSans @font-face with the font inlined as a data URI. The
 * design system loads it from a file on our own origin; anything elsewhere is
 * skipped rather than fetched.
 */
function fontFace(): Promise<string> {
  fontFacePromise ??= (async () => {
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const r of Array.from(rules)) {
        if (!(r instanceof CSSFontFaceRule)) continue;
        if (!/RijksSans/.test(r.style.getPropertyValue('font-family'))) continue;
        if (r.style.getPropertyValue('font-style') === 'italic') continue;
        const src = r.style.getPropertyValue('src');
        const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(src);
        if (!m) return r.cssText;
        if (m[1].startsWith('data:')) return r.cssText;
        const url = new URL(m[1], sheet.href ?? location.href);
        if (url.origin !== location.origin) return '';
        const res = await fetch(url);
        if (!res.ok) return '';
        const data = await blobToDataUrl(await res.blob());
        const weight = r.style.getPropertyValue('font-weight');
        return `@font-face{font-family:'RijksSans';src:url(${data}) format('woff2-variations');${weight ? `font-weight:${weight};` : ''}}`;
      }
    }
    return '';
  })().catch(() => '');
  return fontFacePromise;
}

export interface ExportedSvg {
  text: string;
  w: number;
  h: number;
}

/**
 * The plate as a standalone SVG document. `scope` is the element that carries
 * the role tokens; `title` goes above the plate.
 */
export async function exportSvg(svg: SVGSVGElement, scope: Element, title: string): Promise<ExportedSvg> {
  const face = await fontFace();
  const root = document.documentElement;
  const prev = root.style.colorScheme;
  root.style.colorScheme = 'light';
  try {
    const [, , w, h] = (svg.getAttribute('viewBox') ?? '0 0 1200 750').split(' ').map(Number);
    const top = 64;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const a = Array.from(svg.querySelectorAll('*'));
    const b = Array.from(clone.querySelectorAll('*'));
    const drop: Element[] = [];
    a.forEach((src, i) => {
      const cs = getComputedStyle(src);
      const c = b[i];
      if (cs.display === 'none') {
        drop.push(c);
        return;
      }
      c.removeAttribute('class');
      c.removeAttribute('style');
      c.setAttribute(
        'style',
        EXPORT_PROPS.map((p) => {
          const v = cs.getPropertyValue(p);
          return `${p}:${COLOR_PROPS.has(p) ? toPlainColor(v) : v}`;
        }).join(';'),
      );
      if (cs.textTransform === 'uppercase' && c.tagName === 'text') c.textContent = (c.textContent ?? '').toUpperCase();
    });
    drop.forEach((c) => c.remove());

    const out = document.createElementNS(NS, 'svg');
    out.setAttribute('xmlns', NS);
    out.setAttribute('viewBox', `0 0 ${w} ${h + top}`);
    out.setAttribute('width', String(w));
    out.setAttribute('height', String(h + top));
    const style = document.createElementNS(NS, 'style');
    style.textContent = face;
    out.append(style);
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(w));
    bg.setAttribute('height', String(h + top));
    bg.setAttribute('fill', toPlainColor(resolved(scope, 'color', 'var(--surface)')));
    out.append(bg);
    const head = document.createElementNS(NS, 'text');
    head.setAttribute('x', '40');
    head.setAttribute('y', '44');
    head.setAttribute('fill', toPlainColor(resolved(scope, 'color', 'var(--ink)')));
    head.setAttribute(
      'style',
      `font-family:${getComputedStyle(scope).fontFamily};` +
        `font-size:${resolved(scope, 'font-size', 'var(--primitives-font-size-300)')};` +
        `font-weight:${resolved(scope, 'font-weight', 'var(--primitives-font-weight-body-bold)')}`,
    );
    head.textContent = title;
    out.append(head);
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('transform', `translate(0,${top})`);
    Array.from(clone.childNodes).forEach((n) => g.append(n));
    out.append(g);
    return {
      text: '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(out),
      w,
      h: h + top,
    };
  } finally {
    root.style.colorScheme = prev;
  }
}

async function toCanvas({ text, w, h }: ExportedSvg, scale: number): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  await img.decode();
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  cv.getContext('2d')?.drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}

/** A one-page PDF around a JPEG, on A4 in the orientation of the plate. */
export function pdfFromJpeg(jpeg: Uint8Array, pxW: number, pxH: number): Blob {
  const [pw, ph] = pxW > pxH ? [842, 595] : [595, 842];
  const m = 24;
  const k = Math.min((pw - 2 * m) / pxW, (ph - 2 * m) / pxH);
  const dw = +(pxW * k).toFixed(2);
  const dh = +(pxH * k).toFixed(2);
  const x = +((pw - dw) / 2).toFixed(2);
  const y = +((ph - dh) / 2).toFixed(2);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const at: number[] = [];
  let len = 0;
  const put = (v: string | Uint8Array) => {
    const u = typeof v === 'string' ? enc.encode(v) : v;
    parts.push(u);
    len += u.length;
  };
  const obj = (n: number, body: () => void) => {
    at[n] = len;
    put(`${n} 0 obj\n`);
    body();
    put('\nendobj\n');
  };
  const draw = `q ${dw} 0 0 ${dh} ${x} ${y} cm /Im0 Do Q`;
  put('%PDF-1.4\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () =>
    put(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
    ),
  );
  obj(4, () => {
    put(
      `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    );
    put(jpeg);
    put('\nendstream');
  });
  obj(5, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
  const xref = len;
  put(
    `xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => String(at[n]).padStart(10, '0') + ' 00000 n \n').join('')}` +
      `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}

export function saveFile(name: string, blob: Blob): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function canvasBlob(cv: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    cv.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas leeg'))), type, quality),
  );
}

export type PlateFormat = 'svg' | 'png' | 'pdf';

/** Download the plate in one of the three formats. `base` is the file name without extension. */
export async function downloadPlate(
  format: PlateFormat,
  svg: SVGSVGElement,
  scope: Element,
  title: string,
  base: string,
): Promise<void> {
  const file = await exportSvg(svg, scope, title);
  if (format === 'svg') {
    saveFile(base + '.svg', new Blob([file.text], { type: 'image/svg+xml' }));
    return;
  }
  const cv = await toCanvas(file, format === 'pdf' ? 2.5 : 2);
  if (format === 'png') {
    saveFile(base + '.png', await canvasBlob(cv, 'image/png'));
    return;
  }
  const jpeg = new Uint8Array(await (await canvasBlob(cv, 'image/jpeg', 0.92)).arrayBuffer());
  saveFile(base + '.pdf', pdfFromJpeg(jpeg, cv.width, cv.height));
}
