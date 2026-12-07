# DepuraPDF para Windows

Aplicación de escritorio que limpia PDFs en tu propio equipo: elimina las marcas de agua diagonales
y la banda inferior que las acompaña editando la estructura interna del PDF. Los archivos nunca
salen del ordenador.

Esta rama (`main`) es la versión para **Windows** (x64). La versión para macOS con chip Apple está
en la rama `mac-arm64`.

## Cómo funciona

1. **Abre la app y suelta tus PDF** en el recuadro central, o haz clic en él para elegirlos. Puedes
   añadir varios a la vez. Solo se aceptan en ese recuadro: soltarlos en otra parte de la ventana no
   hace nada.
2. **DepuraPDF analiza cada página.**
   - **Si la página original va dentro de un XForm** (un bloque que la dibuja entera, como hacen
     muchas herramientas que añaden sellos o marcas encima), se conserva solo ese bloque y se borra
     todo lo que se dibuja fuera de él: textos, bandas, imágenes y anotaciones como sellos. Se
     mantienen los enlaces y los campos de formulario. Lo que hay dentro del original, incluidos
     su pie y su número de página, no se toca.
   - **Si no hay XForm**, busca texto girado en la esquina inferior derecha, que es la señal de que
     hay una marca de agua. Si lo encuentra, borra ese texto diagonal y la banda inferior de la
     página (los últimos 30 puntos: banda translúcida y textos como avisos legales), pero **conserva
     los números de página** («3», «- 3 -», «3/10», «Página 3 de 10», «iv»…).
   - **Si no hay nada que quitar**, el PDF se devuelve exactamente igual, byte a byte.
3. **Revisa el resultado.** Cada archivo indica cuántas páginas se han modificado o si no ha habido
   cambios. Si un PDF está protegido con contraseña o dañado, se avisa de ese archivo y los demás se
   procesan igualmente. Un lote largo se puede cancelar.
4. **Guarda.** «Descargar PDF» guarda un archivo y «Guardar todos» guarda la lista entera. Se guardan
   con su nombre original en **Descargas\Depura DD-MM-AAAA** (la fecha del día).

Todo el proceso es local: no se sube nada a internet y no se descarga ninguna fuente ni recurso
externo. La interfaz sigue el modo claro u oscuro de Windows.

## Compilar e instalar en Windows

Necesitas [Node.js](https://nodejs.org) 22.12 o posterior (recomendado 24) y conexión a internet la
primera vez.

1. Descarga el código: en GitHub pulsa **Code → Download ZIP** y descomprímelo, o clónalo con
   `git clone https://github.com/hispaorg/DepuraPDF`.
2. Abre **PowerShell** en la carpeta del proyecto y ejecuta:

   ```powershell
   npm.cmd ci
   npm.cmd run build:win
   ```

   Se usa `npm.cmd` en lugar de `npm` porque PowerShell bloquea por defecto los scripts `.ps1`
   (como `npm.ps1`). En el Símbolo del sistema (cmd) basta con `npm`.

3. Al terminar, en la carpeta `release\` tendrás:
   - `DepuraPDF Setup <versión>.exe`: el instalador. Permite elegir la carpeta de instalación y crea
     los accesos directos.
   - `DepuraPDF <versión>.exe`: versión portable, que se ejecuta sin instalar.
   - `win-unpacked\DepuraPDF.exe`: la app sin empaquetar, útil para probarla.

### Avisos de Windows

La app no está firmada con un certificado de código. Por eso:

- **SmartScreen** puede mostrar «Windows protegió su PC» al abrir el instalador: pulsa
  **Más información → Ejecutar de todos modos**.
- **Control inteligente de aplicaciones** (Smart App Control), si está activado, bloquea los
  ejecutables sin firmar recién creados, e incluso puede impedir que termine la compilación
  (error `spawn UNKNOWN`). Se puede desactivar en Seguridad de Windows → Control de aplicaciones
  y del explorador; ten en cuenta que en algunas versiones de Windows, una vez desactivado, no se
  puede volver a activar sin reinstalar el sistema.

## Desarrollo

```powershell
npm.cmd ci
npm.cmd run electron:dev   # app con recarga en caliente
npm.cmd run lint           # comprobación de tipos (TypeScript estricto)
npm.cmd run build          # compila la interfaz en dist/
npm.cmd run clean          # borra dist/ y release/
```
