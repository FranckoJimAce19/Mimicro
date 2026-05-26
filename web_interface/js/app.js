/**
 * app.js  —  Lógica principal de la interfaz PlotterDVD Controller
 *
 * Módulo encargado de la orquestación de la UI, comunicación serial,
 * generación de G-code, previsualización, calibración y manejo de
 * eventos de drag & drop, teclado y clics.
 *
 * @module app
 */

// ════════════════════════════════════════════════
//  ESTADO GLOBAL
// ════════════════════════════════════════════════

/**
 * Objeto de estado global de la aplicación.
 *
 * @typedef {Object} AppState
 * @property {HTMLImageElement|null}  loadedImage    - Imagen cargada actualmente (HTMLImageElement listo para procesar).
 * @property {Object|null}            gcodeResult    - Resultado devuelto por generateGcode() con líneas, archivos y metadatos.
 * @property {'all'|'R'|'G'|'B'}     activeChannel  - Canal de color activo en la previsualización (solo RGB).
 * @property {Object|null}            selectedFile   - Archivo G-code seleccionado para envío ({ name, content, color, totalLines }).
 * @property {number}                 printProgress  - Número de líneas enviadas hasta el momento.
 * @property {number}                 printTotal     - Número total de líneas del trabajo activo.
 * @property {boolean}                isPrinting     - Indica si hay una impresión en curso.
 * @property {boolean}                isPaused       - Indica si la impresión está pausada.
 * @property {number}                 resumeLine     - Línea desde la que se debe reanudar si hubo una interrupción.
 * @property {number}                 currentColor   - Índice del color activo (0 = Negro, 1 = Rojo, 2 = Verde, 3 = Azul).
 * @property {number|null}            currentStepsX  - Pasos por milímetro actuales en el eje X (leídos del Arduino).
 * @property {number|null}            currentStepsY  - Pasos por milímetro actuales en el eje Y (leídos del Arduino).
 */
const state = {
  loadedImage:  null,    /** @type {HTMLImageElement|null}  Imagen cargada para procesar */
  gcodeResult:  null,    /** @type {Object|null}            Salida de generateGcode() */
  activeChannel: 'all',  /** @type {'all'|'R'|'G'|'B'}      Canal activo en previsualización */
  selectedFile: null,    /** @type {Object|null}            Archivo G-code seleccionado */
  printProgress: 0,      /** @type {number}                 Líneas enviadas hasta ahora */
  printTotal:    0,      /** @type {number}                 Total de líneas del trabajo */
  isPrinting:   false,   /** @type {boolean}                Hay una impresión activa */
  isPaused:     false,   /** @type {boolean}                Impresión pausada */
  resumeLine:   0,       /** @type {number}                 Línea de reanudación tras corte */
  currentColor: 0,       /** @type {number}                 Índice de color activo (0‑3) */
  currentStepsX: null,   /** @type {number|null}            Steps/mm eje X */
  currentStepsY: null,   /** @type {number|null}            Steps/mm eje Y */
  currentDrawSpeed: null, /** @type {number|null}            Velocidad de dibujo (pasos/s) */
  currentFastSpeed: null, /** @type {number|null}            Velocidad rápida (pasos/s) */
  currentLimitX: null,    /** @type {number|null}            Límite X (mm) */
  currentLimitY: null,    /** @type {number|null}            Límite Y (mm) */
  currentPenUp: null,     /** @type {number|null}            Ángulo pluma arriba */
  currentPenDown: null,   /** @type {number|null}            Ángulo pluma abajo */
  currentColorAngles: [   /** @type {Array<[number,number]>}  Ángulos servo color [c1,c2] */
    [0,0], [0,0], [0,0], [0,0]
  ],
};

// ════════════════════════════════════════════════
//  HANDLER SERIAL
// ════════════════════════════════════════════════

/**
 * Instancia del manejador de comunicación serial con el Arduino.
 * Se configura con las callbacks de mensaje, conexión y desconexión,
 * más los hooks de progreso y solicitud de reanudación.
 *
 * @type {SerialHandler}
 */
const serial = new SerialHandler(
  onSerialMessage,
  onSerialConnect,
  onSerialDisconnect
);
serial.onProgress     = updatePrintProgress;
serial.onResumeRequest = onResumeRequested;

// ════════════════════════════════════════════════
//  REFERENCIAS DOM
// ════════════════════════════════════════════════

