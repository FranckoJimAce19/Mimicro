/**
 * gcode_generator.js
 * Convierte imágenes a G-code para el Plotter DVD
 * Modos: Blanco/Negro y Color RGB (3 canales)
 *
 * ALGORITMOS PRINCIPALES:
 * - Downsampling: redimensiona la imagen a la resolución física real (px/mm)
 *   para reducir tamaño del G-code sin pérdida visible (el trazo del bolígrafo
 *   tiene ancho finito, pxPerMM=4 → 0.25 mm/row).
 * - Serpentina (Bresenham routing): recorre las filas alternando dirección
 *   (izquierda→derecha en filas pares, derecha→izquierda en impares) para
 *   minimizar los desplazamientos en vacío entre trazos.
 * - Run-Length Encoding (RLE): agrupa píxeles oscuros consecutivos en una
 *   misma fila en «tramos» (runs) para generar un solo segmento de dibujo
 *   por tramo, reduciendo drásticamente el número de comandos G1/G0.
 * - Separación RGB: para modo color, cada canal de color se trata como una
 *   capa independiente generando su propio archivo G-code y un archivo
 *   combinado con pausas entre canales para cambio físico de bolígrafo.
 */

/**
 * @constant {Object} GCODE_DEFAULTS
 * @description Valores por defecto para la generación de G-code.
 *   Estos parámetros controlan la geometría, resolución y velocidades
 *   de impresión del plotter. Pueden ser sobrescritos parcialmente
 *   mediante el objeto `options` pasado a las funciones de generación.
 * @property {number} widthMM      - Ancho del área de dibujo en milímetros (~1 pulgada).
 * @property {number} heightMM     - Alto del área de dibujo en milímetros (~1 pulgada).
 * @property {number} threshold    - Umbral de luminosidad para binarización (0–255).
 *                                   Píxeles con valor por debajo del umbral se
 *                                   consideran «oscuros» y se dibujan.
 * @property {number} pixelsPerMM  - Resolución física: cada fila raster ocupa
 *                                   1/pixelsPerMM mm. Valor típico: 4 → 0.25 mm/fila.
 * @property {number} drawSpeed    - Velocidad de dibujo con la pluma bajada (pasos/segundo).
 * @property {number} fastSpeed    - Velocidad de viaje rápido con pluma arriba (pasos/segundo).
 * @property {number} saveInterval - Número de líneas de G-code entre comandos M101
 *                                   de guardado en EEPROM para recuperación ante cortes.
 */
const GCODE_DEFAULTS = {
  widthMM:      25.4,
  heightMM:     25.4,
  threshold:    128,
  pixelsPerMM:  4,
  drawSpeed:    400,
  fastSpeed:    600,
  saveInterval: 50
};

/**
 * Punto de entrada principal para la generación de G-code.
 *
 * ALGORITMO:
 * 1. Fusiona las opciones proporcionadas con los valores por defecto.
 * 2. Calcula la resolución física objetivo en píxeles (targetW × targetH)
 *    a partir de las dimensiones en mm y la resolución px/mm.
 *    Se garantiza un mínimo de 8 píxeles por lado para evitar degeneración.
 * 3. Dibuja la imagen en un canvas offscreen con las dimensiones objetivo;
 *    el navegador realiza un remuestreo (interpolación bicúbica suave)
 *    automáticamente, actuando como filtro anti-aliasing.
 * 4. Extrae los datos de píxeles del canvas (ImageData).
 * 5. Delega en generateColorGcode o generateBWGcode según el modo.
 *
 * @param {HTMLImageElement} imageElement - Elemento <img> del DOM con la imagen
 *   fuente cargada (debe tener complete === true).
 * @param {Object} [options={}] - Opciones que sobrescriben GCODE_DEFAULTS.
 *   Las propiedades reconocidas son las mismas que GCODE_DEFAULTS, más `mode`
 *   ('bw' | 'rgb').
 * @returns {Object} Resultado con la siguiente estructura:
 *   - mode: 'bw' | 'rgb'
 *   - files: Array<{name: string, content: string, color: string, ...}>
 *   - totalLines: number
 *   - preview: Array|Object con segmentos normalizados [0..1] para vista previa
 */
