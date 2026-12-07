# DepuraPDF

Aplicación de escritorio que limpia PDFs en tu propio equipo: elimina las bandas translúcidas y los
textos diagonales de marca de agua editando la estructura interna del PDF. Los archivos nunca salen
del ordenador. Si un PDF no tiene marca de agua, se devuelve sin tocar.

Funciona en **Windows** (x64) y en **macOS con chip Apple** (M1 o posterior, macOS 12 o superior).

## Compilar e instalar

Necesitas [Node.js](https://nodejs.org) 22.12 o posterior (recomendado 24) y conexión a internet la
primera vez (se descargan las dependencias y Electron).

### macOS (Apple Silicon)

1. Descarga el código: botón **Code → Download ZIP** en GitHub y descomprímelo, o clónalo con
   `git clone` (macOS te ofrecerá instalar las herramientas de línea de comandos la primera vez).
2. Abre **Terminal** en la carpeta del proyecto y ejecuta:

   ```sh
   npm ci
   npm run build:mac
   ```

3. Al terminar tendrás en `release/`:
   - `DepuraPDF-<versión>-mac-arm64.dmg`: ábrelo y arrastra DepuraPDF a **Aplicaciones**.
   - `mac-arm64/DepuraPDF.app`: la app ya lista, por si prefieres copiarla directamente.

Como la compilas en tu propio Mac, se abre sin avisos. Si en cambio la descargas ya compilada
(desde GitHub), macOS avisará de que es de un desarrollador no identificado, porque no está
notarizada por Apple: haz clic derecho sobre la app → **Abrir** → **Abrir**. Si dice que está
«dañada», ejecuta en Terminal:

```sh
xattr -cr /Applications/DepuraPDF.app
```

### Windows

En PowerShell, dentro de la carpeta del proyecto:

```powershell
npm.cmd ci
npm.cmd run build:win
```

En `release\` aparecen el instalador (`DepuraPDF Setup <versión>.exe`) y una versión portable.
Se usa `npm.cmd` porque PowerShell bloquea por defecto los scripts `.ps1` como `npm.ps1`.

## Desarrollo

```sh
npm ci
npm run electron:dev   # app con recarga en caliente
npm run lint           # comprobación de tipos (TypeScript estricto)
npm run build          # compila la interfaz en dist/
npm run clean          # borra dist/ y release/
```

Las compilaciones para Mac también se generan en GitHub Actions (workflow **Compilar para macOS**):
el `.dmg` y el `.zip` quedan como artefactos de cada ejecución.