/**
 * Referencias cacheadas a elementos del DOM utilizadas en toda la aplicación.
 *
 * @typedef {Object} DOMElements
 * @property {HTMLElement}  dropZone       - Zona de drag & drop para cargar imagen.
 * @property {HTMLInputElement} imageInput     - Input file oculto para seleccionar imagen.
 * @property {HTMLImageElement} imagePreview   - <img> para mostrar el thumbnail de la imagen cargada.
 * @property {HTMLCanvasElement} previewCanvas  - <canvas> donde se renderiza la previsualización del G-code.
 * @property {HTMLImageElement} previewImg     - <img> alternativa para previsualización (no utilizada activamente).
 * @property {NodeList}      modeToggle     - Radios "bw" / "rgb" para el modo de generación.
 * @property {HTMLInputElement} widthInput     - Ancho en mm del área de dibujo.
 * @property {HTMLInputElement} heightInput    - Alto en mm del área de dibujo.
 * @property {HTMLInputElement} threshInput    - Slider de umbral para binarización.
 * @property {HTMLElement}  threshValue    - <span> que muestra el valor actual del slider threshold.
 * @property {HTMLInputElement} pxPerMmInput   - Slider de detalle (píxeles por mm).
 * @property {HTMLElement}  pxPerMmValue   - <span> con el valor px/mm y resolución en píxeles.
 * @property {HTMLInputElement} drawSpeedInput - Velocidad de dibujo (feed rate) en mm/min.
 * @property {HTMLInputElement} fastSpeedInput - Velocidad de desplazamiento rápido en mm/min.
 * @property {HTMLButtonElement} generateBtn   - Botón "Generar G-Code".
 * @property {HTMLElement}  downloadArea   - Contenedor de tarjetas de descarga/selección de archivos.
 * @property {HTMLElement}  channelTabs    - Barra de pestañas para seleccionar canal RGB.
 * @property {HTMLElement}  gcodeStats     - Barra de estadísticas del G-code generado.
 * @property {HTMLButtonElement} connectBtn    - Botón "Conectar / Desconectar".
 * @property {HTMLElement}  connStatus     - <span> con texto "Conectado" / "Desconectado".
 * @property {HTMLElement}  connDot        - <span> indicador visual led de conexión.
 * @property {HTMLButtonElement} sendBtn       - Botón "Enviar G-code".
 * @property {HTMLButtonElement} pauseBtn      - Botón "Pausar / Reanudar".
 * @property {HTMLButtonElement} cancelBtn     - Botón "Cancelar".
 * @property {HTMLButtonElement} homeBtn       - Botón "Home" (enviar $home).
 * @property {HTMLButtonElement} setZeroBtn    - Botón "Fijar cero" (enviar $setzero).
 * @property {HTMLElement}  progressBar   - Barra de progreso visual (<div> de ancho variable).
 * @property {HTMLElement}  progressPct   - Texto del porcentaje de progreso.
 * @property {HTMLElement}  progressLines - Texto "líneas actuales / totales".
 * @property {HTMLElement}  colorIndicator - Círculo de color que indica el color activo del plotter.
 * @property {HTMLElement}  colorName     - Nombre textual del color activo.
 * @property {HTMLElement}  console       - <div> contenedor del log de la consola serial.
 * @property {HTMLButtonElement} clearConsole  - Botón "Limpiar consola".
 * @property {HTMLInputElement} cmdInput      - Input para enviar comandos seriales manuales.
 * @property {HTMLButtonElement} cmdSend       - Botón "Enviar" comando serial.
 * @property {HTMLElement}  resumeModal   - Modal de recuperación tras interrupción.
 * @property {HTMLElement}  resumeLine    - <span> con el número de línea para reanudar.
 * @property {HTMLButtonElement} resumeYes     - Botón "Sí, reanudar".
 * @property {HTMLButtonElement} resumeNo      - Botón "No, empezar de nuevo".
 * @property {HTMLSelectElement} fileSelect    - <select> para elegir archivo (no utilizado activamente).
 * @property {HTMLButtonElement} calReadBtn    - Botón "Leer configuración" (Paso 1 calibración).
 * @property {HTMLElement}  calValX       - <span> con valor actual de steps/mm en X.
 * @property {HTMLElement}  calValY       - <span> con valor actual de steps/mm en Y.
 * @property {HTMLInputElement} calDrawLength - Input de la longitud deseada para línea de prueba.
 * @property {HTMLButtonElement} calTestBtnX   - Botón "Dibujar X" (Paso 2a calibración).
 * @property {HTMLButtonElement} calTestBtnY   - Botón "Dibujar Y" (Paso 2b calibración).
 * @property {HTMLInputElement} calRealLength  - Input de la longitud real medida con regla.
 * @property {HTMLButtonElement} calApplyBtnX  - Botón "Aplicar calibración X" (Paso 3a).
 * @property {HTMLButtonElement} calApplyBtnY  - Botón "Aplicar calibración Y" (Paso 3b).
 */
const els = {
  dropZone:       document.getElementById('drop-zone'),
  imageInput:     document.getElementById('image-input'),
  imagePreview:   document.getElementById('image-preview'),
  previewCanvas:  document.getElementById('preview-canvas'),
  previewImg:     document.getElementById('preview-img'),

  modeToggle:     document.querySelectorAll('input[name="mode"]'),
  widthInput:     document.getElementById('width-mm'),
  heightInput:    document.getElementById('height-mm'),
  threshInput:    document.getElementById('threshold'),
  threshValue:    document.getElementById('threshold-value'),
  pxPerMmInput:   document.getElementById('pixels-per-mm'),
  pxPerMmValue:   document.getElementById('pixels-per-mm-value'),
  drawSpeedInput: document.getElementById('draw-speed'),
  fastSpeedInput: document.getElementById('fast-speed'),

  generateBtn:    document.getElementById('btn-generate'),
  downloadArea:   document.getElementById('download-area'),
  channelTabs:    document.getElementById('channel-tabs'),
  gcodeStats:     document.getElementById('gcode-stats'),

  connectBtn:     document.getElementById('btn-connect'),
  connStatus:     document.getElementById('conn-status'),
  connDot:        document.getElementById('conn-dot'),

  sendBtn:        document.getElementById('btn-send'),
  pauseBtn:       document.getElementById('btn-pause'),
  cancelBtn:      document.getElementById('btn-cancel'),
  homeBtn:        document.getElementById('btn-home'),
  setZeroBtn:     document.getElementById('btn-setzero'),

  progressBar:    document.getElementById('progress-bar'),
  progressPct:    document.getElementById('progress-pct'),
  progressLines:  document.getElementById('progress-lines'),
  colorIndicator: document.getElementById('color-indicator'),
  colorName:      document.getElementById('color-name'),

  console:        document.getElementById('serial-console'),
  clearConsole:   document.getElementById('btn-clear-console'),
  cmdInput:       document.getElementById('cmd-input'),
  cmdSend:        document.getElementById('btn-cmd-send'),

  resumeModal:    document.getElementById('resume-modal'),
  resumeLine:     document.getElementById('resume-line-num'),
  resumeYes:      document.getElementById('btn-resume-yes'),
  resumeNo:       document.getElementById('btn-resume-no'),

  fileSelect:     document.getElementById('file-select'),
  calReadBtn:     document.getElementById('btn-cal-read'),
  calValX:        document.getElementById('val-cal-x'),
  calValY:        document.getElementById('val-cal-y'),
  calDrawLength:  document.getElementById('cal-draw-length'),
  calTestBtnX:    document.getElementById('btn-cal-test-x'),
  calTestBtnY:    document.getElementById('btn-cal-test-y'),
  calRealLength:  document.getElementById('cal-real-length'),
  calApplyBtnX:   document.getElementById('btn-cal-apply-x'),
  calApplyBtnY:   document.getElementById('btn-cal-apply-y'),

  // Control manual
  jogStep:           document.getElementById('jog-step'),
  gotoX:             document.getElementById('goto-x'),
  gotoY:             document.getElementById('goto-y'),
  btnGoto:           document.getElementById('btn-goto'),
  btnSetZeroManual:  document.getElementById('btn-setzero-manual'),
  servoPen:          document.getElementById('servo-pen'),
  servoPenVal:       document.getElementById('servo-pen-val'),
  servoC1:           document.getElementById('servo-c1'),
  servoC1Val:        document.getElementById('servo-c1-val'),
  servoC2:           document.getElementById('servo-c2'),
  servoC2Val:        document.getElementById('servo-c2-val'),
  btnSavePenUp:      document.getElementById('btn-save-pen-up'),
  btnSavePenDown:    document.getElementById('btn-save-pen-down'),
};

