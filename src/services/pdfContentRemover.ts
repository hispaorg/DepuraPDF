/**
 * Limpieza estructural de PDFs: en cada página cuyo contenido dibuja un Form XObject (XForm)
 * que cubre la página entera, se conserva solo ese XForm y se elimina todo lo que se pinta
 * fuera de él (textos, trazados, imágenes, otros XObjects) y las anotaciones, salvo enlaces
 * y campos de formulario. Lo que hay dentro del XForm no se toca.
 */
import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';

type Matrix6 = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix6 = [1, 0, 0, 1, 0, 0];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

interface ContentToken {
  type: 'number' | 'name' | 'string' | 'hex' | 'array' | 'dict' | 'word' | 'inline_image';
  start: number;
  end: number;
  raw: Uint8Array;
  text: string;
}

interface ContentOp {
  start: number;
  end: number;
  operator: string;
  operands: ContentToken[];
}

function isWhitespaceByte(b: number): boolean {
  return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}

function isDelimiterByte(b: number): boolean {
  return (
    b === 0x28 || // (
    b === 0x29 || // )
    b === 0x3c || // <
    b === 0x3e || // >
    b === 0x5b || // [
    b === 0x5d || // ]
    b === 0x7b || // {
    b === 0x7d || // }
    b === 0x2f || // /
    b === 0x25 // %
  );
}

/**
 * Byte -> carácter 1:1 (0x00-0xFF). No usar TextDecoder('latin1'): según el estándar WHATWG
 * es windows-1252 y cambia los bytes 0x80-0x9F por otros caracteres Unicode.
 */
function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return out;
}

/** Carácter -> byte 1:1. No usar TextEncoder: siempre escribe UTF-8 (á -> C3 A1). */
function latin1ToBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function tokenizeContentStream(data: Uint8Array): ContentToken[] {
  const tokens: ContentToken[] = [];
  const len = data.length;
  let i = 0;

  const skipWsAndComments = () => {
    while (i < len) {
      if (isWhitespaceByte(data[i])) {
        i++;
      } else if (data[i] === 0x25) {
        // '%' comment until EOL
        while (i < len && data[i] !== 0x0a && data[i] !== 0x0d) {
          i++;
        }
      } else {
        break;
      }
    }
  };

  while (i < len) {
    skipWsAndComments();
    if (i >= len) break;

    const start = i;
    const ch = data[i];

    // Literal string (...)
    if (ch === 0x28) {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        const b = data[i];
        if (b === 0x5c) {
          // backslash escape
          i += 2;
          continue;
        }
        if (b === 0x28) depth++;
        else if (b === 0x29) depth--;
        i++;
      }
      const raw = data.subarray(start, i);
      tokens.push({ type: 'string', start, end: i, raw, text: bytesToLatin1(raw) });
      continue;
    }

    // Dict <<...>> or Hex string <...>
    if (ch === 0x3c) {
      if (i + 1 < len && data[i + 1] === 0x3c) {
        let depth = 1;
        i += 2;
        while (i < len && depth > 0) {
          if (data[i] === 0x28) {
            // Skip literal strings inside dict
            let sd = 1;
            i++;
            while (i < len && sd > 0) {
              if (data[i] === 0x5c) {
                i += 2;
                continue;
              }
              if (data[i] === 0x28) sd++;
              else if (data[i] === 0x29) sd--;
              i++;
            }
            continue;
          }
          if (data[i] === 0x3c && i + 1 < len && data[i + 1] === 0x3c) {
            depth++;
            i += 2;
          } else if (data[i] === 0x3e && i + 1 < len && data[i + 1] === 0x3e) {
            depth--;
            i += 2;
          } else {
            i++;
          }
        }
        const raw = data.subarray(start, i);
        tokens.push({ type: 'dict', start, end: i, raw, text: bytesToLatin1(raw) });
        continue;
      } else {
        i++;
        while (i < len && data[i] !== 0x3e) i++;
        if (i < len) i++;
        const raw = data.subarray(start, i);
        tokens.push({ type: 'hex', start, end: i, raw, text: bytesToLatin1(raw) });
        continue;
      }
    }

    // Array [...]
    if (ch === 0x5b) {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        const b = data[i];
        if (b === 0x28) {
          let sd = 1;
          i++;
          while (i < len && sd > 0) {
            if (data[i] === 0x5c) {
              i += 2;
              continue;
            }
            if (data[i] === 0x28) sd++;
            else if (data[i] === 0x29) sd--;
            i++;
          }
          continue;
        }
        if (b === 0x3c && i + 1 < len && data[i + 1] !== 0x3c) {
          i++;
          while (i < len && data[i] !== 0x3e) i++;
          if (i < len) i++;
          continue;
        }
        if (b === 0x5b) depth++;
        else if (b === 0x5d) depth--;
        i++;
      }
      const raw = data.subarray(start, i);
      tokens.push({ type: 'array', start, end: i, raw, text: bytesToLatin1(raw) });
      continue;
    }

    // Name /...
    if (ch === 0x2f) {
      i++;
      while (i < len && !isWhitespaceByte(data[i]) && !isDelimiterByte(data[i])) {
        i++;
      }
      const raw = data.subarray(start, i);
      tokens.push({ type: 'name', start, end: i, raw, text: bytesToLatin1(raw) });
      continue;
    }

    // Unmatched delimiter safety advance
    if (isDelimiterByte(ch)) {
      i++;
      const raw = data.subarray(start, i);
      tokens.push({ type: 'word', start, end: i, raw, text: bytesToLatin1(raw) });
      continue;
    }

    // Number or keyword/operator
    while (i < len && !isWhitespaceByte(data[i]) && !isDelimiterByte(data[i])) {
      i++;
    }
    const raw = data.subarray(start, i);
    const text = bytesToLatin1(raw);

    // Handle Inline Image: BI ... ID <single whitespace> <binary data> EI
    if (text === 'BI') {
      // Scan forward for 'ID' followed by whitespace, then 'EI' preceded and followed by whitespace/EOF
      let j = i;
      let foundId = false;
      while (j + 2 < len) {
        if (
          isWhitespaceByte(data[j - 1]) &&
          data[j] === 0x49 &&
          data[j + 1] === 0x44 &&
          isWhitespaceByte(data[j + 2])
        ) {
          foundId = true;
          j += 3;
          break;
        }
        j++;
      }
      if (foundId) {
        while (j + 1 < len) {
          if (
            isWhitespaceByte(data[j - 1]) &&
            data[j] === 0x45 &&
            data[j + 1] === 0x49 &&
            (j + 2 >= len || isWhitespaceByte(data[j + 2]) || isDelimiterByte(data[j + 2]))
          ) {
            i = j + 2;
            const imgRaw = data.subarray(start, i);
            tokens.push({
              type: 'inline_image',
              start,
              end: i,
              raw: imgRaw,
              text: 'BI_IMAGE',
            });
            break;
          }
          j++;
        }
        if (tokens[tokens.length - 1]?.type === 'inline_image') {
          continue;
        }
      }
    }

    const isNum = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text);
    tokens.push({
      type: isNum ? 'number' : 'word',
      start,
      end: i,
      raw,
      text,
    });
  }

  return tokens;
}

