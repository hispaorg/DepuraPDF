export interface CleanedPdfFile {
  id: string;
  fileName: string;
  fileSize: number;
  cleanedSize: number;
  cleanedBytes: Uint8Array;
  pageCount: number;
  /** Páginas en las que realmente se modificó el contenido (0 = PDF devuelto intacto). */
  modifiedPages: number;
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