// ════════════════════════════════════════════════
//  INICIALIZACIÓN
// ════════════════════════════════════════════════

/**
 * Inicializa todos los módulos de la interfaz al cargar el DOM.
 * Conecta los event listeners y restaura settings previamente guardados.
 */
document.addEventListener('DOMContentLoaded', () => {
  setupDragDrop();
  setupControls();
  setupSerial();
  setupConsole();
  setupResume();
  setupCalibration();
  setupManualControl();

  // Threshold slider → mostrar valor en tiempo real
  els.threshInput.addEventListener('input', () => {
    els.threshValue.textContent = els.threshInput.value;
    saveSettings();
  });
  // Detalle (px/mm) slider
  if (els.pxPerMmInput) {
    const updatePxLabel = () => {
      const v = parseInt(els.pxPerMmInput.value, 10) || 4;
      const w = parseFloat(els.widthInput.value)  || 25.4;
      const h = parseFloat(els.heightInput.value) || 25.4;
      const px = Math.round(w * v);
      const py = Math.round(h * v);
      els.pxPerMmValue.textContent = `${v} (${px}×${py}px)`;
    };
    els.pxPerMmInput.addEventListener('input', updatePxLabel);
    els.widthInput.addEventListener('input',  () => { updatePxLabel(); saveSettings(); });
    els.heightInput.addEventListener('input', () => { updatePxLabel(); saveSettings(); });
    updatePxLabel();
  }
  // Restaurar settings guardados
  loadSettings();
  // Guardar settings al cambiar controles relevantes
  els.threshInput.addEventListener('change', saveSettings);
  els.drawSpeedInput.addEventListener('change', saveSettings);
  els.fastSpeedInput.addEventListener('change', saveSettings);
  els.pxPerMmInput.addEventListener('change', saveSettings);
  document.querySelectorAll('input[name="mode"]').forEach(r => {
    r.addEventListener('change', saveSettings);
  });
});

/**
 * Guarda la configuración actual de parámetros de generación en localStorage.
 * Los valores persisten entre sesiones del navegador.
 */
function saveSettings() {
  const mode = document.querySelector('input[name="mode"]:checked')?.value || 'bw';
  const s = {
    mode,
    widthMM:     els.widthInput.value,
    heightMM:    els.heightInput.value,
    threshold:   els.threshInput.value,
    pixelsPerMM: els.pxPerMmInput?.value,
    drawSpeed:   els.drawSpeedInput.value,
    fastSpeed:   els.fastSpeedInput.value,
  };
  try { localStorage.setItem('plotterdvd_settings', JSON.stringify(s)); } catch (_) {}
}

/**
 * Restaura la configuración previamente guardada desde localStorage
 * y la aplica a los controles de la interfaz.
 */
function loadSettings() {
  try {
    const raw = localStorage.getItem('plotterdvd_settings');
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s.mode) {
      const radio = document.querySelector(`input[name="mode"][value="${s.mode}"]`);
      if (radio) radio.checked = true;
    }
    if (s.widthMM) els.widthInput.value = s.widthMM;
    if (s.heightMM) els.heightInput.value = s.heightMM;
    if (s.threshold) { els.threshInput.value = s.threshold; els.threshValue.textContent = s.threshold; }
    if (s.pixelsPerMm && els.pxPerMmInput) els.pxPerMmInput.value = s.pixelsPerMm;
    if (s.drawSpeed) els.drawSpeedInput.value = s.drawSpeed;
    if (s.fastSpeed) els.fastSpeedInput.value = s.fastSpeed;
  } catch (_) {}
}

// ════════════════════════════════════════════════
//  DRAG & DROP + CARGA DE IMAGEN
// ════════════════════════════════════════════════

/**
 * Configura los eventos de drag & drop y clic en la zona de carga
 * para permitir al usuario seleccionar una imagen.
 */