function groupTokensIntoOps(tokens: ContentToken[]): ContentOp[] {
  const ops: ContentOp[] = [];
  let operands: ContentToken[] = [];

  for (const tok of tokens) {
    if (tok.type === 'inline_image') {
      if (operands.length > 0) {
        operands = [];
      }
      ops.push({
        start: tok.start,
        end: tok.end,
        operator: 'BI_IMAGE',
        operands: [tok],
      });
      continue;
    }

    if (
      tok.type === 'word' &&
      tok.text !== 'true' &&
      tok.text !== 'false' &&
      tok.text !== 'null'
    ) {
      const start = operands.length > 0 ? operands[0].start : tok.start;
      ops.push({
        start,
        end: tok.end,
        operator: tok.text,
        operands,
      });
      operands = [];
    } else {
      operands.push(tok);
    }
  }

  return ops;
}

function getNumOperands(op: ContentOp): number[] {
  return op.operands.map((o) => parseFloat(o.text)).filter((n) => !Number.isNaN(n));
}

function concatStreamsBytes(
  contents: PDFStream | PDFArray | undefined,
  context: PDFContext,
): Uint8Array {
  if (!contents) return new Uint8Array(0);

  const chunks: Uint8Array[] = [];
  const pushStream = (obj: unknown) => {
    const resolved = obj instanceof PDFRef ? context.lookup(obj) : obj;
    if (resolved instanceof PDFRawStream) {
      chunks.push(decodePDFRawStream(resolved).decode());
    } else if (resolved instanceof PDFStream) {
      chunks.push(resolved.getContents());
    }
  };

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      pushStream(contents.get(i));
    }
  } else {
    pushStream(contents);
  }

  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];

  const totalLen = chunks.reduce((acc, c) => acc + c.length + 1, 0);
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.length;
    combined[offset++] = 0x0a;
  }
  return combined;
}

function parsePdfNumberArray(arr: PDFArray | undefined): number[] {
  if (!arr) return [];
  const res: number[] = [];
  for (let i = 0; i < arr.size(); i++) {
    const item = arr.get(i);
    if (item instanceof PDFNumber) {
      res.push(item.asNumber());
    }
  }
  return res;
}

/** Operadores que pintan algo en la página (todo lo demás es estado gráfico o recorte). */
const PAINTING_OPERATORS = new Set([
  'Tj', 'TJ', "'", '"', 'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'sh', 'BI_IMAGE', 'Do', 'd0', 'd1',
]);

function formatPdfNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return Number(n.toFixed(6)).toString();
}

/**
 * Si el contenido de la página dibuja un Form XObject (XForm) que cubre la página entera,
 * devuelve un contenido nuevo que solo dibuja ese XForm, sin nada de lo que se pinta fuera
 * de él (textos, trazados, imágenes u otros XObjects). Devuelve null si la página no tiene
 * XForm de página completa o si fuera de él no se pinta nada (la página queda intacta).
 */
