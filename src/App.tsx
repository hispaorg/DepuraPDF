import { useEffect, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderDown,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { CyberBrandLogo } from './components/CyberBrandLogo';
import { getDailyFolderName, saveCleanedFiles, SaveResult } from './services/fileSaver';
import { cleanPdfAutomatically, formatFileSize } from './services/pdfEngine';
import { CleanedPdfFile, ProcessingProgress } from './types/pdf';

/** Traduce el error de pdf.js / pdf-lib a un motivo legible para el usuario. */
function describeProcessingError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : '';
  if (name === 'PasswordException' || name === 'EncryptedPDFError' || /password|encrypt/i.test(message)) {
    return 'protegido con contraseña';
  }
  return 'dañado o no válido';
}


export default function App() {
  const [files, setFiles] = useState<CleanedPdfFile[]>([]);
  const [progress, setProgress] = useState<ProcessingProgress | null>(null);
  const [isBatchExporting, setIsBatchExporting] = useState<boolean>(false);
  const [savingFileId, setSavingFileId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [cancelRequested, setCancelRequested] = useState<boolean>(false);

  const dailyFolderName = getDailyFolderName();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<boolean>(false);

  const isProcessing = progress !== null;

  const handleCancel = () => {
    cancelRef.current = true;
    setCancelRequested(true);
  };

  const handleFilesSelected = async (selected: File[]) => {
    if (isProcessing) return;

    const pdfCandidates = selected.filter(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf',
    );

    if (pdfCandidates.length === 0) {
      setErrorMessage('Selecciona al menos un archivo PDF válido.');
      return;
    }

    setErrorMessage(null);
    setSaveNotice(null);
    cancelRef.current = false;
    setCancelRequested(false);
    const totalFiles = pdfCandidates.length;
    const processedBatch: CleanedPdfFile[] = [];
    const failures: string[] = [];
    let cancelled = false;

    try {
      for (let i = 0; i < totalFiles; i++) {
        if (cancelRef.current) {
          cancelled = true;
          break;
        }

        const f = pdfCandidates[i];
        setProgress({
          currentFileIndex: i + 1,
          totalFiles,
          currentFileName: f.name,
          currentPage: 0,
          totalPages: 0,
          percent: Math.round((i / totalFiles) * 100),
          phaseLabel: 'Leyendo archivo...',
        });

        // Un archivo que falla no debe descartar los que ya se procesaron bien.
        try {
          const buffer = await f.arrayBuffer();
          const bytes = new Uint8Array(buffer);

          const cleaned = await cleanPdfAutomatically(f.name, bytes, (info) => {
            const overallFraction = (i + info.fraction) / totalFiles;
            const phaseLabel =
              info.phase === 'inspect'
                ? 'Analizando estructura del PDF...'
                : info.phase === 'clean'
                  ? 'Eliminando elementos de las páginas...'
                  : 'Generando PDF limpio...';

            setProgress({
              currentFileIndex: i + 1,
              totalFiles,
              currentFileName: f.name,
              currentPage: info.currentPage,
              totalPages: info.totalPages,
              percent: Math.min(99, Math.max(1, Math.round(overallFraction * 100))),
              phaseLabel,
            });
          });

          processedBatch.push(cleaned);
        } catch (err) {
          console.error(`Error procesando «${f.name}»:`, err);
          failures.push(`${f.name} (${describeProcessingError(err)})`);
        }
      }

      if (processedBatch.length > 0) {
        const last = processedBatch[processedBatch.length - 1];
        setProgress({
          currentFileIndex: totalFiles,
          totalFiles,
          currentFileName: last.fileName,
          currentPage: last.pageCount,
          totalPages: last.pageCount,
          percent: 100,
          phaseLabel: 'Limpieza completada',
        });

        await new Promise((resolve) => setTimeout(resolve, 260));
        setFiles((prev) => [...processedBatch, ...prev]);
      }

      if (failures.length > 0) {
        setErrorMessage(
          failures.length === 1
            ? `No se pudo procesar el archivo: ${failures[0]}.`
            : `No se pudieron procesar ${failures.length} archivos: ${failures.join('; ')}.`,
        );
      }

      if (cancelled) {
        setSaveNotice(
          processedBatch.length > 0
            ? `Procesamiento cancelado. Se conservaron ${processedBatch.length} ${processedBatch.length === 1 ? 'archivo ya limpio' : 'archivos ya limpios'}.`
            : 'Procesamiento cancelado.',
        );
      }
    } finally {
      setProgress(null);
      setCancelRequested(false);
    }
  };


  const formatSaveFeedback = (result: SaveResult): string | null => {
    if (result.method === 'cancelled') return null;
    if (result.method === 'electron' && result.directoryPath) {
      return `Guardado en «${result.directoryPath}» con el nombre original.`;
    }
    if (result.method === 'directory-picker') {
      return `Guardado en la carpeta «${result.folderName}» con el nombre original.`;
    }
    return `Descargado en «${result.folderName}.zip» dentro de la carpeta «${result.folderName}».`;
  };

  const handleDownloadFile = async (id: string) => {
    const target = files.find((f) => f.id === id);
    if (!target || savingFileId !== null || isBatchExporting) return;

    setSavingFileId(id);
    setErrorMessage(null);
    setSaveNotice(null);

    try {
      const result = await saveCleanedFiles([target]);
      const notice = formatSaveFeedback(result);
      if (notice) setSaveNotice(notice);
    } catch {
      setErrorMessage('No se pudo guardar el archivo PDF limpio.');
    } finally {
      setSavingFileId(null);
    }
  };

  const handleRemoveFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleClearAll = () => {
    setFiles([]);
    setErrorMessage(null);
    setSaveNotice(null);
  };

  const handleBatchExport = async () => {
    if (files.length === 0 || isBatchExporting || savingFileId !== null) return;
    setIsBatchExporting(true);
    setErrorMessage(null);
    setSaveNotice(null);
    try {
      const result = await saveCleanedFiles(files);
      const notice = formatSaveFeedback(result);
      if (notice) setSaveNotice(notice);
    } catch {
      setErrorMessage(`No se pudo guardar la carpeta «${dailyFolderName}».`);
    } finally {
      setIsBatchExporting(false);
    }
  };

  // Evita que Electron/Chromium navegue al PDF si se suelta fuera de la zona de carga.
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const openFilePicker = () => fileInputRef.current?.click();

  // Props compartidas por las dos zonas de carga (principal y secundaria).
  const dropzoneProps = {
    role: 'button' as const,
    tabIndex: 0,
    onClick: openFilePicker,
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openFilePicker();
      }
    },
    onDragOver: (e: ReactDragEvent<HTMLElement>) => {
      e.preventDefault();
      setIsDragging(true);
    },
    onDragLeave: (e: ReactDragEvent<HTMLElement>) => {
      // Ignora el "leave" al pasar sobre elementos hijos (evita parpadeo).
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragging(false);
    },
    onDrop: (e: ReactDragEvent<HTMLElement>) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFilesSelected(Array.from(e.dataTransfer.files));
      }
    },
  };


  return (
    <div className="min-h-screen flex flex-col cyber-grid-canvas text-slate-100">
      {/* Dark Cyber-Retro Top Banner: App Name & Geometric Emblem Only */}
      <header className="h-16 bg-[#030712]/95 border-b border-cyan-500/25 px-6 flex items-center justify-center shrink-0 backdrop-blur-xs">
        <CyberBrandLogo />
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0 && !isProcessing) {
            handleFilesSelected(Array.from(e.target.files));
          }
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Centered Single-Elevation Cyber-Retro Workspace */}
      <main className="flex-1 flex items-center justify-center px-5 py-10 sm:py-14">
        <div className="w-full max-w-3xl bg-[#0B132B]/90 border border-cyan-500/25 rounded-xl p-6 sm:p-8 space-y-6 shadow-[0_0_50px_rgba(0,229,255,0.07)]">
          {errorMessage && (
            <div role="alert" className="px-4 py-3 rounded-lg bg-red-950/60 border border-red-500/40 text-xs sm:text-sm text-red-200 flex items-center justify-between gap-4">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-xs font-medium text-red-100 underline hover:text-white shrink-0"
              >
                Cerrar
              </button>
            </div>
          )}

          {saveNotice && (
            <div role="status" className="px-4 py-3 rounded-lg bg-cyan-950/50 border border-cyan-500/40 text-xs sm:text-sm text-cyan-100 flex items-center justify-between gap-4">
              <span>{saveNotice}</span>
              <button
                type="button"
                onClick={() => setSaveNotice(null)}
                className="text-xs font-medium text-cyan-200 underline hover:text-white shrink-0"
              >
                Cerrar
              </button>
            </div>
          )}

          {/* State 1: Active Progress Bar */}
          {isProcessing && progress && (
            <section className="py-10 px-4 sm:px-6 space-y-6">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-50 tracking-wide text-balance">
                    {progress.phaseLabel}
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-300 truncate">
                    {progress.currentFileName}
                  </p>
                </div>
                <span className="font-mono text-2xl sm:text-3xl font-semibold text-cyan-300 tabular-nums shrink-0">
                  {progress.percent}%
                </span>
              </div>

              {/* Electric Cyan Progress Track */}
              <div
                className="w-full h-3 bg-[#050A18] border border-cyan-500/35 rounded-sm overflow-hidden"
                role="progressbar"
                aria-valuenow={progress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Progreso de la limpieza"
              >
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-cyan-300 shadow-[0_0_16px_rgba(34,211,238,0.65)] transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-slate-400 tabular-nums">
                <span>
                  Archivo {progress.currentFileIndex} de {progress.totalFiles}
                </span>
                <span>
                  {progress.totalPages > 0
                    ? `Página ${progress.currentPage} de ${progress.totalPages}`
                    : 'Preparando documento...'}
                </span>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={cancelRequested}
                  className="px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white bg-transparent border border-slate-700 hover:border-slate-500 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {cancelRequested ? 'Cancelando al terminar este archivo…' : 'Cancelar'}
                </button>
              </div>
            </section>
          )}

          {/* State 2: Processed Files Ready for Download */}
          {!isProcessing && files.length > 0 && (
            <section className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-cyan-500/20">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-cyan-300">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <h1 className="font-display text-xl font-semibold text-slate-50 tracking-wide">
                      Documentos listos para descargar
                    </h1>
                  </div>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {files.length} {files.length === 1 ? 'archivo limpio' : 'archivos limpios'} · Carpeta {dailyFolderName}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-cyan-200 bg-[#071126] border border-cyan-500/35 hover:border-cyan-400 hover:text-cyan-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Añadir PDF
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white bg-transparent border border-slate-700 hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Vaciar lista
                  </button>
                </div>
              </div>

              {/* Clean Hairline-Separated Processed PDF Rows */}
              <div className="divide-y divide-cyan-500/15">
                {files.map((item) => (
                  <div
                    key={item.id}
                    className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <FileText className="w-5 h-5 text-cyan-400 mt-0.5 shrink-0" />
                      <div className="min-w-0 space-y-1">
                        <div
                          className="text-sm font-medium text-slate-100 truncate"
                          title={item.fileName}
                        >
                          {item.fileName}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                          <span>{item.pageCount} pág.</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {item.watermarkDetected
                              ? `${item.modifiedPages} ${item.modifiedPages === 1 ? 'página modificada' : 'páginas modificadas'}`
                              : 'Sin marca de agua detectada: sin cambios'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatFileSize(item.cleanedSize)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(item.id)}
                        disabled={savingFileId === item.id || isBatchExporting}
                        aria-label={`Descargar ${item.fileName}`}
                        className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 shadow-[0_0_18px_rgba(34,211,238,0.28)]"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        {savingFileId === item.id ? 'Guardando...' : 'Descargar PDF'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(item.id)}
                        className="p-2 text-slate-400 hover:text-red-400 rounded-lg transition-colors"
                        title="Quitar de la lista"
                        aria-label={`Quitar ${item.fileName} de la lista`}
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Batch ZIP Action + Secondary Drop Prompt */}
              <div className="pt-4 border-t border-cyan-500/20 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
                <div
                  {...dropzoneProps}
                  className={`flex-1 px-4 py-2.5 border border-dashed rounded-lg text-xs text-center cursor-pointer transition-colors ${
                    isDragging
                      ? 'border-cyan-300 bg-cyan-400/10 text-cyan-100'
                      : 'border-cyan-500/30 text-slate-400 hover:border-cyan-400/60 hover:text-slate-200'
                  }`}
                >
                  Arrastra más PDFs aquí para procesarlos al instante
                </div>

                {files.length >= 2 && (
                  <button
                    type="button"
                    onClick={handleBatchExport}
                    disabled={isBatchExporting || savingFileId !== null}
                    className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-cyan-100 bg-[#071329] border border-cyan-400/50 hover:bg-cyan-400/15 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <FolderDown className="w-4 h-4 text-cyan-400" />
                    {isBatchExporting
                      ? `Guardando ${dailyFolderName}...`
                      : `Guardar todos en ${dailyFolderName} (${files.length})`}
                  </button>
                )}
              </div>
            </section>
          )}

          {/* State 3: Wide Initial Dropzone */}
          {!isProcessing && files.length === 0 && (
            <section className="space-y-6">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-50 tracking-wide text-center text-balance">
                Arrastra tu PDF y descárgalo limpio
              </h1>

              <div
                {...dropzoneProps}
                className={`relative min-h-[260px] flex flex-col items-center justify-center gap-3 p-10 rounded-xl border-2 border-dashed cursor-pointer transition-all duration-200 ${
                  isDragging
                    ? 'border-cyan-300 bg-cyan-400/12 shadow-[0_0_32px_rgba(0,229,255,0.22)]'
                    : 'border-cyan-500/40 bg-[#071126]/80 hover:border-cyan-400 hover:bg-[#091633]'
                }`}
              >
                {/* Angular Cyber-Retro Corner Ticks */}
                <span className="pointer-events-none absolute top-2.5 left-2.5 w-3.5 h-3.5 border-t-2 border-l-2 border-cyan-400" />
                <span className="pointer-events-none absolute top-2.5 right-2.5 w-3.5 h-3.5 border-t-2 border-r-2 border-cyan-400" />
                <span className="pointer-events-none absolute bottom-2.5 left-2.5 w-3.5 h-3.5 border-b-2 border-l-2 border-cyan-400" />
                <span className="pointer-events-none absolute bottom-2.5 right-2.5 w-3.5 h-3.5 border-b-2 border-r-2 border-cyan-400" />

                <div className="w-12 h-12 rounded-lg bg-cyan-400/10 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
                  <Upload className="w-6 h-6" />
                </div>

                <div className="text-center space-y-1.5">
                  <div className="font-display text-base sm:text-lg font-semibold text-slate-50 tracking-wide">
                    Suelta tus archivos PDF aquí o haz clic para seleccionarlos
                  </div>
                  <div className="text-xs text-slate-400">
                    Admite uno o varios documentos PDF · Procesamiento 100 % local en tu equipo
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