function generateGcode(imageElement, options = {}) {
  const opts = { ...GCODE_DEFAULTS, ...options };

  const targetW = Math.max(8, Math.round(opts.widthMM  * opts.pixelsPerMM));
  const targetH = Math.max(8, Math.round(opts.heightMM * opts.pixelsPerMM));

  const canvas = document.createElement('canvas');
  canvas.width  = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(imageElement, 0, 0, targetW, targetH);

  const imgData = ctx.getImageData(0, 0, targetW, targetH);

  if (opts.mode === 'rgb') {
    return generateColorGcode(imgData, targetW, targetH, opts);
  } else {
    return generateBWGcode(imgData, targetW, targetH, opts);
  }
}

/**
 * Genera G-code en modo Blanco y Negro (monocromo).
 *
 * ALGORITMO:
 * 1. Calcula factores de escala para convertir coordenadas de píxeles a mm.
 * 2. Escribe cabecera con metadatos y comandos de inicialización (G28, M5, T0).
 * 3. Itera cada fila raster en orden serpentina:
 *    - Filas pares: recorrido izquierda → derecha.
 *    - Filas impares: recorrido derecha → izquierda (ahorra desplazamientos G0).
 * 4. Para cada fila, invoca findRuns() que devuelve los tramos de píxeles
 *    oscuros contiguos usando el peso de luminosidad ITU-R BT.601:
 *    L = 0.299·R + 0.587·G + 0.114·B.
 * 5. Por cada tramo genera: G0 (posicionamiento rápido), M3 (bajar pluma),
 *    G1 (dibujar línea a velocidad de dibujo), M5 (subir pluma).
 * 6. Inserta comandos M101 periódicamente para guardado progresivo.
 * 7. Devuelve estructura con archivo, metadatos y preview paths.
 *
 * @param {ImageData} imgData - Datos de píxeles RGBA extraídos del canvas.
 * @param {number} pw - Ancho en píxeles de la imagen rasterizada.
 * @param {number} ph - Alto en píxeles de la imagen rasterizada.
 * @param {Object} opts - Opciones fusionadas (widthMM, heightMM, threshold,
 *   drawSpeed, fastSpeed, saveInterval).
 * @returns {Object} Resultado con:
 *   - mode: 'bw'
 *   - files: [{name, content, color}]
 *   - totalLines: número de líneas G-code generadas
 *   - preview: [{x1, y1, x2, y2}] segmentos en coordenadas normalizadas [0..1]
 */
function generateBWGcode(imgData, pw, ph, opts) {
  const scaleX = opts.widthMM  / pw;
  const scaleY = opts.heightMM / ph;
  const thresh = opts.threshold;

  const lines = [];
  lines.push('; ============================================');
  lines.push('; PLOTTER DVD — G-code Blanco y Negro');
  lines.push(`; Imagen: ${pw}x${ph}px → ${opts.widthMM}x${opts.heightMM}mm`);
  lines.push(`; Umbral: ${thresh}`);
  lines.push('; Generado por PlotterDVD Controller');
  lines.push('; ============================================');
  lines.push('G28       ; Ir al origen');
  lines.push('M5        ; Pluma arriba');
  lines.push('T0        ; Color base');
  lines.push(`$f=${opts.drawSpeed}`);
  lines.push(`$r=${opts.fastSpeed}`);

  const gcodeBody = [];

  for (let row = 0; row < ph; row++) {
    const yMM = (row * scaleY).toFixed(3);
    const ltr = (row % 2 === 0);

    const runs = findRuns(imgData.data, pw, row, thresh, (r,g,b) => (r*299+g*587+b*114)/1000);
    if (runs.length === 0) continue;

    const ordered = ltr ? runs : [...runs].reverse();

    for (const [s, e] of ordered) {
      let x1, x2;
      if (ltr) {
        x1 = (s * scaleX).toFixed(3);
        x2 = (e * scaleX).toFixed(3);
      } else {
        x1 = (e * scaleX).toFixed(3);
        x2 = (s * scaleX).toFixed(3);
      }
      gcodeBody.push(`G0 X${x1} Y${yMM}`);
      gcodeBody.push('M3');
      gcodeBody.push(`G1 X${x2} Y${yMM} F${opts.drawSpeed}`);
      gcodeBody.push('M5');
    }
  }

  const total = gcodeBody.length;
  lines.push(`M100 P${total}`);

  let gcLineNum = 0;
  for (const l of gcodeBody) {
    gcLineNum++;
    if (gcLineNum % opts.saveInterval === 0) {
      lines.push(`M101 P${gcLineNum}`);
    }
    lines.push(l);
  }

  lines.push('M5        ; Pluma arriba final');
  lines.push('G0 X0 Y0  ; Regresar al origen');
  lines.push('M2        ; Fin de programa');

  return {
    mode: 'bw',
    files: [{ name: 'dibujo_bn.gcode', content: lines.join('\n'), color: 'mono', totalLines: total }],
    totalLines: total,
    preview: buildPreviewPaths(imgData, pw, ph, opts, null)
  };
}

