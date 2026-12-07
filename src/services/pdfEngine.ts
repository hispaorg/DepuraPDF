import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  CleanedPdfFile,
  ExtractedTextItem,
  PageInspectionData,
  PreservedTextBox,
  ResolvedRemovalRect,
} from '../types/pdf';
import { removeContentStructurallyFromPdf } from './pdfContentRemover';

let workerConfigured = false;
function ensurePdfWorkerConfigured() {
  if (workerConfigured) return;
  workerConfigured = true;
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    try {
      pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(
        new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
        { type: 'module' },
      );
      return;
    } catch {
      // Fallback to URL string
    }
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;
}

ensurePdfWorkerConfigured();

export async function inspectPdfBytes(
  bytes: Uint8Array,
  onProgress?: (completedPages: number, totalPages: number) => void,
): Promise<PageInspectionData[]> {
  ensurePdfWorkerConfigured();
  const loadingTask = pdfjsLib.getDocument({
    data: bytes.slice(),
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const pdfDoc = await loadingTask.promise;
  const pages: PageInspectionData[] = [];

  try {
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const textItems: ExtractedTextItem[] = [];

      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || !rawItem.str) continue;
        const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
        const baselineLen = Math.hypot(tx[0], tx[1]) || 1;
        const ux = tx[0] / baselineLen;
        const uy = tx[1] / baselineLen;
        const angleDeg = Number(((Math.atan2(tx[1], tx[0]) * 180) / Math.PI).toFixed(1));
        const fontHeight = Math.max(Math.hypot(tx[2], tx[3]), rawItem.height || 8);
        const w = Math.max(rawItem.width * viewport.scale, 1);

        const cx = tx[4] + ux * (w / 2) + tx[2] * 0.35;
        const cy = tx[5] + uy * (w / 2) + tx[3] * 0.35;

        const p0x = tx[4];
        const p0y = tx[5];
        const p1x = tx[4] + ux * w;
        const p1y = tx[5] + uy * w;
        const p2x = p0x + tx[2] * 0.85;
        const p2y = p0y + tx[3] * 0.85;
        const p3x = p1x + tx[2] * 0.85;
        const p3y = p1y + tx[3] * 0.85;

        const minX = Math.min(p0x, p1x, p2x, p3x);
        const maxX = Math.max(p0x, p1x, p2x, p3x);
        const minY = Math.min(p0y, p1y, p2y, p3y);
        const maxY = Math.max(p0y, p1y, p2y, p3y);

        textItems.push({
          str: rawItem.str,
          x: Number(minX.toFixed(2)),
          y: Number(minY.toFixed(2)),
          width: Number(Math.max(maxX - minX, 2).toFixed(2)),
          height: Number(Math.max(maxY - minY, fontHeight * 1.1, 6).toFixed(2)),
          cx: Number(cx.toFixed(2)),
          cy: Number(cy.toFixed(2)),
          angleDeg,
          baselineWidth: Number(w.toFixed(2)),
        });
      }

      pages.push({
        pageNumber: pageNum,
        widthPt: Number(viewport.width.toFixed(1)),
        heightPt: Number(viewport.height.toFixed(1)),
        viewportTransform: viewport.transform as [
          number,
          number,
          number,
          number,
          number,
          number,
        ],
        textItems,
      });

      onProgress?.(pageNum, pdfDoc.numPages);
    }
  } finally {
    await loadingTask.destroy();
  }

  return pages;
}

/**
 * Indicios reales de marca de agua: texto girado en la esquina inferior derecha.
 * En páginas sin XForm de página completa, sin ellos no se elimina nada.
 */
export function hasWatermarkEvidence(pages: PageInspectionData[]): boolean {
  return pages.some((page) =>
    page.textItems.some(
      (it) =>
        Math.abs(it.angleDeg) >= 15 &&
        it.cx >= page.widthPt * 0.6 &&
        it.cy >= page.heightPt * 0.6 &&
        it.str.trim().length > 0,
    ),
  );
}

// Romanos de i a lxxxix (evita palabras como «civil» o «mil»).
const ROMAN_PAGE = '(?=[ivxl])(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})';
const PAGE_NUMBER_RE = new RegExp(
  '^[-–—\\s]*(?:' +
    // «Página 3», «Pág. 3 de 10», «p. 3», «Page 3 of 10», «Seite 3 von 10»…
    '(?:p[áa]gina|p[áa]g\\.?|p\\.|page|pag\\.?|seite|pagina)\\s*(?:\\d{1,5}|' + ROMAN_PAGE + ')' +
    '(?:\\s*(?:de|of|von|di|/)\\s*\\d{1,5})?' +
    '|' +
    // «3», «3/10», «3 / 10», «3 de 10», «3 of 10»
    '\\d{1,5}(?:\\s*(?:/|de|of|von|di)\\s*\\d{1,5})?' +
    '|' +
    // «iv», «xii»
    ROMAN_PAGE +
    ')[-–—\\s]*$',
  'i',
);

