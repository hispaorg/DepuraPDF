import { useEffect, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  FolderDown,
  Info,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BrandLogo } from './components/BrandLogo';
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
  const isEmpty = !isProcessing && files.length === 0;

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

  // Los PDFs solo se aceptan en las zonas de carga. En el resto de la ventana el cursor muestra
  // «no permitido» y soltar no hace nada (ni abre el PDF ni navega).
  useEffect(() => {
    const isInDropzone = (e: DragEvent) =>
      e.target instanceof Element && e.target.closest('[data-dropzone]') !== null;
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (!isInDropzone(e) && e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };
    const onDrop = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragenter', onDragOver);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragOver);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const openFilePicker = () => fileInputRef.current?.click();

  // Props compartidas por las dos zonas de carga (principal y secundaria).
  const dropzoneProps = {
    'data-dropzone': '',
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
      e.dataTransfer.dropEffect = 'copy';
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
    <div className="min-h-screen flex flex-col bg-page text-fg">
      {/* Barra de título integrada: sirve solo para mover la ventana (no acepta archivos).
          Los botones de minimizar/maximizar/cerrar los dibuja Windows a la derecha. */}
      <header className="app-titlebar h-8 shrink-0 bg-subtle border-b border-line pl-3 flex items-center">
        <BrandLogo />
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

      <main
        className={`flex-1 w-full mx-auto px-6 py-6 ${isEmpty ? 'flex flex-col gap-3' : 'max-w-3xl space-y-3'}`}
      >
        {errorMessage && (
          <div
            role="alert"
            className="px-3 py-2 rounded-md bg-danger-subtle border border-danger/40 text-xs text-fg flex items-center justify-between gap-4"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-danger shrink-0" aria-hidden="true" />
              {errorMessage}
            </span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="btn-icon btn !h-6 !w-6"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {saveNotice && (
          <div
            role="status"
            className="px-3 py-2 rounded-md bg-accent-subtle border border-accent/40 text-xs text-fg flex items-center justify-between gap-4"
          >
            <span className="flex items-center gap-2">
              <Info className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
              {saveNotice}
            </span>
            <button
              type="button"
              onClick={() => setSaveNotice(null)}
              className="btn-icon btn !h-6 !w-6"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Estado 1: progreso */}
        {isProcessing && progress && (
          <section className="border border-line rounded-md overflow-hidden">
            <div className="px-4 py-2.5 bg-subtle border-b border-line flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-sm font-semibold">{progress.phaseLabel}</h1>
                <p className="text-xs text-fg-muted font-mono truncate">{progress.currentFileName}</p>
              </div>
              <span className="font-mono text-sm font-semibold tabular-nums shrink-0">
                {progress.percent}%
              </span>
            </div>

            <div className="p-4 space-y-3">
              <div
                className="w-full h-2 bg-neutral-muted rounded-full overflow-hidden"
                role="progressbar"
                aria-valuenow={progress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Progreso de la limpieza"
              >
                <div
                  className="h-full bg-accent rounded-full transition-[width] duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-fg-muted tabular-nums">
                  <span>
                    Archivo {progress.currentFileIndex}/{progress.totalFiles}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {progress.totalPages > 0
                      ? `Página ${progress.currentPage}/${progress.totalPages}`
                      : 'Preparando documento...'}
                  </span>
                </div>
                <button type="button" onClick={handleCancel} disabled={cancelRequested} className="btn text-xs">
                  {cancelRequested ? 'Cancelando al terminar este archivo…' : 'Cancelar'}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Estado 2: resultados */}
        {!isProcessing && files.length > 0 && (
          <section className="border border-line rounded-md overflow-hidden">
            <div className="px-4 py-2.5 bg-subtle border-b border-line flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-success shrink-0" aria-hidden="true" />
                  <h1 className="text-sm font-semibold">Documentos listos para descargar</h1>
                </div>
                <p className="text-xs text-fg-muted font-mono tabular-nums">
                  {files.length} {files.length === 1 ? 'archivo limpio' : 'archivos limpios'} · {dailyFolderName}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button type="button" onClick={openFilePicker} className="btn text-xs">
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Añadir PDF
                </button>
                <button type="button" onClick={handleClearAll} className="btn text-xs">
                  Vaciar lista
                </button>
              </div>
            </div>

            <ul>
              {files.map((item) => (
                <li
                  key={item.id}
                  className="px-4 py-2.5 border-t border-line-muted first:border-t-0 hover:bg-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-fg-muted mt-0.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-semibold truncate" title={item.fileName}>
                        {item.fileName}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted font-mono tabular-nums">
                        {item.watermarkDetected ? (
                          <span className="inline-flex items-center h-5 px-2 rounded-full border border-success/40 text-success font-sans font-medium">
                            {item.modifiedPages} {item.modifiedPages === 1 ? 'página modificada' : 'páginas modificadas'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center h-5 px-2 rounded-full border border-line font-sans font-medium">
                            Sin marca de agua: sin cambios
                          </span>
                        )}
                        <span>{item.pageCount} pág.</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatFileSize(item.cleanedSize)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDownloadFile(item.id)}
                      disabled={savingFileId === item.id || isBatchExporting}
                      aria-label={`Descargar ${item.fileName}`}
                      className="btn text-xs"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      {savingFileId === item.id ? 'Guardando...' : 'Descargar PDF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveFile(item.id)}
                      className="btn btn-icon"
                      title="Quitar de la lista"
                      aria-label={`Quitar ${item.fileName} de la lista`}
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            <div className="px-4 py-2.5 bg-subtle border-t border-line flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div
                {...dropzoneProps}
                className={`flex-1 h-7 flex items-center justify-center gap-1.5 px-3 border border-dashed rounded-md text-xs cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-accent bg-accent-subtle text-accent'
                    : 'border-line text-fg-muted hover:border-accent hover:text-fg'
                }`}
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Arrastra más PDFs aquí para procesarlos al instante
              </div>

              {files.length >= 2 && (
                <button
                  type="button"
                  onClick={handleBatchExport}
                  disabled={isBatchExporting || savingFileId !== null}
                  className="btn btn-primary text-xs"
                >
                  <FolderDown className="w-3.5 h-3.5" aria-hidden="true" />
                  {isBatchExporting
                    ? `Guardando ${dailyFolderName}...`
                    : `Guardar todos en ${dailyFolderName} (${files.length})`}
                </button>
              )}
            </div>
          </section>
        )}

        {/* Estado 3: zona de carga inicial */}
        {isEmpty && (
          <section className="flex-1 min-h-0 flex flex-col border border-line rounded-md overflow-hidden">
            <h1 className="sr-only">Limpiar documentos PDF</h1>
            <div className="h-10 shrink-0 bg-subtle border-b border-line flex items-center justify-center">
              <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-full border border-line text-xs text-fg-muted whitespace-nowrap">
                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                Solo PDF · local
              </span>
            </div>

            <div
              {...dropzoneProps}
              className={`flex-1 min-h-[140px] m-3 flex flex-col items-center justify-center gap-2 p-6 rounded-md border border-dashed cursor-pointer transition-colors ${
                isDragging ? 'border-accent bg-accent-subtle' : 'border-line hover:border-accent hover:bg-subtle'
              }`}
            >
              <Upload className={`w-6 h-6 ${isDragging ? 'text-accent' : 'text-fg-muted'}`} aria-hidden="true" />
              <div className="text-center space-y-0.5">
                <div className="text-sm font-semibold">Suelta tus PDF aquí</div>
                <div className="text-xs text-fg-muted">o haz clic para elegirlos</div>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