/**
 * Genera G-code en modo Color RGB (3 canales independientes).
 *
 * ALGORITMO:
 * 1. Define los 3 canales (Rojo/T1, Verde/T2, Azul/T3) con su función de
 *    extracción de componente y color hexadecimal para previsualización.
 * 2. Itera cada fila raster una sola vez; para cada fila llama a
 *    findRunsRGB() que extrae los tramos oscuros de los 3 canales
 *    simultáneamente (3× más rápido que tres pasadas separadas).
 * 3. Acumula los comandos G0/M3/G1/M5 en acumuladores separados por canal.
 * 4. Por cada canal genera un archivo individual (canal_r.gcode, etc.) con
 *    su propia cabecera, selección de herramienta T1/T2/T3, y M101 periódico.
 * 5. Genera un archivo combinado (color_completo.gcode) que ejecuta los 3
 *    canales en secuencia: Rojo → Pausa (M0) → Verde → Pausa → Azul.
 *    El M0 permite al operador cambiar el bolígrafo físico al color
 *    correspondiente.
 * 6. Devuelve estructura con los 4 archivos (3 individuales + 1 combinado),
 *    metadatos y preview paths por canal.
 *
 * @param {ImageData} imgData - Datos de píxeles RGBA.
 * @param {number} pw - Ancho en píxeles.
 * @param {number} ph - Alto en píxeles.
 * @param {Object} opts - Opciones fusionadas.
 * @returns {Object} Resultado con:
 *   - mode: 'rgb'
 *   - files: Array de objetos archivo (individuales + combinado)
 *   - totalLines: suma de líneas de todos los canales
 *   - preview: {R: [], G: [], B: []} segmentos por canal
 */