function isolateFullPageForms(
  streamBytes: Uint8Array,
  resources: PDFDict | undefined,
  context: PDFContext,
  pageBox: { x: number; y: number; width: number; height: number },
): Uint8Array | null {
  if (streamBytes.length === 0 || !resources) return null;
  const xObjectDict = context.lookupMaybe(resources.get(PDFName.of('XObject')), PDFDict);
  if (!xObjectDict) return null;

  const ops = groupTokensIntoOps(tokenizeContentStream(streamBytes));
  const ctmStack: Matrix6[] = [];
  let ctm: Matrix6 = [...IDENTITY_MATRIX];
  const kept: { name: string; ctm: Matrix6 }[] = [];
  let paintsOutside = false;

  for (const op of ops) {
    const name = op.operator;
    if (name === 'q') {
      ctmStack.push([...ctm]);
      continue;
    }
    if (name === 'Q') {
      ctm = ctmStack.pop() ?? [...IDENTITY_MATRIX];
      continue;
    }
    if (name === 'cm') {
      const n = getNumOperands(op);
      if (n.length === 6) ctm = multiplyMatrix(ctm, n as Matrix6);
      continue;
    }
    if (name === 'Do') {
      const nameTok = op.operands[op.operands.length - 1];
      const xObj =
        nameTok?.type === 'name'
          ? context.lookup(xObjectDict.get(PDFName.of(nameTok.text.slice(1))))
          : undefined;
      if (xObj instanceof PDFStream && xObj.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) {
        const bbox = parsePdfNumberArray(context.lookupMaybe(xObj.dict.get(PDFName.of('BBox')), PDFArray));
        const fm = parsePdfNumberArray(context.lookupMaybe(xObj.dict.get(PDFName.of('Matrix')), PDFArray));
        if (bbox.length === 4) {
          const effective = multiplyMatrix(ctm, fm.length === 6 ? (fm as Matrix6) : [...IDENTITY_MATRIX]);
          const corners = [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[1]],
            [bbox[0], bbox[3]],
            [bbox[2], bbox[3]],
          ].map(([fx, fy]) => applyMatrix(effective, fx, fy));
          // Área visible del XForm dentro de la página (CropBox, en espacio de usuario).
          const clampX = (v: number) => Math.min(pageBox.x + pageBox.width, Math.max(pageBox.x, v));
          const clampY = (v: number) => Math.min(pageBox.y + pageBox.height, Math.max(pageBox.y, v));
          const xs = corners.map((c) => clampX(c[0]));
          const ys = corners.map((c) => clampY(c[1]));
          const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
          if (area >= pageBox.width * pageBox.height * 0.85) {
            kept.push({ name: nameTok.text, ctm: [...ctm] });
            continue;
          }
        }
      }
    }
    if (PAINTING_OPERATORS.has(name)) paintsOutside = true;
  }

  if (kept.length === 0 || !paintsOutside) return null;

  const out = kept
    .map((k) => `q ${k.ctm.map(formatPdfNumber).join(' ')} cm ${k.name} Do Q`)
    .join('\n');
  return latin1ToBytes(out + '\n');
}

/** Anotaciones que se conservan: enlaces y campos de formulario. */
const KEPT_ANNOTATION_SUBTYPES = new Set(['/Link', '/Widget']);

export async function removeContentOutsideFullPageForms(
  bytes: Uint8Array,
  onProgress?: (completedPages: number, totalPages: number) => void,
): Promise<{ bytes: Uint8Array; pageCount: number; modifiedPages: number }> {
  const pdfDoc = await PDFDocument.load(bytes);
  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();
  let modifiedPages = 0;

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const contents = page.node.Contents();
    const isolated = contents
      ? isolateFullPageForms(
          concatStreamsBytes(contents, context),
          page.node.Resources(),
          context,
          page.getCropBox(),
        )
      : null;

    if (isolated) {
      page.node.set(PDFName.of('Contents'), context.register(context.flateStream(isolated)));
      const annots = page.node.Annots();
      if (annots) {
        const toRemove: PDFRef[] = [];
        for (let a = 0; a < annots.size(); a++) {
          const refOrDict = annots.get(a);
          const subtype = context.lookupMaybe(refOrDict, PDFDict)?.get(PDFName.of('Subtype'))?.toString() ?? '';
          if (refOrDict instanceof PDFRef && !KEPT_ANNOTATION_SUBTYPES.has(subtype)) toRemove.push(refOrDict);
        }
        for (const ref of toRemove) page.node.removeAnnot(ref);
      }
      modifiedPages++;
    }

    onProgress?.(i + 1, pages.length);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  if (modifiedPages === 0) return { bytes, pageCount: pages.length, modifiedPages: 0 };
  return { bytes: await pdfDoc.save(), pageCount: pages.length, modifiedPages };
}
