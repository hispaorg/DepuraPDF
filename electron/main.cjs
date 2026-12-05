const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 720,
    minHeight: 560,
    backgroundColor: '#050A18',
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