function generateColorGcode(imgData, pw, ph, opts) {
  const channels = [
    { name: 'Rojo',  tool: 1, key: 'R', color: '#ff4444', extract: (r,g,b) => r },
    { name: 'Verde', tool: 2, key: 'G', color: '#44ff44', extract: (r,g,b) => g },
    { name: 'Azul',  tool: 3, key: 'B', color: '#4488ff', extract: (r,g,b) => b },
  ];

  const scaleX = opts.widthMM  / pw;
  const scaleY = opts.heightMM / ph;

  const chBodies = { R: [], G: [], B: [] };

  for (let row = 0; row < ph; row++) {
    const yMM = (row * scaleY).toFixed(3);
    const ltr = (row % 2 === 0);
    const runs = findRunsRGB(imgData.data, pw, row, opts.threshold);

    for (const ch of ['R', 'G', 'B']) {
      if (runs[ch].length === 0) continue;
      const ordered = ltr ? runs[ch] : [...runs[ch]].reverse();
      for (const [s, e] of ordered) {
        let x1, x2;
        if (ltr) {
          x1 = (s * scaleX).toFixed(3); x2 = (e * scaleX).toFixed(3);
        } else {
          x1 = (e * scaleX).toFixed(3); x2 = (s * scaleX).toFixed(3);
        }
        chBodies[ch].push(`G0 X${x1} Y${yMM}`);
        chBodies[ch].push('M3');
        chBodies[ch].push(`G1 X${x2} Y${yMM} F${opts.drawSpeed}`);
        chBodies[ch].push('M5');
      }
    }
  }

  const channelFiles = [];
  const previewPaths = buildPreviewPathsRGB(imgData, pw, ph, opts);

  for (const ch of channels) {
    const gcodeBody = chBodies[ch.key];
    const total = gcodeBody.length;

    const lines = [];
    lines.push('; ============================================');
    lines.push(`; PLOTTER DVD — Canal ${ch.name}`);
    lines.push(`; Herramienta: T${ch.tool}`);
    lines.push('; ============================================');
    lines.push(`T${ch.tool}    ; Seleccionar ${ch.name}`);
    lines.push(`$f=${opts.drawSpeed}`);
    lines.push(`M100 P${total}`);

    let gcLineNum = 0;
    for (const l of gcodeBody) {
      gcLineNum++;
      if (gcLineNum % opts.saveInterval === 0) lines.push(`M101 P${gcLineNum}`);
      lines.push(l);
    }
    lines.push('M5');
    lines.push('G0 X0 Y0');

    channelFiles.push({
      name:    `canal_${ch.key.toLowerCase()}.gcode`,
      content: lines.join('\n'),
      color:   ch.key,
      colorHex: ch.color,
      totalLines: total
    });
  }

  const combined = [];
  combined.push('; ============================================');
  combined.push('; PLOTTER DVD — G-code Color Completo (RGB)');
  combined.push(`; Imagen: ${pw}x${ph}px → ${opts.widthMM}x${opts.heightMM}mm`);
  combined.push('; Secuencia: Rojo → Verde → Azul');
  combined.push('; ============================================');
  combined.push('G28');
  combined.push('M5');

  let globalLine = 0;
  const totalAll = channelFiles.reduce((sum, f) => sum + f.totalLines, 0);
  combined.push(`M100 P${totalAll}`);

  for (const file of channelFiles) {
    combined.push('');
    combined.push(`; ─── Canal ${file.color} ───────────────────────`);
    combined.push(`; Cambia al color ${file.color} en el plotter`);
    combined.push('M0    ; Pausa — Confirmar cambio de color');

    for (const l of file.content.split('\n')) {
      if (l.startsWith(';') || l.startsWith('M100') || l.startsWith('G28') ||
          l.startsWith('M5') || l.startsWith('G0 X0') || l === '') continue;
      globalLine++;
      if (globalLine % opts.saveInterval === 0) {
        combined.push(`M101 P${globalLine}`);
      }
      combined.push(l);
    }
    combined.push('M5');
    combined.push('G0 X0 Y0');
  }

  combined.push('T0');
  combined.push('G0 X0 Y0');
  combined.push('M2    ; Fin de programa');

  return {
    mode: 'rgb',
    files: [
      ...channelFiles,
      { name: 'color_completo.gcode', content: combined.join('\n'), color: 'all', totalLines: totalAll }
    ],
    totalLines: totalAll,
    preview: previewPaths
  };
}