function setupDragDrop() {
  const dz = els.dropZone;

  dz.addEventListener('click', () => els.imageInput.click());
  els.imageInput.addEventListener('change', e => {
    if (e.target.files[0]) loadImageFile(e.target.files[0]);
  });

  dz.addEventListener('dragover', e => {
    e.preventDefault();
    dz.classList.add('drag-over');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
  dz.addEventListener('drop', e => {
    e.preventDefault();
    dz.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) loadImageFile(file);
  });
}

/**
 * Carga un archivo de imagen, crea una URL de objeto, muestra el thumbnail
 * y lo almacena en el estado global para su posterior procesamiento.
 *
 * @param {File} file - Archivo de imagen seleccionado por el usuario.
 */
function loadImageFile(file) {
  if (state._lastImageUrl) {
    URL.revokeObjectURL(state._lastImageUrl);
  }
  const url = URL.createObjectURL(file);
  state._lastImageUrl = url;
  const img = new Image();
  img.onload = () => {
    state.loadedImage = img;
    // Mostrar thumbnail
    els.imagePreview.src = url;
    els.imagePreview.style.display = 'block';
    els.dropZone.querySelector('.drop-label').style.display = 'none';
    // Reset resultado previo
    state.gcodeResult = null;
    els.downloadArea.innerHTML = '';
    els.gcodeStats.textContent = '';
    clearPreviewCanvas();
    showToast(`Imagen cargada: ${img.naturalWidth}×${img.naturalHeight}px`);
  };
  img.src = url;
}

// ════════════════════════════════════════════════
//  GENERAR G-CODE
// ════════════════════════════════════════════════

/**
 * Conecta el botón de generación con el manejador principal.
 */
function setupControls() {
  els.generateBtn.addEventListener('click', handleGenerate);
}

/**
 * Recolecta los parámetros actuales de la UI, invoca la generación de
 * G-code en un timeout para no bloquear el hilo principal y actualiza
 * la interfaz con los resultados.
 */
function handleGenerate() {
  if (!state.loadedImage) {
    showToast('⚠ Primero carga una imagen.', 'warn');
    return;
  }

  const mode = document.querySelector('input[name="mode"]:checked').value;
  const opts = {
    mode:        mode,
    widthMM:     parseFloat(els.widthInput.value)   || 25.4,
    heightMM:    parseFloat(els.heightInput.value)  || 25.4,
    threshold:   parseInt(els.threshInput.value)    || 128,
    pixelsPerMM: parseInt(els.pxPerMmInput?.value)  || 4,
    drawSpeed:   parseInt(els.drawSpeedInput.value) || 400,
    fastSpeed:   parseInt(els.fastSpeedInput.value) || 600,
    saveInterval: 50,
  };

  els.generateBtn.disabled  = true;
  els.generateBtn.textContent = 'Generando...';

  // Usar setTimeout para no bloquear el render
  setTimeout(() => {
    try {
      state.gcodeResult = generateGcode(state.loadedImage, opts);
      renderResultUI(state.gcodeResult, mode);
      renderPreview(els.previewCanvas, state.gcodeResult, state.activeChannel);
      showToast('✓ G-code generado correctamente.', 'ok');
    } catch (err) {
      showToast(`Error: ${err.message}`, 'error');
      console.error(err);
    }
    els.generateBtn.disabled  = false;
    els.generateBtn.textContent = '⚡ Generar G-Code';
  }, 50);
}

/**
 * Renderiza la interfaz de resultados de generación: estadísticas,
 * pestañas de canal (solo RGB), tarjetas de descarga y botones de selección.
 *
 * @param {Object} result - Objeto devuelto por generateGcode() con { files, totalLines }.
 * @param {'bw'|'rgb'} mode - Modo de generación utilizado.
 */
function renderResultUI(result, mode) {
  // ── Estadísticas ──
  const total  = result.totalLines;
  const estMin = Math.round(total * 0.08);  // estimación aprox
  const pxMM   = parseInt(els.pxPerMmInput?.value, 10) || 4;
  els.gcodeStats.innerHTML =
    `<span>📄 <strong>${total.toLocaleString()}</strong> líneas</span>
     <span>⏱ ~${estMin} min</span>
     <span>🖨 ${result.files.length} archivo(s)</span>
     <span>🔍 ${pxMM} px/mm</span>`;

  // ── Pestañas de canal (solo modo RGB) ──
  if (mode === 'rgb') {
    els.channelTabs.style.display = 'flex';
    els.channelTabs.innerHTML = `
      <button class="tab-btn active" data-ch="all">Combinado</button>
      <button class="tab-btn" data-ch="R" style="color:#ff7070">● Rojo</button>
      <button class="tab-btn" data-ch="G" style="color:#70ff70">● Verde</button>
      <button class="tab-btn" data-ch="B" style="color:#7099ff">● Azul</button>
    `;
    els.channelTabs.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        els.channelTabs.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.activeChannel = btn.dataset.ch;
        renderPreview(els.previewCanvas, state.gcodeResult, state.activeChannel);
      });
    });
  } else {
    els.channelTabs.style.display = 'none';
  }

  // ── Botones de descarga ──
  els.downloadArea.innerHTML = '';
  const fileSelectOpts = [];

  for (const file of result.files) {
    const colorMap = { R: '#dc2626', G: '#16a34a', B: '#2563eb', all: '#0ea5e9', mono: '#0f172a' };
    const colorHex = colorMap[file.color] || '#475569';

    const card = document.createElement('div');
    card.className = 'download-card';
    card.innerHTML = `
      <div class="dl-card-name" style="color:${colorHex}">📄 ${file.name}</div>
      <div class="dl-card-lines">${(file.totalLines||0).toLocaleString()} líneas</div>
      <div class="dl-card-btns">
        <button class="btn-dl-download" data-idx="${result.files.indexOf(file)}">↓ Descargar</button>
        <button class="btn-dl-select"   data-idx="${result.files.indexOf(file)}">▶ Seleccionar</button>
      </div>
    `;
    els.downloadArea.appendChild(card);
    fileSelectOpts.push(file.name);
  }

  // Eventos de los botones de descarga/selección
  els.downloadArea.querySelectorAll('.btn-dl-download').forEach(btn => {
    btn.addEventListener('click', () => {
      const f = result.files[parseInt(btn.dataset.idx)];
      downloadFile(f.name, f.content);
    });
  });
  els.downloadArea.querySelectorAll('.btn-dl-select').forEach(btn => {
    btn.addEventListener('click', () => {
      const f = result.files[parseInt(btn.dataset.idx)];
      state.selectedFile = f;
      // Destacar selección
      els.downloadArea.querySelectorAll('.download-card').forEach(c => c.classList.remove('selected'));
      btn.closest('.download-card').classList.add('selected');
      showToast(`Archivo seleccionado: ${f.name}`);
      els.sendBtn.disabled = !serial.isConnected;
    });
  });

  // Auto-selección: en B/N solo hay 1 archivo; en RGB elegimos el combinado.
  // Evita que el usuario tenga que pulsar "Seleccionar" antes de "Iniciar dibujo".
  let autoIdx = -1;
  if (result.files.length === 1) {
    autoIdx = 0;
  } else {
    autoIdx = result.files.findIndex(f => f.color === 'all');
    if (autoIdx < 0) autoIdx = 0;
  }
  if (autoIdx >= 0) {
    state.selectedFile = result.files[autoIdx];
    const cards = els.downloadArea.querySelectorAll('.download-card');
    if (cards[autoIdx]) cards[autoIdx].classList.add('selected');
    els.sendBtn.disabled = !serial.isConnected;
  }
}

