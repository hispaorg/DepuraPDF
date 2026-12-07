import { CleanedPdfFile } from '../types/pdf';
import { removeContentOutsideFullPageForms } from './pdfContentRemover';

/**
 * Limpia un PDF: en las páginas cuyo original va dentro de un XForm de página completa,
 * elimina todo lo que se dibuja fuera de él. Si no cambia ninguna página, devuelve los
 * bytes originales sin tocar ni reserializar.
 */
export async function cleanPdfAutomatically(
  fileName: string,
  originalBytes: Uint8Array,
  onProgress?: (info: {
    phase: 'clean' | 'save';
    currentPage: number;
    totalPages: number;
    fraction: number;
  }) => void,
): Promise<CleanedPdfFile> {
  const { bytes, pageCount, modifiedPages } = await removeContentOutsideFullPageForms(
    originalBytes,
    (done, total) => {
      onProgress?.({
        phase: done >= total ? 'save' : 'clean',
        currentPage: done,
        totalPages: total,
        fraction: total > 0 ? (done / total) * 0.95 : 0.5,
      });
    },
  );

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    fileName,
    fileSize: originalBytes.byteLength,
    cleanedSize: bytes.byteLength,
    cleanedBytes: bytes,
    pageCount,
    modifiedPages,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