/** ¿El texto es un número de página? («3», «- 3 -», «3/10», «Página 3 de 10», «iv»…) */
export function isPageNumberText(str: string): boolean {
  const s = str.replace(/\s+/g, ' ').trim();
  return s.length > 0 && s.length <= 30 && PAGE_NUMBER_RE.test(s);
}

/**
 * Localiza los números de página de la parte inferior de cada página para que el borrado
 * de la banda inferior no los elimine. Agrupa los textos horizontales por línea, porque
 * «Página 3 de 10» puede llegar troceado en varios elementos.
 */
export function detectPreservedPageNumbers(pages: PageInspectionData[]): PreservedTextBox[] {
  const boxes: PreservedTextBox[] = [];

  for (const page of pages) {
    const h = page.heightPt;
    const candidates = page.textItems
      .filter((it) => it.cy >= h - 45 && Math.abs(it.angleDeg) < 15 && it.str.trim().length > 0)
      .sort((a, b) => a.cy - b.cy || a.x - b.x);

    // Líneas: elementos con centro vertical parecido.
    const lines: ExtractedTextItem[][] = [];
    for (const it of candidates) {
      const line = lines.find((l) => Math.abs(l[0].cy - it.cy) <= Math.max(2, it.height * 0.4));
      if (line) line.push(it);
      else lines.push([it]);
    }

    const addBox = (items: ExtractedTextItem[]) => {
      const minX = Math.min(...items.map((i) => i.x)) - 2;
      const minY = Math.min(...items.map((i) => i.y)) - 2;
      const maxX = Math.max(...items.map((i) => i.x + i.width)) + 2;
      const maxY = Math.max(...items.map((i) => i.y + i.height)) + 2;
      boxes.push({ pageNumber: page.pageNumber, x: minX, y: minY, width: maxX - minX, height: maxY - minY });
    };

    for (const line of lines) {
      line.sort((a, b) => a.x - b.x);
      if (isPageNumberText(line.map((i) => i.str).join(' '))) {
        addBox(line);
        continue;
      }
      // Línea con más texto (p. ej. aviso legal + número): proteger solo los elementos que lo son,
      // o un grupo de elementos contiguos que juntos forman «Página 3 de 10».
      for (let start = 0; start < line.length; start++) {
        for (let end = Math.min(line.length, start + 6); end > start; end--) {
          const group = line.slice(start, end);
          if (isPageNumberText(group.map((i) => i.str).join(' '))) {
            addBox(group);
            start = end - 1;
            break;
          }
        }
      }
    }
  }

  return boxes;
}

