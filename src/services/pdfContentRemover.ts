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
import { PageInspectionData, PreservedTextBox, ResolvedRemovalRect } from '../types/pdf';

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

function pointInRemovalRect(
  px: number,
  py: number,
  rect: ResolvedRemovalRect,
  tolerance = 1.5,
): boolean {
  const rotDeg = rect.rotation || 0;
  if (Math.abs(rotDeg) < 0.01) {
    return (
      px >= rect.x - tolerance &&
      px <= rect.x + rect.width + tolerance &&
      py >= rect.y - tolerance &&
      py <= rect.y + rect.height + tolerance
    );
  }
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const theta = (-rotDeg * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const dx = px - cx;
  const dy = py - cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return (
    lx >= -rect.width / 2 - tolerance &&
    lx <= rect.width / 2 + tolerance &&
    ly >= -rect.height / 2 - tolerance &&
    ly <= rect.height / 2 + tolerance
  );
}

function clipPolygonToPage(
  poly: [number, number][],
  pageW: number,
  pageH: number,
): [number, number][] {
  const clipEdge = (
    pts: [number, number][],
    inside: (p: [number, number]) => boolean,
    intersect: (a: [number, number], b: [number, number]) => [number, number],
  ): [number, number][] => {
    if (pts.length === 0) return [];
    const out: [number, number][] = [];
    let prev = pts[pts.length - 1];
    for (const curr of pts) {
      const currIn = inside(curr);
      const prevIn = inside(prev);
      if (currIn) {
        if (!prevIn) out.push(intersect(prev, curr));
        out.push(curr);
      } else if (prevIn) {
        out.push(intersect(prev, curr));
      }
      prev = curr;
    }
    return out;
  };

  let res = poly;
  // Left: x >= 0
  res = clipEdge(
    res,
    (p) => p[0] >= 0,
    (a, b) => {
      const t = (0 - a[0]) / (b[0] - a[0] || 1e-9);
      return [0, a[1] + t * (b[1] - a[1])];
    },
  );
  // Right: x <= pageW
  res = clipEdge(
    res,
    (p) => p[0] <= pageW,
    (a, b) => {
      const t = (pageW - a[0]) / (b[0] - a[0] || 1e-9);
      return [pageW, a[1] + t * (b[1] - a[1])];
    },
  );
  // Top: y >= 0
  res = clipEdge(
    res,
    (p) => p[1] >= 0,
    (a, b) => {
      const t = (0 - a[1]) / (b[1] - a[1] || 1e-9);
      return [a[0] + t * (b[0] - a[0]), 0];
    },
  );
  // Bottom: y <= pageH
  res = clipEdge(
    res,
    (p) => p[1] <= pageH,
    (a, b) => {
      const t = (pageH - a[1]) / (b[1] - a[1] || 1e-9);
      return [a[0] + t * (b[0] - a[0]), pageH];
    },
  );

  return res;
}

function pointInPolygon(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isBoxInsideAnyRemoval(
  points: [number, number][],
  removals: ResolvedRemovalRect[],
  minRatio = 0.6,
  pageSize?: { width: number; height: number },
  isOrderedPolygon = false,
): ResolvedRemovalRect | null {
  if (points.length === 0 || removals.length === 0) return null;

  let activePts = points;
  if (pageSize) {
    if (isOrderedPolygon && points.length >= 3) {
      const clipped = clipPolygonToPage(points, pageSize.width, pageSize.height);
      if (clipped.length < 3) return null;
      activePts = clipped;
    } else {
      activePts = points.map(([x, y]) => [
        Math.max(0, Math.min(pageSize.width, x)),
        Math.max(0, Math.min(pageSize.height, y)),
      ]);
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of activePts) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }

  const samplePts: [number, number][] = [];
  const w = maxX - minX;
  const h = maxY - minY;

  if (w < 2 && h < 2) {
    samplePts.push([(minX + maxX) / 2, (minY + maxY) / 2]);
  } else if (w < 3 || h < 3) {
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      samplePts.push([minX + w * t, minY + h * t]);
    }
  } else if (isOrderedPolygon && activePts.length >= 3) {
    const grid = 6;
    for (let ix = 0; ix <= grid; ix++) {
      for (let iy = 0; iy <= grid; iy++) {
        const sx = minX + (w * (ix + 0.5)) / (grid + 1);
        const sy = minY + (h * (iy + 0.5)) / (grid + 1);
        if (pointInPolygon(sx, sy, activePts)) {
          samplePts.push([sx, sy]);
        }
      }
    }
    if (samplePts.length === 0) {
      const cx = activePts.reduce((s, p) => s + p[0], 0) / activePts.length;
      const cy = activePts.reduce((s, p) => s + p[1], 0) / activePts.length;
      samplePts.push([cx, cy]);
    }
  } else {
    const grid = 4;
    for (let ix = 0; ix <= grid; ix++) {
      for (let iy = 0; iy <= grid; iy++) {
        samplePts.push([minX + (w * ix) / grid, minY + (h * iy) / grid]);
      }
    }
  }

  for (const rect of removals) {
    let hits = 0;
    for (const [sx, sy] of samplePts) {
      if (pointInRemovalRect(sx, sy, rect, 2)) {
        hits++;
      }
    }
    if (hits / samplePts.length >= minRatio) {
      return rect;
    }
  }

  return null;
}

function boxIntersectsAnyRemoval(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  removals: ResolvedRemovalRect[],
): boolean {
  for (const r of removals) {
    // Conservative AABB bounding check around rotated rect
    const diag = Math.hypot(r.width, r.height) / 2 + 4;
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    if (
      maxX >= cx - diag &&
      minX <= cx + diag &&
      maxY >= cy - diag &&
      minY <= cy + diag
    ) {
      return true;
    }
  }
  return false;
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

function decodePdfLiteralString(rawText: string): string {
  // Strip outer ( )
  const inner = rawText.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i++;
    if (i >= inner.length) break;
    const esc = inner[i];
    if (esc === 'n') out += '\n';
    else if (esc === 'r') out += '\r';
    else if (esc === 't') out += '\t';
    else if (esc === 'b') out += '\b';
    else if (esc === 'f') out += '\f';
    else if (esc === '(' || esc === ')' || esc === '\\') out += esc;
    else if (esc >= '0' && esc <= '7') {
      let oct = esc;
      if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') {
        oct += inner[++i];
        if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') {
          oct += inner[++i];
        }
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

function encodePdfLiteralString(str: string): string {
  return (
    '(' +
    str
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)') +
    ')'
  );
}

function decodePdfHexString(rawText: string): { decoded: string; isTwoByte: boolean } {
  const hex = rawText.slice(1, -1).replace(/\s+/g, '');
  if (hex.length === 0) return { decoded: '', isTwoByte: false };
  const padded = hex.length % 2 === 1 ? hex + '0' : hex;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    bytes.push(parseInt(padded.slice(i, i + 2), 16));
  }

  // Detect UTF-16BE BOM or 2-byte high-zero pattern
  const isTwoByte =
    bytes.length >= 2 &&
    ((bytes[0] === 0xfe && bytes[1] === 0xff) ||
      (bytes.length % 2 === 0 && bytes[0] === 0 && bytes.some((b, idx) => idx % 2 === 0 && b === 0)));

  if (isTwoByte) {
    let out = '';
    const startIdx = bytes[0] === 0xfe && bytes[1] === 0xff ? 2 : 0;
    for (let i = startIdx; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      if (code > 0) out += String.fromCharCode(code);
    }
    return { decoded: out, isTwoByte: true };
  }

  return {
    decoded: String.fromCharCode(...bytes),
    isTwoByte: false,
  };
}

function encodePdfHexString(str: string, isTwoByte: boolean): string {
  let hex = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i) & 0xffff;
    if (isTwoByte) {
      hex += ((code >> 8) & 0xff).toString(16).padStart(2, '0');
      hex += (code & 0xff).toString(16).padStart(2, '0');
    } else {
      hex += (code & 0xff).toString(16).padStart(2, '0');
    }
  }
  return `<${hex}>`;
}

