const { app, BrowserWindow, ipcMain, Menu, nativeTheme } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const isMac = process.platform === 'darwin';

// Colores de la interfaz (mismos que src/index.css) según el tema del sistema.
function themeColors() {
  return nativeTheme.shouldUseDarkColors
    ? { page: '#0d1117', bar: '#151b23', symbols: '#f0f6fc' }
    : { page: '#ffffff', bar: '#f6f8fa', symbols: '#1f2328' };
}

// La barra de título del sistema se funde con la cabecera de la app (32 px; el último píxel es el
// borde de la cabecera). En Windows los botones de minimizar/maximizar/cerrar se dibujan a la derecha;
// en macOS los tres «semáforos» van a la izquierda, centrados en la cabecera.
const TITLE_BAR_HEIGHT = 31;

function titleBarOptions(colors) {
  if (isMac) {
    return { titleBarStyle: 'hidden', trafficLightPosition: { x: 12, y: 10 } };
  }
  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: colors.bar, symbolColor: colors.symbols, height: TITLE_BAR_HEIGHT },
  };
}

function createMainWindow() {
  const colors = themeColors();
  const win = new BrowserWindow({
    width: 760,
    height: 540,
    minWidth: 560,
    minHeight: 400,
    // Mismo fondo que la interfaz para evitar destellos al abrir.
    backgroundColor: colors.page,
    ...titleBarOptions(colors),
    autoHideMenuBar: true,
    title: 'DepuraPDF',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // La ventana nunca debe navegar a otra página (p. ej. al soltar un PDF fuera de la zona de carga)
  // ni abrir ventanas nuevas: la app es una sola pantalla.
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Si el usuario cambia entre tema claro y oscuro, los botones de la ventana lo siguen
  // (en macOS los semáforos ya siguen el tema por sí solos).
  if (!isMac) {
    const onThemeUpdated = () => {
      const c = themeColors();
      win.setTitleBarOverlay({ color: c.bar, symbolColor: c.symbols, height: TITLE_BAR_HEIGHT });
    };
    nativeTheme.on('updated', onThemeUpdated);
    win.on('closed', () => nativeTheme.off('updated', onThemeUpdated));
  }

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

ipcMain.handle('depura:save-files', async (_event, payload) => {
  const rawFolder = typeof payload?.folderName === 'string' ? payload.folderName : '';
  const safeFolderName = path.basename(rawFolder.trim()) || 'Depura';
  const targetDir = path.join(app.getPath('downloads'), safeFolderName);

  await fs.mkdir(targetDir, { recursive: true });

  const incomingFiles = Array.isArray(payload?.files) ? payload.files : [];
  let savedCount = 0;

  for (const item of incomingFiles) {
    const rawName = typeof item?.fileName === 'string' ? item.fileName : 'documento.pdf';
    const safeFileName = path.basename(rawName.trim()) || 'documento.pdf';
    const filePath = path.join(targetDir, safeFileName);
    const buffer = Buffer.from(item.bytes);
    await fs.writeFile(filePath, buffer);
    savedCount += 1;
  }

  return {
    savedCount,
    directoryPath: targetDir,
  };
});

app.whenReady().then(() => {
  // macOS siempre muestra una barra de menús: se deja solo lo esencial (DepuraPDF, Edición, Ventana),
  // sin «Recargar» ni herramientas de desarrollo.
  if (isMac) {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
    );
  }

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