/**
 * Encuentra tramos (runs) de píxeles oscuros contiguos en una fila.
 *
 * ALGORITMO (Run-Length Encoding):
 * - Recorre cada columna de la fila aplicando la función de extracción
 *   (por defecto, luminosidad ponderada ITU-R BT.601).
 * - Cuando encuentra un píxel oscuro (valor < threshold) y no estaba
 *   dentro de un tramo, marca el inicio del tramo.
 * - Cuando encuentra un píxel claro y estaba dentro de un tramo,
 *   cierra el tramo y lo añade al array como [start, end].
 * - Al finalizar la fila, si hay un tramo abierto, lo cierra hasta
 *   el último píxel (pw - 1).
 *
 * Esta técnica reduce drásticamente la cantidad de segmentos generados:
 * en vez de un comando por píxel, se genera uno por tramo continuo.
 *
 * @param {Uint8ClampedArray} data - Array RGBA plano (tamaño pw * ph * 4).
 * @param {number} pw - Ancho en píxeles.
 * @param {number} row - Índice de fila a procesar (0-based).
 * @param {number} threshold - Umbbral de oscuridad (0–255).
 * @param {Function} extractFn - Función (r, g, b) => número para extraer
 *   el valor a comparar contra threshold. Para BN usa la luminosidad
 *   ponderada; para color devuelve el componente directo (R, G o B).
 * @returns {Array<Array<number>>} Array de tramos, cada uno como [startCol, endCol].
 *   Vacío si no hay píxeles oscuros en la fila.
 */
function findRuns(data, pw, row, threshold, extractFn) {
  const runs  = [];
  let inRun   = false;
  let start   = 0;

  for (let col = 0; col < pw; col++) {
    const idx = (row * pw + col) * 4;
    const val = extractFn(data[idx], data[idx+1], data[idx+2]);
    const dark = val < threshold;

    if (dark && !inRun) {
      start = col;
      inRun = true;
    } else if (!dark && inRun) {
      runs.push([start, col - 1]);
      inRun = false;
    }
  }
  if (inRun) runs.push([start, pw - 1]);
  return runs;
}

/**
 * Construye las rutas de vista previa para modo Blanco y Negro.
 *
 * Convierte los tramos encontrados por findRuns() en segmentos con
 * coordenadas normalizadas al rango [0..1] para facilitar el renderizado
 * en canvas de cualquier tamaño. Cada segmento se representa como
 * {x1, y1, x2, y2} donde todos los valores están en el rango [0, 1].
 *
 * Aplica la misma lógica serpentina que la generación de G-code para
 * que la previsualización coincida exactamente con el recorrido real.
 *
 * @param {ImageData} imgData - Datos de píxeles RGBA.
 * @param {number} pw - Ancho en píxeles.
 * @param {number} ph - Alto en píxeles.
 * @param {Object} opts - Opciones (widthMM, heightMM, threshold).
 * @param {Function|null} extractFn - Función de extracción de valor;
 *   si es null se usa la luminosidad ponderada por defecto.
 * @returns {Array<{x1: number, y1: number, x2: number, y2: number}>}
 *   Segmentos en coordenadas normalizadas [0..1].
 */
function buildPreviewPaths(imgData, pw, ph, opts, extractFn) {
  const grayFn = extractFn || ((r,g,b) => (r*299+g*587+b*114)/1000);
  const segments = [];
  const scaleX = opts.widthMM / pw;
  const scaleY = opts.heightMM / ph;

  for (let row = 0; row < ph; row++) {
    const yN  = (row * scaleY) / opts.heightMM;
    const ltr = (row % 2 === 0);
    const runs = findRuns(imgData.data, pw, row, opts.threshold, grayFn);
    if (runs.length === 0) continue;

    const ordered = ltr ? runs : [...runs].reverse();
    for (const [s, e] of ordered) {
      const x1 = ltr ? (s * scaleX) / opts.widthMM : (e * scaleX) / opts.widthMM;
      const x2 = ltr ? (e * scaleX) / opts.widthMM : (s * scaleX) / opts.widthMM;
      segments.push({ x1, y1: yN, x2, y2: yN });
    }
  }
  return segments;
}