// ════════════════════════════════════════════════
//  SERIAL
// ════════════════════════════════════════════════

/**
 * Configura todos los event listeners relacionados con la comunicación
 * serial: conexión, envío de G-code, pausa, cancelación, home y setzero.
 */
function setupSerial() {
  els.connectBtn.addEventListener('click', async () => {
    if (serial.isConnected) {
      await serial.disconnect();
    } else {
      try {
        els.connectBtn.disabled = true;
        els.connectBtn.textContent = 'Conectando...';
        await serial.connect(115200);
      } catch (err) {
        showToast(err.message, 'error');
        els.connectBtn.disabled  = false;
        els.connectBtn.textContent = '🔌 Conectar';
      }
    }
  });

  els.sendBtn.addEventListener('click', () => {
    if (!state.selectedFile) {
      showToast('⚠ Selecciona un archivo G-code primero.', 'warn');
      return;
    }
    if (!serial.isConnected) {
      showToast('⚠ No conectado al Arduino.', 'warn');
      return;
    }
    state.isPrinting = true;
    state.isPaused   = false;
    updatePrintButtons();
    serial.sendGcode(state.selectedFile.content, { startFromLine: state.resumeLine });
    state.resumeLine = 0;
  });

  els.pauseBtn.addEventListener('click', () => {
    if (!state.isPaused) {
      serial.pause();
      state.isPaused = true;
      els.pauseBtn.textContent = '▶ Reanudar';
    } else {
      serial.resume();
      state.isPaused = false;
      els.pauseBtn.textContent = '⏸ Pausar';
    }
  });

  els.cancelBtn.addEventListener('click', () => {
    serial.cancel();
    state.isPrinting = false;
    state.isPaused   = false;
    state.resumeLine = 0;
    updatePrintButtons();
    els.pauseBtn.textContent = '⏸ Pausar';
  });

  els.homeBtn.addEventListener('click', () => {
    serial.home();
  });

  if (els.setZeroBtn) {
    els.setZeroBtn.addEventListener('click', () => {
      if (!serial.isConnected) {
        showToast('⚠ No conectado al Arduino.', 'warn');
        return;
      }
      serial.sendCommand('$setzero');
      showToast('📍 Posición actual fijada como cero.', 'ok');
    });
  }
}

/**
 * Callback ejecutada cuando se establece la conexión serial con el Arduino.
 * Actualiza la UI de estado, habilita controles de impresión y calibración,
 * y solicita la configuración actual del firmware.
 */
function onSerialConnect() {
  els.connectBtn.disabled  = false;
  els.connectBtn.textContent = '⏏ Desconectar';
  els.connDot.className    = 'dot connected';
  els.connStatus.textContent = 'Conectado';
  els.homeBtn.disabled     = false;
  if (els.setZeroBtn) els.setZeroBtn.disabled = false;
  if (state.selectedFile) els.sendBtn.disabled = false;
  // Habilitar controles de calibración
  els.calReadBtn.disabled   = false;
  els.calTestBtnX.disabled  = false;
  els.calTestBtnY.disabled  = false;
  els.calApplyBtnX.disabled = false;
  els.calApplyBtnY.disabled = false;
  // Habilitar panel de control manual
  manualControls().forEach(el => el.disabled = false);
  // Auto-leer configuración actual al conectar
  setTimeout(() => serial.sendCommand('$$'), 500);
  showToast('✓ Arduino conectado.', 'ok');
}

/**
 * Callback ejecutada cuando se pierde la conexión serial con el Arduino.
 * Restaura la UI al estado de desconexión y deshabilita controles.
 */
function onSerialDisconnect() {
  els.connectBtn.disabled  = false;
  els.connectBtn.textContent = '🔌 Conectar';
  els.connDot.className    = 'dot disconnected';
  els.connStatus.textContent = 'Desconectado';
  els.sendBtn.disabled     = true;
  els.pauseBtn.disabled    = true;
  els.cancelBtn.disabled   = true;
  els.homeBtn.disabled     = true;
  if (els.setZeroBtn) els.setZeroBtn.disabled = true;
  state.isPrinting         = false;
  // Deshabilitar controles de calibración
  els.calReadBtn.disabled   = true;
  els.calTestBtnX.disabled  = true;
  els.calTestBtnY.disabled  = true;
  els.calApplyBtnX.disabled = true;
  els.calApplyBtnY.disabled = true;
  // Deshabilitar panel de control manual
  manualControls().forEach(el => el.disabled = true);
}

/**
 * Callback ejecutada por SerialHandler cada vez que llega un mensaje
 * del Arduino o se envía uno. Procesa respuestas de configuración ($$)
 * para actualizar los valores de calibración en la UI.
 *
 * @param {{ type: 'send'|'recv'|'error'|'system', text: string }} msg -
 *   Mensaje con tipo y contenido textual.
 */