export function detectWatermarkRemovals(pages: PageInspectionData[]): ResolvedRemovalRect[] {
  const removals: ResolvedRemovalRect[] = [];

  for (const page of pages) {
    const w = page.widthPt;
    const h = page.heightPt;

    // 1. Banda translúcida inferior (borde inferior completo, ~30 pt de alto)
    removals.push({
      elementId: 1,
      elementName: 'Banda inferior translúcida',
      pageNumber: page.pageNumber,
      x: 0,
      y: Math.max(0, h - 30),
      width: w,
      height: 31,
      rotation: 0,
      matchedText: '(zona gráfica inferior)',
    });

    // 2. Texto en la banda inferior
    const legalItems = page.textItems.filter(
      (it) => it.cy >= h - 30 && Math.abs(it.angleDeg) < 15 && !isPageNumberText(it.str),
    );
    if (legalItems.length > 0) {
      const minX = Math.max(0, Math.min(...legalItems.map((i) => i.x)) - 6);
      const minY = Math.max(0, Math.min(...legalItems.map((i) => i.y)) - 3);
      const maxX = Math.min(w, Math.max(...legalItems.map((i) => i.x + i.width)) + 6);
      const maxY = Math.min(h, Math.max(...legalItems.map((i) => i.y + i.height)) + 3);
      removals.push({
        elementId: 2,
        elementName: 'Texto legal inferior',
        pageNumber: page.pageNumber,
        x: Number(minX.toFixed(1)),
        y: Number(minY.toFixed(1)),
        width: Number(Math.max(20, maxX - minX).toFixed(1)),
        height: Number(Math.max(12, maxY - minY).toFixed(1)),
        rotation: 0,
        matchedText: '(texto legal inferior)',
      });
    } else {
      removals.push({
        elementId: 2,
        elementName: 'Texto legal inferior',
        pageNumber: page.pageNumber,
        x: 0,
        y: Number(Math.max(0, h - 30).toFixed(1)),
        width: w,
        height: 30,
        rotation: 0,
        matchedText: '(texto legal inferior)',
      });
    }

    // 3. Textos diagonales en esquina inferior derecha (detección agnóstica del texto: por ángulo + posición)
    const rotatedCornerItems = page.textItems
      .filter(
        (it) =>
          Math.abs(it.angleDeg) >= 15 &&
          it.cx >= w * 0.6 &&
          it.cy >= h * 0.6 &&
          it.str.trim().length > 0,
      )
      .sort((a, b) => a.cy - b.cy);

    const diagCenterX =
      rotatedCornerItems.length > 0
        ? rotatedCornerItems.reduce((acc, it) => acc + it.cx, 0) / rotatedCornerItems.length + 7
        : w - 43.7;
    const diagCenterY =
      rotatedCornerItems.length > 0
        ? rotatedCornerItems.reduce((acc, it) => acc + it.cy, 0) / rotatedCornerItems.length - 8
        : h - 61.6;
    const diagAngle = rotatedCornerItems[0]?.angleDeg ?? -45;
    const maxDiagTextLen = rotatedCornerItems.reduce(
      (max, it) => Math.max(max, it.baselineWidth ?? it.width),
      0,
    );

    // 3. Rectángulo diagonal negro translúcido
    const diagW = Math.max(296, maxDiagTextLen + 90);
    const diagH = 66;
    removals.push({
      elementId: 3,
      elementName: 'Cinta diagonal translúcida',
      pageNumber: page.pageNumber,
      x: Number((diagCenterX - diagW / 2).toFixed(1)),
      y: Number((diagCenterY - diagH / 2).toFixed(1)),
      width: Number(diagW.toFixed(1)),
      height: diagH,
      rotation: diagAngle,
      matchedText: '(cinta diagonal)',
    });

    // 4 y 5. Textos diagonales variables
    if (rotatedCornerItems.length > 0) {
      rotatedCornerItems.forEach((item, idx) => {
        const trueLen = item.baselineWidth ?? item.width;
        const boxW = Math.max(220, trueLen + 48);
        const boxH = Math.max(28, item.height * 1.45);
        removals.push({
          elementId: 4 + idx,
          elementName: idx === 0 ? 'Texto diagonal superior' : 'Texto diagonal inferior',
          pageNumber: page.pageNumber,
          x: Number((item.cx - boxW / 2).toFixed(1)),
          y: Number((item.cy - boxH / 2).toFixed(1)),
          width: Number(boxW.toFixed(1)),
          height: Number(boxH.toFixed(1)),
          rotation: item.angleDeg,
          matchedText: item.str.trim(),
        });
      });
    } else {
      removals.push(
        {
          elementId: 4,
          elementName: 'Texto diagonal superior',
          pageNumber: page.pageNumber,
          x: Number((w - 160.2).toFixed(1)),
          y: Number((h - 77.4).toFixed(1)),
          width: 220,
          height: 26,
          rotation: -45,
          matchedText: '',
        },
        {
          elementId: 5,
          elementName: 'Texto diagonal inferior',
          pageNumber: page.pageNumber,
          x: Number((w - 135.2).toFixed(1)),
          y: Number((h - 55.4).toFixed(1)),
          width: 215,
          height: 28,
          rotation: -45,
          matchedText: '',
        },
      );
    }
  }

  return removals;
}

export async function cleanPdfAutomatically(
  fileName: string,
  originalBytes: Uint8Array,
  onProgress?: (info: {
    phase: 'inspect' | 'clean' | 'save';
    currentPage: number;
    totalPages: number;
    fraction: number;
  }) => void,
): Promise<CleanedPdfFile> {
  const pages = await inspectPdfBytes(originalBytes, (done, total) => {
    onProgress?.({
      phase: 'inspect',
      currentPage: done,
      totalPages: total,
      fraction: total > 0 ? (done / total) * 0.4 : 0.2,
    });
  });

  // Las páginas con un XForm de página completa se limpian siempre (se borra todo lo que hay
  // fuera de él). Las demás, solo si hay texto girado en la esquina inferior derecha.
  const watermarkDetected = hasWatermarkEvidence(pages);
  const resolvedRemovals = watermarkDetected ? detectWatermarkRemovals(pages) : [];
  const preservedBoxes = watermarkDetected ? detectPreservedPageNumbers(pages) : [];

  const { bytes: cleanedBytes, modifiedPages } = await removeContentStructurallyFromPdf(
    originalBytes,
    pages,
    resolvedRemovals,
    preservedBoxes,
    (done, total) => {
      onProgress?.({
        phase: done >= total ? 'save' : 'clean',
        currentPage: done,
        totalPages: total,
        fraction: total > 0 ? 0.4 + (done / total) * 0.6 : 0.95,
      });
    },
  );

  if (modifiedPages === 0) {
    // Nada que limpiar: se devuelve el PDF original sin tocar ni reserializar.
    onProgress?.({ phase: 'save', currentPage: pages.length, totalPages: pages.length, fraction: 1 });
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      fileName,
      fileSize: originalBytes.byteLength,
      cleanedSize: originalBytes.byteLength,
      cleanedBytes: originalBytes,
      pageCount: pages.length,
      modifiedPages: 0,
      watermarkDetected: false,
    };
  }

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    fileName,
    fileSize: originalBytes.byteLength,
    cleanedSize: cleanedBytes.byteLength,
    cleanedBytes,
    pageCount: pages.length,
    modifiedPages,
    watermarkDetected: true,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