function extractTextFromOp(op: ContentOp): string {
  const lastOperand = op.operands[op.operands.length - 1];
  if (!lastOperand) return '';
  if (lastOperand.type === 'string') {
    return decodePdfLiteralString(lastOperand.text);
  }
  if (lastOperand.type === 'hex') {
    return decodePdfHexString(lastOperand.text).decoded;
  }
  if (lastOperand.type === 'array') {
    const innerTokens = tokenizeContentStream(lastOperand.raw.subarray(1, -1));
    let out = '';
    for (const t of innerTokens) {
      if (t.type === 'string') out += decodePdfLiteralString(t.text);
      else if (t.type === 'hex') out += decodePdfHexString(t.text).decoded;
    }
    return out;
  }
  return '';
}

function replaceSubstringInTextOp(
  op: ContentOp,
  targetText: string,
): Uint8Array | null {
  const cleanTarget = targetText.trim();
  if (!cleanTarget) return null;

  const operand = op.operands[op.operands.length - 1];
  if (!operand) return null;

  if (operand.type === 'string') {
    const decoded = decodePdfLiteralString(operand.text);
    const idx = decoded.toLowerCase().indexOf(cleanTarget.toLowerCase());
    if (idx === -1) return null;
    const replaced =
      decoded.slice(0, idx) + decoded.slice(idx + cleanTarget.length);
    const outStr = `${encodePdfLiteralString(replaced)} ${op.operator}`;
    return latin1ToBytes(outStr);
  }

  if (operand.type === 'hex') {
    const { decoded, isTwoByte } = decodePdfHexString(operand.text);
    const idx = decoded.toLowerCase().indexOf(cleanTarget.toLowerCase());
    if (idx === -1) return null;
    const replaced =
      decoded.slice(0, idx) + decoded.slice(idx + cleanTarget.length);
    const outStr = `${encodePdfHexString(replaced, isTwoByte)} ${op.operator}`;
    return latin1ToBytes(outStr);
  }

  if (operand.type === 'array' && op.operator === 'TJ') {
    const innerTokens = tokenizeContentStream(operand.raw.subarray(1, -1));
    const full = extractTextFromOp(op);
    const idx = full.toLowerCase().indexOf(cleanTarget.toLowerCase());
    if (idx === -1) return null;

    const matchStart = idx;
    const matchEnd = idx + cleanTarget.length;
    let cursor = 0;
    const rebuiltParts: string[] = [];

    for (const t of innerTokens) {
      if (t.type === 'string' || t.type === 'hex') {
        const isHex = t.type === 'hex';
        const info = isHex
          ? decodePdfHexString(t.text)
          : { decoded: decodePdfLiteralString(t.text), isTwoByte: false };
        const segStart = cursor;
        const segEnd = cursor + info.decoded.length;
        cursor = segEnd;

        if (segEnd > matchStart && segStart < matchEnd) {
          const localStart = Math.max(0, matchStart - segStart);
          const localEnd = Math.min(info.decoded.length, matchEnd - segStart);
          const newText =
            info.decoded.slice(0, localStart) + info.decoded.slice(localEnd);
          rebuiltParts.push(
            isHex
              ? encodePdfHexString(newText, info.isTwoByte)
              : encodePdfLiteralString(newText),
          );
        } else {
          rebuiltParts.push(t.text);
        }
      } else {
        rebuiltParts.push(t.text);
      }
    }

    return latin1ToBytes(`[${rebuiltParts.join(' ')}] TJ`);
  }

  return null;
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

interface GraphicsStateSnapshot {
  ctm: Matrix6;
  fontSize: number;
  leading: number;
}

function filterContentStreamBytes(
  streamBytes: Uint8Array,
  initialCtm: Matrix6,
  viewportTransform: Matrix6,
  pageSize: { width: number; height: number },
  removals: ResolvedRemovalRect[],
  resources: PDFDict | undefined,
  context: PDFContext,
  clonedFormCache: Map<PDFRef, PDFRef>,
  preserved: PreservedTextBox[] = [],
): { bytes: Uint8Array; modified: boolean } {
  if (streamBytes.length === 0 || removals.length === 0) {
    return { bytes: streamBytes, modified: false };
  }

  const tokens = tokenizeContentStream(streamBytes);
  const ops = groupTokensIntoOps(tokens);

  const gsStack: GraphicsStateSnapshot[] = [];
  let ctm: Matrix6 = [...initialCtm];
  let fontSize = 12;
  let leading = 0;
  let inText = false;
  let textMatrix: Matrix6 = [...IDENTITY_MATRIX];
  let textLineMatrix: Matrix6 = [...IDENTITY_MATRIX];

  // Path accumulator
  let pathOps: ContentOp[] = [];
  let pathViewportPoints: [number, number][] = [];
  let pathIsSingleRect = false;

  interface SpanReplacement {
    start: number;
    end: number;
    replacement: Uint8Array;
  }
  const replacements: SpanReplacement[] = [];
  let modified = false;
  const matchedIds = new Set<number>();

  interface DeferredForm {
    op: ContentOp;
    xObj: PDFRawStream;
    xObjRefOrStream: unknown;
    xNameText: string;
    effectiveCtm: Matrix6;
  }
  const deferredFullPageForms: DeferredForm[] = [];

  const markRemoved = (start: number, end: number, replacementBytes?: Uint8Array) => {
    modified = true;
    replacements.push({
      start,
      end,
      replacement: replacementBytes ?? new Uint8Array(0),
    });
  };

  const resetPath = () => {
    pathOps = [];
    pathViewportPoints = [];
    pathIsSingleRect = false;
  };

  const xObjectDict = resources
    ? context.lookupMaybe(resources.get(PDFName.of('XObject')), PDFDict)
    : undefined;

  for (const op of ops) {
    const name = op.operator;

    // Graphics State operators
    if (name === 'q') {
      gsStack.push({ ctm: [...ctm], fontSize, leading });
      continue;
    }
    if (name === 'Q') {
      const snap = gsStack.pop();
      if (snap) {
        ctm = snap.ctm;
        fontSize = snap.fontSize;
        leading = snap.leading;
      }
      continue;
    }
    if (name === 'cm') {
      const nums = getNumOperands(op);
      if (nums.length === 6) {
        ctm = multiplyMatrix(ctm, nums as Matrix6);
      }
      continue;
    }

    // Text object lifecycle
    if (name === 'BT') {
      inText = true;
      textMatrix = [...IDENTITY_MATRIX];
      textLineMatrix = [...IDENTITY_MATRIX];
      continue;
    }
    if (name === 'ET') {
      inText = false;
      continue;
    }

    if (inText) {
      if (name === 'Tf') {
        const nums = getNumOperands(op);
        if (nums.length >= 1) {
          fontSize = Math.abs(nums[nums.length - 1]) || 1;
        }
        continue;
      }
      if (name === 'TL') {
        const nums = getNumOperands(op);
        if (nums.length >= 1) leading = nums[0];
        continue;
      }
      if (name === 'Tm') {
        const nums = getNumOperands(op);
        if (nums.length === 6) {
          textMatrix = nums as Matrix6;
          textLineMatrix = [...textMatrix];
        }
        continue;
      }
      if (name === 'Td' || name === 'TD') {
        const nums = getNumOperands(op);
        if (nums.length >= 2) {
          const [tx, ty] = nums;
          if (name === 'TD') leading = -ty;
          textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, tx, ty]);
          textMatrix = [...textLineMatrix];
        }
        continue;
      }
      if (name === 'T*') {
        textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, 0, -leading]);
        textMatrix = [...textLineMatrix];
        continue;
      }

      if (name === 'Tj' || name === 'TJ' || name === "'" || name === '"') {
        if (name === "'" || name === '"') {
          textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, 0, -leading]);
          textMatrix = [...textLineMatrix];
        }

        const totalM = multiplyMatrix(viewportTransform, multiplyMatrix(ctm, textMatrix));
        const ox = totalM[4];
        const oy = totalM[5];
        const textScaleY = Math.hypot(totalM[2], totalM[3]) || 1;
        const textScaleX = Math.hypot(totalM[0], totalM[1]) || 1;
        const effFontH = Math.max(textScaleY * (fontSize > 0 ? fontSize : 1), 6);
        const effTextStr = extractTextFromOp(op);
        const estWidth = Math.max(effTextStr.length * effFontH * 0.52, textScaleX * 4, 8);

        // Compute horizontal & vertical direction vectors for text box sampling
        const ux = totalM[0] / textScaleX;
        const uy = totalM[1] / textScaleX;
        const vx = totalM[2] / textScaleY;
        const vy = totalM[3] / textScaleY;

        const sampleCount = Math.max(5, Math.min(24, Math.ceil(estWidth / 8)));
        const pts: [number, number][] = [];
        for (let s = 0; s < sampleCount; s++) {
          const frac = sampleCount === 1 ? 0.5 : s / (sampleCount - 1);
          pts.push([
            ox + ux * (estWidth * frac) + vx * effFontH * 0.35,
            oy + uy * (estWidth * frac) + vy * effFontH * 0.35,
          ]);
        }

        // Advance textMatrix roughly along baseline in case another Tj follows
        const advUser = estWidth / (Math.hypot(ctm[0], ctm[1]) * Math.hypot(textMatrix[0], textMatrix[1]) || 1);
        textMatrix = multiplyMatrix(textMatrix, [1, 0, 0, 1, advUser, 0]);

        // Números de página: texto casi horizontal dentro de una zona protegida, nunca se borra.
        if (preserved.length > 0 && Math.abs(uy) < 0.26 && ux > 0) {
          const insidePreserved = preserved.some(
            (box) =>
              pts.filter(
                ([px, py]) =>
                  px >= box.x - 3 &&
                  px <= box.x + box.width + 3 &&
                  py >= box.y - 3 &&
                  py <= box.y + box.height + 3,
              ).length /
                pts.length >=
              0.5,
          );
          if (insidePreserved) continue;
        }

        // Check if text operator intersects any removal rect
        const matchingRects = removals.filter((rect) =>
          pts.some(([px, py]) => pointInRemovalRect(px, py, rect, 3)),
        );

        if (matchingRects.length > 0) {
          // Check how many sample points of this text run fall inside the matched rect
          let fullRemoval = false;
          let partialTargetText: string | null = null;

          for (const rect of matchingRects) {
            const hits = pts.filter(([px, py]) => pointInRemovalRect(px, py, rect, 3)).length;
            const cleanMatched = rect.matchedText.trim();
            const isStrictSubstring =
              cleanMatched.length > 0 &&
              !(cleanMatched.startsWith('(') && cleanMatched.endsWith(')')) &&
              effTextStr.length > cleanMatched.length + 2 &&
              effTextStr.toLowerCase().includes(cleanMatched.toLowerCase());

            if (isStrictSubstring && hits < pts.length) {
              partialTargetText = cleanMatched;
              matchedIds.add(rect.elementId);
            } else if (hits / pts.length >= 0.45) {
              fullRemoval = true;
              matchedIds.add(rect.elementId);
            }
          }

          if (fullRemoval) {
            if (name === "'" || name === '"') {
              // Preserve line advance while stripping text
              markRemoved(op.start, op.end, latin1ToBytes('T*'));
            } else {
              markRemoved(op.start, op.end);
            }
          } else if (partialTargetText) {
            const patched = replaceSubstringInTextOp(op, partialTargetText);
            if (patched) {
              markRemoved(op.start, op.end, patched);
            } else {
              markRemoved(op.start, op.end);
            }
          }
        }
        continue;
      }
    }

    // Path Construction operators
    if (name === 'm' || name === 'l') {
      const nums = getNumOperands(op);
      if (nums.length >= 2) {
        pathOps.push(op);
        pathIsSingleRect = false;
        const [vx, vy] = applyMatrix(viewportTransform, ...applyMatrix(ctm, nums[0], nums[1]));
        pathViewportPoints.push([vx, vy]);
      }
      continue;
    }

    if (name === 're') {
      const nums = getNumOperands(op);
      if (nums.length === 4) {
        pathIsSingleRect = pathOps.length === 0;
        pathOps.push(op);
        const [rx, ry, rw, rh] = nums;
        const corners: [number, number][] = [
          [rx, ry],
          [rx + rw, ry],
          [rx + rw, ry + rh],
          [rx, ry + rh],
        ];
        for (const [cx, cy] of corners) {
          const [vx, vy] = applyMatrix(viewportTransform, ...applyMatrix(ctm, cx, cy));
          pathViewportPoints.push([vx, vy]);
        }
      }
      continue;
    }

    if (name === 'c' || name === 'v' || name === 'y') {
      const nums = getNumOperands(op);
      pathIsSingleRect = false;
      pathOps.push(op);
      for (let k = 0; k + 1 < nums.length; k += 2) {
        const [vx, vy] = applyMatrix(viewportTransform, ...applyMatrix(ctm, nums[k], nums[k + 1]));
        pathViewportPoints.push([vx, vy]);
      }
      continue;
    }

    if (name === 'h') {
      pathOps.push(op);
      continue;
    }

    // Clipping operators: preserve path & reset accumulator
    if (name === 'W' || name === 'W*') {
      resetPath();
      continue;
    }

    // Path Painting operators
    if (
      name === 'S' ||
      name === 's' ||
      name === 'f' ||
      name === 'F' ||
      name === 'f*' ||
      name === 'B' ||
      name === 'B*' ||
      name === 'b' ||
      name === 'b*' ||
      name === 'n'
    ) {
      if (name !== 'n' && pathOps.length > 0 && pathViewportPoints.length > 0) {
        const matchedRect = isBoxInsideAnyRemoval(
          pathViewportPoints,
          removals,
          0.6,
          pageSize,
          pathIsSingleRect,
        );
        if (matchedRect) {
          matchedIds.add(matchedRect.elementId);
          for (const pop of pathOps) {
            markRemoved(pop.start, pop.end);
          }
          markRemoved(op.start, op.end);
        }
      }
      resetPath();
      continue;
    }

    // XObject operator (/Name Do)
    if (name === 'Do' && xObjectDict) {
      const xNameTok = op.operands[op.operands.length - 1];
      if (xNameTok?.type === 'name') {
        const xObjKey = PDFName.of(xNameTok.text.slice(1));
        const xObjRefOrStream = xObjectDict.get(xObjKey);
        const xObj = context.lookup(xObjRefOrStream);

        if (xObj instanceof PDFStream) {
          const subtype = xObj.dict.get(PDFName.of('Subtype'));

          if (subtype === PDFName.of('Image')) {
            const unitCorners: [number, number][] = [
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
            ].map(([ux, uy]) => applyMatrix(viewportTransform, ...applyMatrix(ctm, ux, uy)));

            const matchedImgRect = isBoxInsideAnyRemoval(unitCorners, removals, 0.55);
            if (matchedImgRect) {
              matchedIds.add(matchedImgRect.elementId);
              markRemoved(op.start, op.end);
            }
          } else if (subtype === PDFName.of('Form')) {
            const bboxArr = context.lookupMaybe(xObj.dict.get(PDFName.of('BBox')), PDFArray);
            const matrixArr = context.lookupMaybe(xObj.dict.get(PDFName.of('Matrix')), PDFArray);
            const bbox = parsePdfNumberArray(bboxArr);
            const formMatrixNums = parsePdfNumberArray(matrixArr);
            const formMatrix: Matrix6 =
              formMatrixNums.length === 6 ? (formMatrixNums as Matrix6) : [...IDENTITY_MATRIX];

            if (bbox.length === 4) {
              const effectiveCtm = multiplyMatrix(ctm, formMatrix);
              const formCorners = [
                [bbox[0], bbox[1]],
                [bbox[2], bbox[1]],
                [bbox[0], bbox[3]],
                [bbox[2], bbox[3]],
              ].map(([fx, fy]) =>
                applyMatrix(viewportTransform, ...applyMatrix(effectiveCtm, fx, fy)),
              );

              const matchedFormRect = isBoxInsideAnyRemoval(formCorners, removals, 0.6);
              if (matchedFormRect) {
                matchedIds.add(matchedFormRect.elementId);
                markRemoved(op.start, op.end);
              } else {
                const xs = formCorners.map((p) => p[0]);
                const ys = formCorners.map((p) => p[1]);
                const formW = Math.max(...xs) - Math.min(...xs);
                const formH = Math.max(...ys) - Math.min(...ys);
                const isFullPageForm =
                  formW * formH >= pageSize.width * pageSize.height * 0.85;

                const intersects = boxIntersectsAnyRemoval(
                  Math.min(...xs),
                  Math.min(...ys),
                  Math.max(...xs),
                  Math.max(...ys),
                  removals,
                );

                if (intersects && xObj instanceof PDFRawStream) {
                  if (isFullPageForm) {
                    deferredFullPageForms.push({
                      op,
                      xObj,
                      xObjRefOrStream,
                      xNameText: xNameTok.text,
                      effectiveCtm,
                    });
                  } else {
                    const formBytes = decodePDFRawStream(xObj).decode();
                    const formResources = context.lookupMaybe(
                      xObj.dict.get(PDFName.of('Resources')),
                      PDFDict,
                    );
                    const filteredForm = filterContentStreamBytes(
                      formBytes,
                      effectiveCtm,
                      viewportTransform,
                      pageSize,
                      removals,
                      formResources ?? resources,
                      context,
                      clonedFormCache,
                      preserved,
                    );

                    if (filteredForm.modified) {
                      modified = true;
                      let newFormRef =
                        xObjRefOrStream instanceof PDFRef
                          ? clonedFormCache.get(xObjRefOrStream)
                          : undefined;
                      if (!newFormRef) {
                        const newDict = xObj.dict.clone(context);
                        newDict.delete(PDFName.of('Length'));
                        newDict.delete(PDFName.of('Filter'));
                        newDict.delete(PDFName.of('DecodeParms'));
                        const literalEntries: Record<string, unknown> = {};
                        for (const [k, v] of newDict.entries()) {
                          literalEntries[k.asString().slice(1)] = v;
                        }
                        const newStream = context.flateStream(filteredForm.bytes, literalEntries as never);
                        newFormRef = context.register(newStream);
                        if (xObjRefOrStream instanceof PDFRef) {
                          clonedFormCache.set(xObjRefOrStream, newFormRef);
                        }
                      }
                      const newKey = PDFName.of(`${xNameTok.text.slice(1)}_dep_${Math.random().toString(36).slice(2, 6)}`);
                      xObjectDict.set(newKey, newFormRef);
                      markRemoved(
                        op.start,
                        op.end,
                        latin1ToBytes(`${newKey.asString()} Do`),
                      );
                    }
                  }
                }
              }
            }
          }
        }
      }
      continue;
    }

    // Inline image BI ... EI
    if (name === 'BI_IMAGE') {
      const unitCorners: [number, number][] = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([ux, uy]) => applyMatrix(viewportTransform, ...applyMatrix(ctm, ux, uy)));
      const matchedInline = isBoxInsideAnyRemoval(unitCorners, removals, 0.55);
      if (matchedInline) {
        matchedIds.add(matchedInline.elementId);
        markRemoved(op.start, op.end);
      }
      continue;
    }
  }

  // Only recurse into full-page Form XObjects for elements NOT already matched in the root page stream
  if (deferredFullPageForms.length > 0 && xObjectDict) {
    const unmatchedRemovals = removals.filter((r) => !matchedIds.has(r.elementId));
    if (unmatchedRemovals.length > 0) {
      for (const df of deferredFullPageForms) {
        const formBytes = decodePDFRawStream(df.xObj).decode();
        const formResources = context.lookupMaybe(
          df.xObj.dict.get(PDFName.of('Resources')),
          PDFDict,
        );
        const filteredForm = filterContentStreamBytes(
          formBytes,
          df.effectiveCtm,
          viewportTransform,
          pageSize,
          unmatchedRemovals,
          formResources ?? resources,
          context,
          clonedFormCache,
          preserved,
        );
        if (filteredForm.modified) {
          modified = true;
          let newFormRef =
            df.xObjRefOrStream instanceof PDFRef
              ? clonedFormCache.get(df.xObjRefOrStream)
              : undefined;
          if (!newFormRef) {
            const newDict = df.xObj.dict.clone(context);
            newDict.delete(PDFName.of('Length'));
            newDict.delete(PDFName.of('Filter'));
            newDict.delete(PDFName.of('DecodeParms'));
            const literalEntries: Record<string, unknown> = {};
            for (const [k, v] of newDict.entries()) {
              literalEntries[k.asString().slice(1)] = v;
            }
            const newStream = context.flateStream(filteredForm.bytes, literalEntries as never);
            newFormRef = context.register(newStream);
            if (df.xObjRefOrStream instanceof PDFRef) {
              clonedFormCache.set(df.xObjRefOrStream, newFormRef);
            }
          }
          const newKey = PDFName.of(`${df.xNameText.slice(1)}_dep_${Math.random().toString(36).slice(2, 6)}`);
          xObjectDict.set(newKey, newFormRef);
          markRemoved(
            df.op.start,
            df.op.end,
            latin1ToBytes(`${newKey.asString()} Do`),
          );
        }
      }
    }
  }

  if (!modified || replacements.length === 0) {
    return { bytes: streamBytes, modified: false };
  }

  // Sort replacements and build the new byte stream preserving untouched spans verbatim
  replacements.sort((a, b) => a.start - b.start);

  const chunks: Uint8Array[] = [];
  let cursor = 0;

  for (const rep of replacements) {
    if (rep.start < cursor) continue;
    if (rep.start > cursor) {
      chunks.push(streamBytes.subarray(cursor, rep.start));
    }
    if (rep.replacement.length > 0) {
      chunks.push(rep.replacement);
    }
    cursor = rep.end;
  }
  if (cursor < streamBytes.length) {
    chunks.push(streamBytes.subarray(cursor));
  }

  const totalOutLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const outBytes = new Uint8Array(totalOutLen);
  let outOffset = 0;
  for (const c of chunks) {
    outBytes.set(c, outOffset);
    outOffset += c.length;
  }

  return { bytes: outBytes, modified: true };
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
  viewportTransform: Matrix6,
  pageSize: { width: number; height: number },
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
          ].map(([fx, fy]) => applyMatrix(viewportTransform, ...applyMatrix(effective, fx, fy)));
          // Área visible del XForm dentro de la página.
          const xs = corners.map((c) => Math.min(pageSize.width, Math.max(0, c[0])));
          const ys = corners.map((c) => Math.min(pageSize.height, Math.max(0, c[1])));
          const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
          if (area >= pageSize.width * pageSize.height * 0.85) {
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

/** Anotaciones que se conservan al aislar el XForm: enlaces y campos de formulario. */
const KEPT_ANNOTATION_SUBTYPES = new Set(['/Link', '/Widget']);

export async function removeContentStructurallyFromPdf(
  bytes: Uint8Array,
  pagesInfo: PageInspectionData[],
  removals: ResolvedRemovalRect[],
  preserved: PreservedTextBox[],
  onProgress?: (completedPages: number, totalPages: number) => void,
): Promise<{ bytes: Uint8Array; modifiedPages: number }> {
  const pdfDoc = await PDFDocument.load(bytes);
  let modifiedPages = 0;
  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();

  for (let i = 0; i < pages.length; i++) {
    const pageNumber = i + 1;
    const page = pages[i];
    const pageInfo = pagesInfo[i];
    const { width, height } = page.getSize();
    const viewportTransform: Matrix6 =
      pageInfo?.viewportTransform ?? [1, 0, 0, -1, 0, height];
    const pageSize = { width: pageInfo?.widthPt ?? width, height: pageInfo?.heightPt ?? height };

    // 0. Página con XForm de página completa: se conserva solo el XForm y se borra todo lo demás.
    const pageContents = page.node.Contents();
    const isolated = pageContents
      ? isolateFullPageForms(
          concatStreamsBytes(pageContents, context),
          page.node.Resources(),
          context,
          viewportTransform,
          pageSize,
        )
      : null;
    if (isolated) {
      page.node.set(PDFName.of('Contents'), context.register(context.flateStream(isolated)));
      const annots = page.node.Annots();
      if (annots) {
        const toRemove: PDFRef[] = [];
        for (let a = 0; a < annots.size(); a++) {
          const refOrDict = annots.get(a);
          const annotDict = context.lookupMaybe(refOrDict, PDFDict);
          const subtype = annotDict?.get(PDFName.of('Subtype'))?.toString() ?? '';
          if (refOrDict instanceof PDFRef && !KEPT_ANNOTATION_SUBTYPES.has(subtype)) {
            toRemove.push(refOrDict);
          }
        }
        for (const ref of toRemove) page.node.removeAnnot(ref);
      }
      modifiedPages++;
      onProgress?.(pageNumber, pages.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
      continue;
    }

    const pageRemovals = removals.filter((r) => r.pageNumber === pageNumber);
    if (pageRemovals.length === 0) {
      onProgress?.(pageNumber, pages.length);
      continue;
    }

    let pageModified = false;

    // 1. Filter page content streams
    const contents = page.node.Contents();
    if (contents) {
      const rawBytes = concatStreamsBytes(contents, context);
      const resources = page.node.Resources();
      const clonedFormCache = new Map<PDFRef, PDFRef>();
      const filtered = filterContentStreamBytes(
        rawBytes,
        [...IDENTITY_MATRIX],
        viewportTransform,
        pageSize,
        pageRemovals,
        resources,
        context,
        clonedFormCache,
        preserved.filter((b) => b.pageNumber === pageNumber),
      );

      if (filtered.modified) {
        const newStream = context.flateStream(filtered.bytes);
        const newRef = context.register(newStream);
        page.node.set(PDFName.of('Contents'), newRef);
        pageModified = true;
      }
    }

    // 2. Remove intersecting PDF Annotations (/Annots)
    const annots = page.node.Annots();
    if (annots) {
      const toRemoveRefs: PDFRef[] = [];
      for (let a = 0; a < annots.size(); a++) {
        const refOrDict = annots.get(a);
        const annotDict = context.lookupMaybe(refOrDict, PDFDict);
        if (!annotDict) continue;
        const rectArr = context.lookupMaybe(annotDict.get(PDFName.of('Rect')), PDFArray);
        const rectNums = parsePdfNumberArray(rectArr);
        if (rectNums.length === 4) {
          const [x1, y1, x2, y2] = rectNums;
          const pts = [
            [x1, y1],
            [x2, y1],
            [x1, y2],
            [x2, y2],
          ].map(([ax, ay]) => applyMatrix(viewportTransform, ax, ay));
          if (isBoxInsideAnyRemoval(pts, pageRemovals, 0.55)) {
            if (refOrDict instanceof PDFRef) {
              toRemoveRefs.push(refOrDict);
            }
          }
        }
      }
      for (const ref of toRemoveRefs) {
        page.node.removeAnnot(ref);
      }
      if (toRemoveRefs.length > 0) pageModified = true;
    }

    if (pageModified) modifiedPages++;

    void width;
    onProgress?.(pageNumber, pages.length);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { bytes: await pdfDoc.save(), modifiedPages };
}