function onSerialMessage(msg) {
  appendConsole(msg);
  // Parsear respuestas de calibración que llegan del comando $$
  if (msg.type === 'recv') {
    const txt = msg.text.trim();

    const matchX = txt.match(/^\$x=([\d.]+)/i);
    const matchY = txt.match(/^\$y=([\d.]+)/i);
    const matchF = txt.match(/^\$f=([\d.]+)/i);
    const matchR = txt.match(/^\$r=([\d.]+)/i);
    const matchW = txt.match(/^\$w=([\d.]+)/i);
    const matchH = txt.match(/^\$h=([\d.]+)/i);
    const matchPU = txt.match(/^\$pu=([\d.]+)/i);
    const matchPD = txt.match(/^\$pd=([\d.]+)/i);
    const matchC = txt.match(/^\$c(\d)=([\d.]+),([\d.]+)/i);

    if (matchX) {
      const val = parseFloat(matchX[1]);
      state.currentStepsX = val;
      els.calValX.textContent = val.toFixed(2) + ' p/mm';
      els.calValX.style.color = 'var(--green)';
    }
    if (matchY) {
      const val = parseFloat(matchY[1]);
      state.currentStepsY = val;
      els.calValY.textContent = val.toFixed(2) + ' p/mm';
      els.calValY.style.color = 'var(--green)';
    }
    if (matchF) {
      const val = parseFloat(matchF[1]);
      state.currentDrawSpeed = val;
      if (els.drawSpeedInput) els.drawSpeedInput.value = val;
    }
    if (matchR) {
      const val = parseFloat(matchR[1]);
      state.currentFastSpeed = val;
      if (els.fastSpeedInput) els.fastSpeedInput.value = val;
    }
    if (matchW) {
      state.currentLimitX = parseFloat(matchW[1]);
    }
    if (matchH) {
      state.currentLimitY = parseFloat(matchH[1]);
    }
    if (matchPU) {
      const val = parseInt(matchPU[1], 10);
      state.currentPenUp = val;
      // Actualizar slider de pluma con el ángulo de pluma arriba
      if (els.servoPen) {
        els.servoPen.value = val;
        els.servoPenVal.textContent = val + '°';
      }
    }
    if (matchPD) {
      state.currentPenDown = parseInt(matchPD[1], 10);
    }
    if (matchC) {
      const idx = parseInt(matchC[1], 10);
      const a = parseInt(matchC[2], 10);
      const b = parseInt(matchC[3], 10);
      if (idx >= 0 && idx < 4) {
        state.currentColorAngles[idx] = [a, b];
        // Si es el color activo (T0 por defecto al conectar), actualizar sliders
        if (idx === state.currentColor) {
          if (els.servoC1) { els.servoC1.value = a; els.servoC1Val.textContent = a + '°'; }
          if (els.servoC2) { els.servoC2.value = b; els.servoC2Val.textContent = b + '°'; }
        }
      }
    }
  }
}

// ════════════════════════════════════════════════
//  PROGRESO
// ════════════════════════════════════════════════

/**
 * Actualiza la barra de progreso, el porcentaje y el contador de líneas
 * en la UI. Si el trabajo se completa, marca el estado y muestra un toast.
 *
 * @param {number} curr - Número de líneas procesadas hasta el momento.
 * @param {number} total - Número total de líneas del trabajo.
 */
function updatePrintProgress(curr, total) {
  state.printProgress = curr;
  state.printTotal    = total;

  const pct = total > 0 ? Math.round((curr / total) * 100) : 0;
  els.progressBar.style.width    = pct + '%';
  els.progressPct.textContent    = pct + '%';
  els.progressLines.textContent  = `${curr.toLocaleString()} / ${total.toLocaleString()} líneas`;

  if (curr >= total && total > 0) {
    state.isPrinting = false;
    updatePrintButtons();
    showToast('🎉 ¡Dibujo completado!', 'ok');
  }
}

/**
 * Habilita o deshabilita los botones de envío, pausa y cancelación
 * según el estado actual de impresión y conexión.
 */
function updatePrintButtons() {
  const printing = state.isPrinting;
  els.sendBtn.disabled   = printing || !serial.isConnected;
  els.pauseBtn.disabled  = !printing;
  els.cancelBtn.disabled = !printing;
}

// ════════════════════════════════════════════════
//  CONSOLA SERIAL
// ════════════════════════════════════════════════

/**
 * Configura los eventos de la consola serial: limpiar, enviar comandos
 * con clic o tecla Enter.
 */
function setupConsole() {
  els.clearConsole.addEventListener('click', () => {
    els.console.innerHTML = '';
  });

  els.cmdInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') els.cmdSend.click();
  });

  els.cmdSend.addEventListener('click', () => {
    const cmd = els.cmdInput.value.trim();
    if (!cmd) return;
    serial.sendCommand(cmd);
    els.cmdInput.value = '';
  });
}

/**
 * Agrega una línea al log visual de la consola serial con formato
 * de prefijo, auto-scroll y límite máximo de 200 líneas.
 *
 * @param {{ type: 'send'|'recv'|'error'|'system', text: string }} msg -
 *   Mensaje a mostrar en la consola.
 */
function appendConsole(msg) {
  const line = document.createElement('div');
  line.className = `console-line ${msg.type}`;

  const prefix = { send: '→', recv: '←', error: '✗', system: '●' }[msg.type] || ' ';
  line.innerHTML = `<span class="console-prefix">${prefix}</span><span class="console-text">${escapeHtml(msg.text)}</span>`;
  els.console.appendChild(line);

  // Auto-scroll solo si el usuario está en el fondo
  const atBottom = els.console.scrollTop + els.console.clientHeight >= els.console.scrollHeight - 2;
  if (atBottom) {
    els.console.scrollTop = els.console.scrollHeight;
  }

  // Mantener máximo 200 líneas
  while (els.console.children.length > 200) {
    els.console.removeChild(els.console.firstChild);
  }
}

// ════════════════════════════════════════════════
//  MODAL DE RECUPERACIÓN (resume)
// ════════════════════════════════════════════════

/**
 * Configura los botones del modal de recuperación tras una interrupción
 * de impresión (Sí reanudar / No empezar de nuevo).
 */
function setupResume() {
  els.resumeYes.addEventListener('click', () => {
    const line = parseInt(els.resumeLine.textContent, 10) || 0;
    state.resumeLine = line;
    els.resumeModal.style.display = 'none';
    showToast(`Continuando desde línea ${line}...`);
    // El usuario debe presionar Enviar para continuar
  });

  els.resumeNo.addEventListener('click', () => {
    state.resumeLine = 0;
    els.resumeModal.style.display = 'none';
    serial.sendCommand('ok'); // No hacer nada especial
  });
}

/**
 * Callback invocada por SerialHandler cuando el Arduino reporta que se
 * interrumpió un trabajo y solicita confirmación para reanudar.
 *
 * @param {number} line - Número de línea desde la que se puede reanudar.
 */
function onResumeRequested(line) {
  els.resumeLine.textContent    = line;
  els.resumeModal.style.display = 'flex';
}

