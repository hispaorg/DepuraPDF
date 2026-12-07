# DepuraPDF para macOS

Aplicación de escritorio que limpia PDFs en tu propio equipo: elimina todo lo que se ha dibujado
encima de las páginas originales (marcas de agua, bandas, sellos, avisos) editando la estructura
interna del PDF. Los archivos nunca salen del ordenador.

Esta rama (`mac-arm64`) es la versión para **macOS con chip Apple** (M1 o posterior, macOS 12 o
superior). La versión para Windows está en la rama `main`.

## Cómo funciona

1. **Abre la app y suelta tus PDF** en el recuadro central, o haz clic en él para elegirlos. Puedes
   añadir varios a la vez. Solo se aceptan en ese recuadro: soltarlos en otra par2. **DepuraPDF revisa cada página.** Muchas herramientas que añaden marcas de agua o sellos meten
   la página original en un bloque que la dibuja entera (un *XForm*) y pintan lo suyo encima.
   - **Si la página tiene ese bloque**, se conserva solo él y se borra todo lo que se dibuja fuera:
     textos, bandas, imágenes y anotaciones como sellos o notas. Se mantienen los enlaces y los
     campos de formulario. Lo que hay dentro del original, incluidos su pie y su número de página,
     no se toca.
   - **Si no lo tiene**, o fuera de él no hay nada, la página se deja como está. Si no cambia
     ninguna página, el PDF se devuelve exactamente igual, byte a byte.
e exactamente igual, byte a byte.
3. **Revisa el resultado.** Cada archivo indica cuántas páginas se han modificado o si no ha habido
   cambios. Si un PDF está protegido con contraseña o dañado, se avisa de ese archivo y los demás se
   procesan igualmente. Un lote largo se puede cancelar.
4. **Guarda.** «Descargar PDF» guarda un archivo y «Guardar todos» guarda la lista entera. Se guardan
   con su nombre original en **Descargas → Depura DD-MM-AAAA** (la fecha del día).

Todo el proceso es local: no se sube nada a internet y no se descarga ninguna fuente ni recurso
externo. La interfaz sigue el modo claro u oscuro del sistema.

## Compilar e instalar en el Mac

Necesitas [Node.js](https://nodejs.org) 22.12 o posterior (recomendado 24) y conexión a internet la
primera vez. No hace falta Xcode: macOS ya trae las herramientas para firmar la app y crear el `.dmg`.

1. Descarga el código de esta rama: en GitHub, elige la rama **mac-arm64** y pulsa
   **Code → Download ZIP**. También puedes clonarla con
   `git clone -b mac-arm64 https://github.com/hispaorg/DepuraPDF`
   (la primera vez, macOS te ofrecerá instalar las herramientas de línea de comandos).
2. Abre **Terminal** en la carpeta del proyecto y ejecuta:

   ```sh
   npm ci
   npm run build:mac
   ```

3. Al terminar, en la carpeta `release/` tendrás:
   - `DepuraPDF-<versión>-mac-arm64.dmg`: ábrelo y arrastra DepuraPDF a **Aplicaciones**.
   - `mac-arm64/DepuraPDF.app`: la app ya lista, por si prefieres copiarla directamente.
   - `DepuraPDF-<versión>-mac-arm64.zip`: la misma app comprimida, para pasarla a otro Mac.

Como la compilas en tu propio Mac, se abre sin avisos.

### Si la pasas a otro Mac

La app lleva una firma básica (ad-hoc), pero no está notarizada por Apple. Si la copias a otro Mac
descargándola de internet o por AirDrop, la primera vez macOS avisará de que es de un desarrollador
no identificado: haz clic derecho sobre la app → **Abrir** → **Abrir**. Si dice que está «dañada»,
ejecuta en Terminal:

```sh
xattr -cr /Applications/DepuraPDF.app
```

## Desarrollo

```sh
npm ci
npm run electron:dev   # app con recarga en caliente
npm run lint           # comprobación de tipos (TypeScript estricto)
npm run build          # compila la interfaz en dist/
npm run clean          # borra dist/ y release/
```
