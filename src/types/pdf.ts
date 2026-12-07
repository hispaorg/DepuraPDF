export interface ExtractedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Centro aproximado del texto en coordenadas PDF (origen superior izquierdo) */
  cx: number;
  cy: number;
  /** Ángulo en grados en el sistema de coordenadas del viewport */
  angleDeg: number;
  /** Longitud real a lo largo de la línea base del texto */
  baselineWidth?: number;
}

export interface PageInspectionData {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  viewportTransform: [number, number, number, number, number, number];
  textItems: ExtractedTextItem[];
}

export interface ResolvedRemovalRect {
  elementId: number;
  elementName: string;
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  matchedText: string;
}

/** Zona (coordenadas del viewport) cuyo texto horizontal nunca se borra: números de página. */
export interface PreservedTextBox {
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CleanedPdfFile {
  id: string;
  fileName: string;
  fileSize: number;
  cleanedSize: number;
  cleanedBytes: Uint8Array;
  pageCount: number;
  /** Páginas en las que realmente se modificó el contenido (0 = sin cambios). */
  modifiedPages: number;
  /** false si no se encontró ninguna marca de agua y el PDF se dejó intacto. */
  watermarkDetected: boolean;
}

export interface ProcessingProgress {
  currentFileIndex: number;
  totalFiles: number;
  currentFileName: string;
  currentPage: number;
  totalPages: number;
  percent: number;
  phaseLabel: string;
}