// ════════════════════════════════════════════════
//  INDICADOR DE COLOR ACTIVO
//  (se actualiza cuando Arduino reporta cambio)
// ════════════════════════════════════════════════

/**
 * Mapa de colores del plotter con nombre y código hexadecimal.
 *
 * @type {Array<{name: string, hex: string}>}
 */
const COLOR_INFO = [
  { name: 'Negro', hex: '#0f172a' },
  { name: 'Rojo',  hex: '#dc2626' },
  { name: 'Verde', hex: '#16a34a' },
  { name: 'Azul',  hex: '#2563eb' },
];

/**
 * Actualiza el indicador visual de color activo en la interfaz.
 *
 * @param {number} idx - Índice del color en COLOR_INFO (0‑3).
 */
function setActiveColor(idx) {
  const info = COLOR_INFO[idx] || COLOR_INFO[0];
  els.colorIndicator.style.background = info.hex;
  els.colorName.textContent = info.name;
}

// Detectar mensaje de cambio de color desde la consola
const _origOnMsg = serial.onMessage;
serial.onMessage = (msg) => {
  onSerialMessage(msg);
  // Detectar "Color: Rojo" etc. del LCD mirror
  if (msg.type === 'recv' && msg.text.includes('Color:')) {
    const names = ['Negro','Rojo','Verde','Azul'];
    names.forEach((n,i) => { if (msg.text.includes(n)) setActiveColor(i); });
  }
};

// ════════════════════════════════════════════════
//  UTILIDADES
// ════════════════════════════════════════════════

/**
 * Limpia el canvas de previsualización rellenándolo con blanco.
 */
function clearPreviewCanvas() {
  const ctx = els.previewCanvas.getContext('2d');
  ctx.clearRect(0, 0, els.previewCanvas.width, els.previewCanvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, els.previewCanvas.width, els.previewCanvas.height);
}

/**
 * Escapa caracteres HTML especiales (&, <, >) para evitar inyección
 * al mostrar contenido en la consola serial.
 *
 * @param {string} str - Cadena de texto a escapar.
 * @returns {string} Cadena con caracteres HTML escapados.
 */
function escapeHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

/**
 * Muestra un mensaje toast temporal en la interfaz de usuario.
 *
 * @param {string} msg  - Texto del mensaje a mostrar.
 * @param {'info'|'ok'|'warn'|'error'} [type='info'] - Tipo de toast (define el estilo).
 */
function showToast(msg, type = 'info') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className   = `toast ${type} show`;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 3000);
}

// ════════════════════════════════════════════════
//  ASISTENTE DE CALIBRACIÓN
// ════════════════════════════════════════════════

/**
 * Configura los event listeners del asistente de calibración:
 * leer configuración, dibujar líneas de prueba y aplicar nuevos
 * valores de steps/mm.
 */
function setupCalibration() {

  // --- Paso 1: Leer valores actuales del Arduino ---
  els.calReadBtn.addEventListener('click', () => {
    serial.sendCommand('$$');
    showToast('Leyendo configuración del Arduino...', 'ok');
  });

  // --- Paso 2a: Dibujar línea de prueba en X ---
  els.calTestBtnX.addEventListener('click', () => {
    const len = parseFloat(els.calDrawLength.value) || 15;
    if (len <= 0 || len > 25.4) {
      showToast('⚠ El largo debe estar entre 5 y 25.4 mm.', 'warn');
      return;
    }
    // G-code: ir al inicio, bajar pluma, trazar hacia X, subir pluma
    const gcode = [
      'G92 X0 Y0',        // Fijar posición actual como origen
      'M5',               // Pluma arriba (por seguridad)
      `G0 X0 Y0`,         // Asegurarse de estar en origen
      'M3',               // Bajar pluma
      `G1 X${len} Y0 F400`, // Trazar línea en X
      'M5',               // Subir pluma
      `G0 X0 Y0`,         // Regresar al origen
    ].join('\n');
    serial.sendGcode(gcode);
    showToast(`📐 Dibujando línea de prueba X: ${len} mm...`, 'ok');
  });

  // --- Paso 2b: Dibujar línea de prueba en Y ---
  els.calTestBtnY.addEventListener('click', () => {
    const len = parseFloat(els.calDrawLength.value) || 15;
    if (len <= 0 || len > 25.4) {
      showToast('⚠ El largo debe estar entre 5 y 25.4 mm.', 'warn');
      return;
    }
    const gcode = [
      'G92 X0 Y0',
      'M5',
      `G0 X0 Y0`,
      'M3',
      `G1 X0 Y${len} F400`,
      'M5',
      `G0 X0 Y0`,
    ].join('\n');
    serial.sendGcode(gcode);
    showToast(`📐 Dibujando línea de prueba Y: ${len} mm...`, 'ok');
  });

  // --- Paso 3a: Calcular y aplicar calibración Eje X ---
  els.calApplyBtnX.addEventListener('click', () => {
    applyCalibration('x');
  });

  // --- Paso 3b: Calcular y aplicar calibración Eje Y ---
  els.calApplyBtnY.addEventListener('click', () => {
    applyCalibration('y');
  });
}

/**
 * Calcula y aplica el nuevo valor de steps/mm para un eje basándose
 * en la longitud deseada, la longitud real medida y los pasos actuales.
 * Envía el comando al Arduino y actualiza la UI.
 *
 * @param {'x'|'y'} axis - Eje a calibrar.
 */