/**
 * Versión optimizada de findRuns que extrae los tramos oscuros de los 3
 * canales RGB en una sola pasada por fila.
 *
 * ALGORITMO:
 * - En lugar de recorrer la fila 3 veces (una por canal), mantiene 3
 *   máquinas de estado independientes (inR, inG, inB) que se actualizan
 *   simultáneamente en una única iteración por columna.
 * - Cada canal compara su componente contra el threshold y abre/cierra
 *   tramos de forma independiente.
 * - Resultado: ~3× más rápido que llamar a findRuns() tres veces.
 *
 * @param {Uint8ClampedArray} data - Array RGBA plano.
 * @param {number} pw - Ancho en píxeles.
 * @param {number} row - Índice de fila.
 * @param {number} threshold - Umbral de oscuridad (0–255) aplicado a cada
 *   componente R, G, B individualmente.
 * @returns {{R: Array<Array<number>>, G: Array<Array<number>>, B: Array<Array<number>>}}
 *   Objeto con arrays de tramos [startCol, endCol] para cada canal.
 *   Los canales sin píxeles oscuros tienen array vacío.
 */
function findRunsRGB(data, pw, row, threshold) {
  const runs = { R: [], G: [], B: [] };
  let inR = false, inG = false, inB = false;
  let startR = 0, startG = 0, startB = 0;

  for (let col = 0; col < pw; col++) {
    const idx = (row * pw + col) * 4;
    const r = data[idx], g = data[idx+1], b = data[idx+2];
    const darkR = r < threshold, darkG = g < threshold, darkB = b < threshold;

    if (darkR && !inR) { inR = true; startR = col; }
    else if (!darkR && inR) { runs.R.push([startR, col - 1]); inR = false; }

    if (darkG && !inG) { inG = true; startG = col; }
    else if (!darkG && inG) { runs.G.push([startG, col - 1]); inG = false; }

    if (darkB && !inB) { inB = true; startB = col; }
    else if (!darkB && inB) { runs.B.push([startB, col - 1]); inB = false; }
  }
  if (inR) runs.R.push([startR, pw - 1]);
  if (inG) runs.G.push([startG, pw - 1]);
  if (inB) runs.B.push([startB, pw - 1]);
  return runs;
}

/**
 * Construye rutas de vista previa para los 3 canales RGB en una sola
 * pasada por fila.
 *
 * Similar a buildPreviewPaths pero opera sobre los 3 canales simultáneamente
 * usando findRunsRGB. Genera segmentos normalizados [0..1] para cada canal
 * por separado, permitiendo previsualizar cada capa de color de forma
 * independiente o superpuesta.
 *
 * @param {ImageData} imgData - Datos de píxeles RGBA.
 * @param {number} pw - Ancho en píxeles.
 * @param {number} ph - Alto en píxeles.
 * @param {Object} opts - Opciones (widthMM, heightMM, threshold).
 * @returns {{R: Array<{x1, y1, x2, y2}>, G: Array<{x1, y1, x2, y2}>, B: Array<{x1, y1, x2, y2}>}}
 *   Segmentos normalizados [0..1] por canal.
 */
function buildPreviewPathsRGB(imgData, pw, ph, opts) {
  const paths = { R: [], G: [], B: [] };
  const scaleX = opts.widthMM / pw;
  const scaleY = opts.heightMM / ph;

  for (let row = 0; row < ph; row++) {
    const yN = (row * scaleY) / opts.heightMM;
    const ltr = (row % 2 === 0);
    const runs = findRunsRGB(imgData.data, pw, row, opts.threshold);

    for (const ch of ['R', 'G', 'B']) {
      if (runs[ch].length === 0) continue;
      const ordered = ltr ? runs[ch] : [...runs[ch]].reverse();
      for (const [s, e] of ordered) {
        const x1 = ltr ? (s * scaleX) / opts.widthMM : (e * scaleX) / opts.widthMM;
        const x2 = ltr ? (e * scaleX) / opts.widthMM : (s * scaleX) / opts.widthMM;
        paths[ch].push({ x1, y1: yN, x2, y2: yN });
      }
    }
  }
  return paths;
}

