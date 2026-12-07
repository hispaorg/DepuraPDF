# DepuraPDF para macOS

Aplicación de escritorio que limpia PDFs en tu propio equipo: elimina las marcas de agua diagonales
y la banda inferior que las acompaña editando la estructura interna del PDF. Los archivos nunca
salen del ordenador.

Esta rama (`mac-arm64`) es la versión para **macOS con chip Apple** (M1 o posterior, macOS 12 o
superior). La versión para Windows está en la rama `main`.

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