function applyCalibration(axis) {
  const desired = parseFloat(els.calDrawLength.value);
  const real    = parseFloat(els.calRealLength.value);

  if (!desired || !real || real <= 0) {
    showToast('⚠ Introduce la longitud real medida con la regla.', 'warn');
    return;
  }

  const currentSteps = axis === 'x' ? state.currentStepsX : state.currentStepsY;
  if (!currentSteps) {
    showToast('⚠ Primero lee la configuración actual del Arduino (Paso 1).', 'warn');
    return;
  }

  // Fórmula: nuevo_steps = steps_actual × (distancia_deseada / distancia_real)
  const newSteps = currentSteps * (desired / real);
  const rounded  = Math.round(newSteps * 100) / 100;

  // Sanidad: rechazar valores absurdos antes de enviarlos al Arduino.
  // El firmware persiste los pasos/mm en EEPROM, así que un valor malo
  // dejaría el plotter inservible hasta enviar un $x=80 manual.
  if (!isFinite(rounded) || rounded <= 0 || rounded > 5000) {
    showToast(`⚠ Valor calculado fuera de rango (${rounded}). Revisa la medición.`, 'warn');
    return;
  }

  // Enviar al Arduino
  serial.sendCommand(`$${axis}=${rounded}`);

  // Actualizar display local
  if (axis === 'x') {
    state.currentStepsX = rounded;
    els.calValX.textContent = rounded.toFixed(2) + ' p/mm';
    els.calValX.style.color = 'var(--accent)';
  } else {
    state.currentStepsY = rounded;
    els.calValY.textContent = rounded.toFixed(2) + ' p/mm';
    els.calValY.style.color = 'var(--accent)';
  }

  // Limpiar campo de medición para siguiente prueba
  els.calRealLength.value = '';

  showToast(
    `✓ Eje ${axis.toUpperCase()} calibrado: ${rounded.toFixed(2)} p/mm (era ${currentSteps.toFixed(2)})`,
    'ok'
  );

  // Releer configuración para confirmar
  setTimeout(() => serial.sendCommand('$$'), 600);
}

// ════════════════════════════════════════════════
//  CONTROL MANUAL (motores + servos)
// ════════════════════════════════════════════════

/**
 * Devuelve todos los controles del panel "Control manual" como NodeList
 * para habilitarlos/deshabilitarlos en bloque al conectar/desconectar.
 */
function manualControls() {
  return document.querySelectorAll(
    '.jog-btn, #btn-goto, #btn-setzero-manual, ' +
    '#servo-pen, #servo-c1, #servo-c2, ' +
    '#btn-save-pen-up, #btn-save-pen-down, .save-color-btn'
  );
}

/**
 * Configura los listeners del panel de control manual:
 *  - Botones jog (X+/X-/Y+/Y-)  → $jx<mm>  /  $jy<mm>
 *  - Ir a (X,Y)                 → G0 X.. Y..  (limita a 0..25.4)
 *  - Fijar cero                 → $setzero
 *  - Sliders servo              → $sp= / $s1= / $s2= en tiempo real (throttled)
 *  - Guardar pluma arriba/abajo → $pu= / $pd= con el valor del slider
 *  - Guardar como color TN      → $cN=A,B con los valores actuales de los sliders
 */
function setupManualControl() {
  // --- Jog botones ---
  document.querySelectorAll('.jog-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!serial.isConnected) return;
      const step = parseFloat(els.jogStep.value) || 1;
      const axis = btn.dataset.axis;   // 'x' | 'y'
      const sign = parseInt(btn.dataset.sign, 10);   // +1 | -1
      const delta = (sign * step).toFixed(2);
      serial.sendCommand(`$j${axis}${delta}`);
    });
  });

  // --- Ir a (X, Y) absoluto ---
  els.btnGoto.addEventListener('click', () => {
    if (!serial.isConnected) return;
    const x = parseFloat(els.gotoX.value);
    const y = parseFloat(els.gotoY.value);
    if (!isFinite(x) || !isFinite(y)) {
      showToast('⚠ Coordenadas inválidas.', 'warn');
      return;
    }
    serial.sendCommand(`G0 X${x} Y${y}`);
  });

  // --- Fijar cero (duplicado del botón principal pero al lado del jog) ---
  els.btnSetZeroManual.addEventListener('click', () => {
    if (!serial.isConnected) return;
    serial.sendCommand('$setzero');
    showToast('📍 Posición actual fijada como cero.', 'ok');
  });

  // --- Sliders servos (envío throttled a ~25 Hz para no saturar el serial) ---
  bindServoSlider(els.servoPen, els.servoPenVal, 'sp');
  bindServoSlider(els.servoC1,  els.servoC1Val,  's1');
  bindServoSlider(els.servoC2,  els.servoC2Val,  's2');

  // --- Guardar ángulos pluma ---
  els.btnSavePenUp.addEventListener('click', () => {
    if (!serial.isConnected) return;
    serial.sendCommand(`$pu=${els.servoPen.value}`);
    showToast(`💾 Pluma ARRIBA = ${els.servoPen.value}°`, 'ok');
  });
  els.btnSavePenDown.addEventListener('click', () => {
    if (!serial.isConnected) return;
    serial.sendCommand(`$pd=${els.servoPen.value}`);
    showToast(`💾 Pluma ABAJO = ${els.servoPen.value}°`, 'ok');
  });

  // --- Guardar par (c1, c2) como color TN ---
  document.querySelectorAll('.save-color-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!serial.isConnected) return;
      const idx = parseInt(btn.dataset.idx, 10);
      const a = els.servoC1.value;
      const b = els.servoC2.value;
      serial.sendCommand(`$c${idx}=${a},${b}`);
      showToast(`💾 Color T${idx} = ${a}°, ${b}°`, 'ok');
    });
  });
}

/**
 * Asocia un input range con un span y el comando serial $XY= correspondiente.
 * Throttle a ~25 Hz para evitar inundar el UART mientras se arrastra el slider.
 * @param {HTMLInputElement} slider
 * @param {HTMLElement} valueEl   span donde se muestra "N°"
 * @param {string} cmdKey         'sp' | 's1' | 's2'
 */
function bindServoSlider(slider, valueEl, cmdKey) {
  let lastSent = 0;
  let pending  = null;

  const flush = () => {
    if (pending === null) return;
    if (serial.isConnected) serial.sendCommand(`$${cmdKey}=${pending}`);
    pending = null;
    lastSent = Date.now();
  };

  slider.addEventListener('input', () => {
    const v = slider.value;
    valueEl.textContent = `${v}°`;
    pending = v;
    const now = Date.now();
    if (now - lastSent >= 40) flush();   // 25 Hz
  });
  // Al soltar siempre enviar el valor final
  slider.addEventListener('change', flush);
}
