import JSZip from 'jszip';
import { CleanedPdfFile } from '../types/pdf';

export interface DepuraDesktopSavePayload {
  folderName: string;
  files: Array<{ fileName: string; bytes: Uint8Array }>;
}

export interface DepuraDesktopSaveResult {
  cancelled?: boolean;
  savedCount: number;
  directoryPath: string;
}

export interface DepuraDesktopBridge {
  platform?: string;
  saveFiles(payload: DepuraDesktopSavePayload): Promise<DepuraDesktopSaveResult>;
}

declare global {
  interface Window {
    depuraDesktop?: DepuraDesktopBridge;
  }
}

interface PickerWritableStream {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

interface PickerFileHandle {
  createWritable(): Promise<PickerWritableStream>;
}

interface PickerDirectoryHandle {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<PickerDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<PickerFileHandle>;
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<PickerDirectoryHandle>;
};

export interface SaveResult {
  method: 'electron' | 'directory-picker' | 'zip' | 'cancelled';
  folderName: string;
  savedCount: number;
  directoryPath?: string;
}

/**
 * Genera el nombre de carpeta diario con formato exacto: "Depura DD-MM-YYYY"
 */
export function getDailyFolderName(date: Date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = String(date.getFullYear());
  return `Depura ${dd}-${mm}-${yyyy}`;
}

/**
 * Conserva el nombre original del archivo PDF sin añadir sufijos como "_limpio",
 * eliminando únicamente posibles rutas o caracteres inválidos en Windows.
 */
export function sanitizePdfFileName(originalName: string): string {
  const base = (originalName.split(/[\\/]/).pop() ?? '').trim();
  const clean = base.replace(/[<>:"|?*]/g, '_');
  if (!clean) return 'documento.pdf';
  return /\.pdf$/i.test(clean) ? clean : `${clean}.pdf`;
}

function deduplicateBatchEntries(
  items: CleanedPdfFile[],
): Array<{ fileName: string; bytes: Uint8Array }> {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const safeName = sanitizePdfFileName(item.fileName);
    const key = safeName.toLowerCase();
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);

    if (count === 0) {
      return { fileName: safeName, bytes: item.cleanedBytes };
    }

    const stem = safeName.replace(/\.pdf$/i, '');
    return {
      fileName: `${stem} (${count + 1}).pdf`,
      bytes: item.cleanedBytes,
    };
  });
}

export async function buildDailyZipBlob(
  items: CleanedPdfFile[],
  folderName: string = getDailyFolderName(),
): Promise<Blob> {
  const entries = deduplicateBatchEntries(items);
  const zip = new JSZip();
  const folder = zip.folder(folderName);

  for (const entry of entries) {
    if (folder) {
      folder.file(entry.fileName, entry.bytes);
    } else {
      zip.file(`${folderName}/${entry.fileName}`, entry.bytes);
    }
  }

  return zip.generateAsync({ type: 'blob' });
}

function triggerZipDownload(blob: Blob, zipFileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = zipFileName;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Guarda uno o varios PDFs limpios conservando su nombre original dentro de la
 * carpeta "Depura DD-MM-YYYY":
 * 1. En Windows (Electron), escribe directamente en Descargas\Depura DD-MM-YYYY\.
 * 2. En navegador compatible fuera de iframe, permite elegir ubicación y crea Depura DD-MM-YYYY\.
 * 3. Como respaldo universal, descarga Depura DD-MM-YYYY.zip con esa carpeta dentro.
 */
export async function saveCleanedFiles(items: CleanedPdfFile[]): Promise<SaveResult> {
  const folderName = getDailyFolderName();
  if (items.length === 0) {
    return { method: 'cancelled', folderName, savedCount: 0 };
  }

  const entries = deduplicateBatchEntries(items);

  // 1. Modo nativo de escritorio (Windows Electron)
  if (typeof window !== 'undefined' && window.depuraDesktop?.saveFiles) {
    const desktopResult = await window.depuraDesktop.saveFiles({
      folderName,
      files: entries,
    });

    if (desktopResult.cancelled) {
      return { method: 'cancelled', folderName, savedCount: 0 };
    }

    return {
      method: 'electron',
      folderName,
      savedCount: desktopResult.savedCount,
      directoryPath: desktopResult.directoryPath,
    };
  }

  // 2. Navegador con File System Access API
  const pickerWin = typeof window !== 'undefined' ? (window as DirectoryPickerWindow) : null;
  if (pickerWin && typeof pickerWin.showDirectoryPicker === 'function') {
    try {
      const rootHandle = await pickerWin.showDirectoryPicker({ mode: 'readwrite' });
      const targetDir = await rootHandle.getDirectoryHandle(folderName, { create: true });

      for (const entry of entries) {
        const fileHandle = await targetDir.getFileHandle(entry.fileName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(new Uint8Array(entry.bytes));
        await writable.close();
      }

      return {
        method: 'directory-picker',
        folderName,
        savedCount: entries.length,
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return { method: 'cancelled', folderName, savedCount: 0 };
      }
      // SecurityError en iframes u otros bloqueos -> respaldo ZIP con la carpeta dentro
    }
  }

  // 3. Respaldo universal: ZIP con la carpeta "Depura DD-MM-YYYY/<nombreOriginal>.pdf"
  const zipBlob = await buildDailyZipBlob(items, folderName);
  triggerZipDownload(zipBlob, `${folderName}.zip`);

  return {
    method: 'zip',
    folderName,
    savedCount: entries.length,
  };
}
