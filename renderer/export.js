// Export d'un PDF annoté : les annotations des calques visibles sont dessinées
// en vectoriel dans le PDF d'origine. Chaque calque devient un calque PDF
// (Optional Content Group) que l'on peut afficher / masquer dans Acrobat,
// Bluebeam, Foxit…
import { pointsToPath, pointsToPolyline } from './smoothing.js';

const { PDFDocument, StandardFonts, rgb, degrees, LineCapStyle, BlendMode, PDFName, PDFString, PDFHexString, PDFOperator, PDFDict } = window.PDFLib;

function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function arrowGeometry(a) {
  const [p0, p1] = a.points;
  const w = a.width;
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L;
  const head = Math.min(a.head || w * 4 + 6, L * 0.6);
  const bx = p1[0] - ux * head, by = p1[1] - uy * head;
  const px = -uy * head * 0.5, py = ux * head * 0.5;
  return {
    line: [p0, [bx + ux * head * 0.25, by + uy * head * 0.25]],
    tri: [[p1[0], p1[1]], [bx + px, by + py], [bx - px, by - py]],
  };
}

export async function exportAnnotatedPdf(originalBytes, pdfjsDoc, model) {
  const doc = await PDFDocument.load(originalBytes, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(font.getCharacterSet());
  const clean = (s) => [...s].map((ch) => (charset.has(ch.codePointAt(0)) ? ch : '?')).join('');
  const pages = doc.getPages();

  const visibleLayers = model.layers.filter((l) => l.visible);
  const ctx = doc.context;

  // --- Calques PDF (OCG) ---
  const ocgRefs = new Map();
  for (const l of visibleLayers) {
    const ocg = ctx.obj({ Type: 'OCG', Name: PDFHexString.fromText(l.name) });
    ocgRefs.set(l.id, ctx.register(ocg));
  }
  if (ocgRefs.size) {
    const refs = [...ocgRefs.values()];
    let ocProps = doc.catalog.lookupMaybe(PDFName.of('OCProperties'), PDFDict);
    if (ocProps) {
      const ocgs = ocProps.lookup(PDFName.of('OCGs'));
      refs.forEach((r) => ocgs.push(r));
      const d = ocProps.lookup(PDFName.of('D'));
      let order = d.lookup(PDFName.of('Order'));
      if (!order) { order = ctx.obj([]); d.set(PDFName.of('Order'), order); }
      refs.forEach((r) => order.push(r));
    } else {
      doc.catalog.set(PDFName.of('OCProperties'), ctx.obj({
        OCGs: refs,
        D: { Name: PDFString.of("Annotations BEK'_ARCHITECT"), Order: refs, ON: refs, OFF: [] },
      }));
    }
  }

  for (let pi = 0; pi < pages.length; pi++) {
    const annos = model.annotations.filter((a) => a.page === pi + 1);
    if (!annos.length) continue;
    const page = pages[pi];
    const jsPage = await pdfjsDoc.getPage(pi + 1);
    const vp = jsPage.getViewport({ scale: 1 });
    const T = (p) => vp.convertToPdfPoint(p[0], p[1]);
    // chemin SVG pour pdf-lib (qui inverse l'axe Y)
    const flip = (pts) => pts.map((p) => { const q = T(p); return [q[0], -q[1]]; });
    const o = T([0, 0]), ox = T([1, 0]);
    const textAngle = (Math.atan2(ox[1] - o[1], ox[0] - o[0]) * 180) / Math.PI;

    // Ressources : propriétés des calques
    let resources = page.node.Resources();
    if (!resources) { resources = ctx.obj({}); page.node.set(PDFName.of('Resources'), resources); }
    let props = resources.lookupMaybe(PDFName.of('Properties'), PDFDict);
    if (!props) { props = ctx.obj({}); resources.set(PDFName.of('Properties'), props); }

    for (const [li, l] of visibleLayers.entries()) {
      const items = annos.filter((a) => a.layerId === l.id);
      if (!items.length) continue;
      const tag = `BEKoc${li}`;
      props.set(PDFName.of(tag), ocgRefs.get(l.id));
      page.pushOperators(PDFOperator.of('BDC', [PDFName.of('OC'), PDFName.of(tag)]));

      for (const a of items) {
        const color = hexToRgb(a.color);
        if (a.type === 'pen' || a.type === 'highlighter') {
          const pts = flip(a.points);
          const d = pts.length > 2 && !a.straight ? pointsToPath(pts, a.closed, 3) : pointsToPolyline(pts, 3);
          const hl = a.type === 'highlighter';
          page.drawSvgPath(d, {
            x: 0, y: 0,
            borderColor: color, borderWidth: a.width,
            borderOpacity: hl ? a.opacity : 1,
            borderLineCap: hl && a.straight ? LineCapStyle.Butt : LineCapStyle.Round,
            blendMode: hl ? BlendMode.Multiply : undefined,
          });
        } else if (a.type === 'arrow') {
          const g = arrowGeometry(a);
          page.drawSvgPath(pointsToPolyline(flip(g.line), 3), { x: 0, y: 0, borderColor: color, borderWidth: a.width, borderLineCap: LineCapStyle.Round });
          const tri = flip(g.tri);
          page.drawSvgPath(`M${tri.map((p) => p.join(',')).join('L')}Z`, { x: 0, y: 0, color, borderColor: color, borderWidth: a.width * 0.6 });
        } else if (a.type === 'text') {
          const lines = a.text.split('\n').map(clean);
          const size = a.size;
          if (a.bg) {
            const w = Math.max(...lines.map((s) => font.widthOfTextAtSize(s, size)));
            const pad = size * 0.22;
            const x0 = a.x - pad, y0 = a.y - pad * 0.6 + size * 0.05;
            const x1 = a.x + w + pad, y1 = a.y + size * (0.2 + 1.2 * lines.length) + pad * 0.6 - size * 0.15;
            const box = flip([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
            page.drawSvgPath(`M${box.map((p) => p.join(',')).join('L')}Z`, { x: 0, y: 0, color: rgb(1, 1, 1), opacity: 0.88 });
          }
          lines.forEach((line, i) => {
            const base = T([a.x, a.y + size * 0.93 + i * size * 1.2]);
            page.drawText(line, { x: base[0], y: base[1], size, font, color, rotate: degrees(textAngle) });
          });
        }
      }
      page.pushOperators(PDFOperator.of('EMC'));
    }
  }
  return await doc.save();
}