/**
 * Renderiza la vista previa del G-code generado en un elemento canvas.
 *
 * ALGORITMO:
 * 1. Limpia el canvas y lo rellena de blanco.
 * 2. Dibuja un borde rectangular que delimita el área de dibujo.
 * 3. Para cada segmento de la preview, dibuja una línea en el canvas
 *    escalando las coordenadas normalizadas [0..1] al tamaño del canvas
 *    (con un margen de 2 píxeles en cada borde).
 * 4. En modo BN dibuja todos los segmentos en color oscuro (#0f172a).
 * 5. En modo RGB:
 *    - Si activeChannel === 'all', superpone los 3 canales con
 *      transparencia (alpha aa) para visualizar la mezcla de colores.
 *    - Si activeChannel es un canal específico, dibuja solo ese canal
 *      con su color puro.
 * 6. Dibuja una retícula de 4×4 guías visuales en gris claro.
 *
 * @param {HTMLCanvasElement} canvas - Elemento canvas del DOM donde renderizar.
 * @param {Object} result - Objeto devuelto por generateGcode().
 *   Debe contener result.mode y result.preview.
 * @param {string} [activeChannel='all'] - Canal activo en modo RGB.
 *   Valores: 'all' (superposición), 'R', 'G', 'B'.
 * @returns {void}
 */
function renderPreview(canvas, result, activeChannel = 'all') {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(2, 2, W-4, H-4);

  /**
   * Dibuja un conjunto de segmentos en el canvas con el color especificado.
   * Cada segmento se escala del rango normalizado [0..1] a las dimensiones
   * del canvas manteniendo un margen de 2 píxeles en cada lado.
   *
   * @param {Array<{x1: number, y1: number, x2: number, y2: number}>} segments
   *   Segmentos a dibujar en coordenadas normalizadas [0..1].
   * @param {string} color - Color CSS para el trazo (ej. '#dc2626', '#16a34aaa').
   * @returns {void}
   */
  function drawPaths(segments, color) {
    if (!segments) return;
    ctx.strokeStyle = color;
    ctx.lineWidth   = 1.2;
    ctx.lineCap     = 'round';
    ctx.beginPath();
    for (const seg of segments) {
      ctx.moveTo(seg.x1 * (W-4) + 2, seg.y1 * (H-4) + 2);
      ctx.lineTo(seg.x2 * (W-4) + 2, seg.y2 * (H-4) + 2);
    }
    ctx.stroke();
  }

  if (result.mode === 'bw') {
    drawPaths(result.preview, '#0f172a');
  } else {
    const channelColors = { R: '#dc2626', G: '#16a34a', B: '#2563eb', all: null };
    if (activeChannel === 'all') {
      drawPaths(result.preview['R'], '#dc2626aa');
      drawPaths(result.preview['G'], '#16a34aaa');
      drawPaths(result.preview['B'], '#2563ebaa');
    } else {
      drawPaths(result.preview[activeChannel], channelColors[activeChannel]);
    }
  }

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth   = 0.5;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(W * i/4, 2);
    ctx.lineTo(W * i/4, H-2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(2,   H * i/4);
    ctx.lineTo(W-2, H * i/4);
    ctx.stroke();
  }
}

/**
 * Cuenta las líneas de G-code efectivas (no comentarios ni vacías) en
 * un contenido de archivo G-code.
 *
 * Útil para mostrar estadísticas al usuario o para el comando M100 que
 * informa del total de líneas al firmware del plotter.
 *
 * @param {string} content - Contenido completo del archivo G-code.
 * @returns {number} Número de líneas no vacías que no comienzan con ';'.
 */
function countGcodeLines(content) {
  return content.split('\n').filter(l => l.trim() && !l.trim().startsWith(';')).length;
}

/**
 * Descarga un archivo de texto en el navegador.
 *
 * Crea un Blob con el contenido, genera una URL de objeto temporal,
 * crea un enlace <a> invisible, dispara el click para iniciar la
 * descarga y revoca la URL para liberar memoria.
 *
 * @param {string} filename - Nombre sugerido para el archivo descargado
 *   (ej. 'dibujo_bn.gcode').
 * @param {string} content - Contenido de texto del archivo.
 * @returns {void}
 */
function downloadFile(filename, content) {
  const blob = new Blob([content], { type: 'text/plain' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
