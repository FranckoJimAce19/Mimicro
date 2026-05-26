/**
 * diagnostics.js
 * Lógica para controlar el panel de diagnósticos mediante Web Serial API.
 * Gestiona la conexión serie, la consola virtual, el control de steppers,
 * servos, LCD, botones físicos, EEPROM y pruebas de latencia (PING).
 */

document.addEventListener('DOMContentLoaded', () => {
  // ==========================================
  //  ELEMENTOS DEL DOM — CONEXIÓN
  // ==========================================
  /** @type {HTMLButtonElement} Botón de conectar/desconectar Arduino */
  const btnConnect = document.getElementById('btn-connect');
  /** @type {HTMLElement} Indicador visual de estado de conexión (punto) */
  const connDot = document.getElementById('conn-dot');
  /** @type {HTMLElement} Texto de estado de conexión */
  const connStatus = document.getElementById('conn-status');

  // ==========================================
  //  ELEMENTOS DEL DOM — CONSOLA SERIE
  // ==========================================
  /** @type {HTMLElement} Contenedor de la consola serie virtual */
  const serialConsole = document.getElementById('serial-console');
  /** @type {HTMLButtonElement} Botón para limpiar la consola */
  const btnClearConsole = document.getElementById('btn-clear-console');

  // ==========================================
  //  ELEMENTOS DEL DOM — STEPPERS (X / Y)
  // ==========================================
  /** @type {NodeListOf<HTMLButtonElement>} Botones de control del stepper X */
  const btnsStepX = document.querySelectorAll('.btn-step-x');
  /** @type {NodeListOf<HTMLButtonElement>} Botones de control del stepper Y */
  const btnsStepY = document.querySelectorAll('.btn-step-y');

  // ==========================================
  //  ELEMENTOS DEL DOM — SERVOMOTORES
  // ==========================================
  /** @type {HTMLInputElement} Slider del servo del lápiz */
  const sliderPen = document.getElementById('servo-pen-slider');
  /** @type {HTMLElement} Indicador del valor del servo del lápiz */
  const valPen = document.getElementById('servo-pen-val');
  /** @type {HTMLInputElement} Slider del servo color 1 */
  const sliderCol1 = document.getElementById('servo-col1-slider');
  /** @type {HTMLElement} Indicador del valor del servo color 1 */
  const valCol1 = document.getElementById('servo-col1-val');
  /** @type {HTMLInputElement} Slider del servo color 2 */
  const sliderCol2 = document.getElementById('servo-col2-slider');
  /** @type {HTMLElement} Indicador del valor del servo color 2 */
  const valCol2 = document.getElementById('servo-col2-val');
  /** @type {NodeListOf<HTMLButtonElement>} Botones de preset de servos */
  const btnsServoPreset = document.querySelectorAll('.btn-servo-preset');

  // ==========================================
  //  ELEMENTOS DEL DOM — LCD
  // ==========================================
  /** @type {HTMLElement} Línea 1 de la LCD virtual */
  const lcdL1 = document.getElementById('lcd-l1');
  /** @type {HTMLElement} Línea 2 de la LCD virtual */
  const lcdL2 = document.getElementById('lcd-l2');
  /** @type {HTMLInputElement} Campo de texto para línea 1 de la LCD */
  const inputLcdL1 = document.getElementById('lcd-input-l1');
  /** @type {HTMLInputElement} Campo de texto para línea 2 de la LCD */
  const inputLcdL2 = document.getElementById('lcd-input-l2');
  /** @type {HTMLButtonElement} Botón para enviar texto a la LCD */
  const btnLcdSend = document.getElementById('btn-lcd-send');

  // ==========================================
  //  ELEMENTOS DEL DOM — BOTONES FÍSICOS
  // ==========================================
  /** @type {HTMLElement} Indicador visual del botón YES */
  const indicatorYes = document.getElementById('indicator-btn-yes');
  /** @type {HTMLElement} Texto de estado del botón YES */
  const stateYesTxt = document.getElementById('btn-yes-state');
  /** @type {HTMLElement} Indicador visual del botón NO */
  const indicatorNo = document.getElementById('indicator-btn-no');
  /** @type {HTMLElement} Texto de estado del botón NO */
  const stateNoTxt = document.getElementById('btn-no-state');
  /** @type {HTMLButtonElement} Botón para consultar estado de botones físicos */
  const btnButtonsPoll = document.getElementById('btn-buttons-poll');

  // ==========================================
  //  ELEMENTOS DEL DOM — EEPROM
  // ==========================================
  /** @type {HTMLButtonElement} Botón para ejecutar prueba de EEPROM */
  const btnEepromTest = document.getElementById('btn-eeprom-test');
  /** @type {HTMLElement} Caja de resultado de la prueba de EEPROM */
  const eepromStatusBox = document.getElementById('eeprom-status-box');

  // ==========================================
  //  ELEMENTOS DEL DOM — PING / LATENCIA
  // ==========================================
  /** @type {HTMLButtonElement} Botón para ejecutar prueba de ping */
  const btnPing = document.getElementById('btn-ping');
  /** @type {HTMLElement} Elemento donde se muestra el resultado del ping */
  const pingResult = document.getElementById('ping-result');

  // ==========================================
  //  ELEMENTOS DEL DOM — TOAST
  // ==========================================
  /** @type {HTMLElement} Elemento de notificación toast */
  const toast = document.getElementById('toast');

  /**
   * Marca de tiempo (performance.now()) en el momento de enviar un PING.
   * Se usa para calcular la latencia cuando se recibe la respuesta PONG.
   * @type {number}
   */
  let pingStart = 0;

  /**
   * Instancia del manejador de comunicación serie (SerialHandler).
   * Se inicializa después de definir los callbacks.
   * @type {SerialHandler|null}
   */
  let serialHandler = null;

  /**
   * Añade una línea de log a la consola serie virtual y hace auto-scroll.
   *
   * @param {'send'|'recv'|'info'} type - Tipo de mensaje: 'send' (enviado),
   *     'recv' (recibido) o 'info' (informativo).
   * @param {string} text - Texto del mensaje a mostrar.
   * @returns {void}
   */
  function logToConsole(type, text) {
    const line = document.createElement('div');
    line.className = `console-line ${type}`;

    const prefix = document.createElement('span');
    prefix.className = 'console-prefix';
    prefix.textContent = type === 'send' ? '▶' : type === 'recv' ? '◀' : '●';

    const content = document.createElement('span');
    content.className = 'console-text';
    content.textContent = text;

    line.appendChild(prefix);
    line.appendChild(content);
    serialConsole.appendChild(line);

    serialConsole.scrollTop = serialConsole.scrollHeight;
  }

  /**
   * Limpia todo el contenido de la consola serie virtual.
   * Se ejecuta al hacer clic en el botón de limpiar consola.
   */
  btnClearConsole.addEventListener('click', () => {
    serialConsole.innerHTML = '';
  });

  /**
   * Muestra una notificación tipo toast con un texto y estilo opcional.
   * El toast se oculta automáticamente después de 3 segundos.
   *
   * @param {string} text - Mensaje a mostrar en el toast.
   * @param {string} [styleClass='ok'] - Clase CSS de estilo ('ok', 'error',
   *     'warn', etc.).
   * @returns {void}
   */
  function showToast(text, styleClass = 'ok') {
    toast.textContent = text;
    toast.className = `toast show ${styleClass}`;
    setTimeout(() => {
      toast.classList.remove('show');
    }, 3000);
  }

  /**
   * Callback ejecutado al recibir un mensaje desde el Arduino vía serie.
   * Muestra el mensaje en la consola virtual y, si es un mensaje entrante
   * ('recv'), analiza el contenido para detectar comandos como PONG,
   * resultados de EEPROM, o estado de botones físicos.
   *
   * @param {{ type: 'send'|'recv'|'info', text: string }} msg - Objeto con
   *     el tipo de mensaje y el texto recibido.
   * @returns {void}
   */
  function onMessageReceived(msg) {
    logToConsole(msg.type, msg.text);

    if (msg.type === 'recv') {
      const line = msg.text.trim();

      if (line === 'PONG') {
        const elapsed = performance.now() - pingStart;
        pingResult.textContent = `${elapsed.toFixed(1)} ms`;
        pingResult.style.color = 'var(--green)';
        showToast(`Latencia medida: ${elapsed.toFixed(0)}ms`, 'ok');
      }

      else if (line.startsWith('OK EEPROM_SUCCESS')) {
        const val = line.split('val=')[1] || '--';
        eepromStatusBox.className = 'eeprom-status success';
        eepromStatusBox.textContent = `ÉXITO: Escritura/Lectura correcta (Valor: ${val})`;
        showToast('Prueba de EEPROM exitosa', 'ok');
      }

      else if (line.startsWith('FAIL EEPROM_ERROR') || line.startsWith('ERROR EEPROM')) {
        eepromStatusBox.className = 'eeprom-status fail';
        eepromStatusBox.textContent = 'FALLO: Error al verificar EEPROM';
        showToast('Error en prueba de EEPROM', 'error');
      }

      else if (line.startsWith('BTN_STATUS') || line.startsWith('OK BUTTONS')) {
        parseButtonStatus(line);
      }
    }
  }

  /**
   * Analiza una línea de estado de botones físicos y actualiza los
   * indicadores visuales en el panel.
   *
   * Formato esperado de `line`:
   * ```
   * BTN_STATUS YES=PRES NO=LIBR
   * OK BUTTONS YES=PRES NO=LIBR
   * ```
   * Los valores posibles son `PRES` (presionado) o `LIBR` (liberado).
   *
   * @param {string} line - Línea de estado con el formato `YES=VALOR
   *     NO=VALOR`.
   * @returns {void}
   */
  function parseButtonStatus(line) {
    const yesMatch = line.match(/YES=(\w+)/);
    const noMatch = line.match(/NO=(\w+)/);

    if (yesMatch) {
      const val = yesMatch[1];
      if (val === 'PRES') {
        indicatorYes.classList.add('active');
        stateYesTxt.textContent = 'PRESIONADO';
      } else {
        indicatorYes.classList.remove('active');
        stateYesTxt.textContent = 'LIBERADO';
      }
    }

    if (noMatch) {
      const val = noMatch[1];
      if (val === 'PRES') {
        indicatorNo.classList.add('active');
        stateNoTxt.textContent = 'PRESIONADO';
      } else {
        indicatorNo.classList.remove('active');
        stateNoTxt.textContent = 'LIBERADO';
      }
    }
  }

  /**
   * Callback ejecutado cuando se establece la conexión serie con el Arduino.
   * Actualiza la interfaz: indica "Conectado", cambia el botón a
   * "Desconectar", habilita todos los controles y muestra un toast de
   * confirmación. También inicializa la LCD virtual con un mensaje de
   * bienvenida.
   *
   * @returns {void}
   */
  function onConnect() {
    connStatus.textContent = 'Conectado';
    connDot.className = 'dot connected';
    btnConnect.textContent = '🔌 Desconectar';
    btnConnect.className = 'btn btn-danger';
    enableControls(true);
    showToast('Arduino conectado en modo diagnóstico', 'ok');

    lcdL1.textContent = "PLOTTER DIAGS    ";
    lcdL2.textContent = "CONECTADO OK     ";
  }

  /**
   * Callback ejecutado cuando se pierde o cierra la conexión serie con el
   * Arduino. Actualiza la interfaz: indica "Desconectado", restaura el botón
   * a "Conectar Arduino", deshabilita los controles y muestra un toast de
   * advertencia.
   *
   * @returns {void}
   */
  function onDisconnect() {
    connStatus.textContent = 'Desconectado';
    connDot.className = 'dot disconnected';
    btnConnect.textContent = '🔌 Conectar Arduino';
    btnConnect.className = 'btn btn-connect';
    enableControls(false);
    showToast('Arduino desconectado', 'warn');
  }

  /**
   * Habilita o deshabilita todos los controles del panel de diagnóstico
   * (steppers, servos, LCD, botones físicos, EEPROM y ping).
   *
   * @param {boolean} enable - `true` para habilitar los controles, `false`
   *     para deshabilitarlos.
   * @returns {void}
   */
  function enableControls(enable) {
    btnsStepX.forEach(b => b.disabled = !enable);
    btnsStepY.forEach(b => b.disabled = !enable);

    sliderPen.disabled = !enable;
    sliderCol1.disabled = !enable;
    sliderCol2.disabled = !enable;
    btnsServoPreset.forEach(b => b.disabled = !enable);

    btnLcdSend.disabled = !enable;

    btnButtonsPoll.disabled = !enable;

    btnEepromTest.disabled = !enable;

    btnPing.disabled = !enable;
  }

  /**
   * Instancia el manejador de comunicación serie con los callbacks definidos.
   * @type {SerialHandler}
   */
  serialHandler = new SerialHandler(onMessageReceived, onConnect, onDisconnect);

  /**
   * Maneja el clic en el botón de conectar/desconectar.
   * Si ya hay conexión activa, la cierra; de lo contrario, inicia una nueva
   * conexión a 115200 baudios.
   */
  btnConnect.addEventListener('click', async () => {
    if (serialHandler.isConnected) {
      await serialHandler.disconnect();
    } else {
      try {
        await serialHandler.connect(115200);
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  /**
   * Asocia los botones de control del stepper X.
   * Lee el atributo `data-steps` para determinar dirección y cantidad de
   * pasos, y envía el comando correspondiente.
   */
  btnsStepX.forEach(btn => {
    btn.addEventListener('click', () => {
      const steps = parseInt(btn.getAttribute('data-steps'), 10);
      const dir = steps >= 0 ? 1 : -1;
      serialHandler.sendCommand(`STEP X ${Math.abs(steps)} ${dir}`);
    });
  });

  /**
   * Asocia los botones de control del stepper Y.
   * Lee el atributo `data-steps` para determinar dirección y cantidad de
   * pasos, y envía el comando correspondiente.
   */
  btnsStepY.forEach(btn => {
    btn.addEventListener('click', () => {
      const steps = parseInt(btn.getAttribute('data-steps'), 10);
      const dir = steps >= 0 ? 1 : -1;
      serialHandler.sendCommand(`STEP Y ${Math.abs(steps)} ${dir}`);
    });
  });

  /**
   * Slider del servo del lápiz: actualiza el valor mostrado en tiempo real
   * durante el arrastre.
   */
  sliderPen.addEventListener('input', () => {
    const val = sliderPen.value;
    valPen.textContent = `${val}°`;
  });

  /**
   * Slider del servo del lápiz: envía el comando al Arduino al soltar el
   * slider (cambio confirmado).
   */
  sliderPen.addEventListener('change', () => {
    serialHandler.sendCommand(`SERVO PEN ${sliderPen.value}`);
  });

  /**
   * Slider del servo color 1: actualiza el valor mostrado en tiempo real
   * durante el arrastre.
   */
  sliderCol1.addEventListener('input', () => {
    const val = sliderCol1.value;
    valCol1.textContent = `${val}°`;
  });

  /**
   * Slider del servo color 1: envía el comando al Arduino al soltar el
   * slider (cambio confirmado).
   */
  sliderCol1.addEventListener('change', () => {
    serialHandler.sendCommand(`SERVO COL1 ${sliderCol1.value}`);
  });

  /**
   * Slider del servo color 2: actualiza el valor mostrado en tiempo real
   * durante el arrastre.
   */
  sliderCol2.addEventListener('input', () => {
    const val = sliderCol2.value;
    valCol2.textContent = `${val}°`;
  });

  /**
   * Slider del servo color 2: envía el comando al Arduino al soltar el
   * slider (cambio confirmado).
   */
  sliderCol2.addEventListener('change', () => {
    serialHandler.sendCommand(`SERVO COL2 ${sliderCol2.value}`);
  });

  /**
   * Botones de presets de servos: al hacer clic, leen los atributos
   * `data-servo` y `data-angle`, actualizan el slider correspondiente y
   * envían el comando al Arduino.
   */
  btnsServoPreset.forEach(btn => {
    btn.addEventListener('click', () => {
      const servo = btn.getAttribute('data-servo');
      const angle = btn.getAttribute('data-angle');

      if (servo === 'pen') {
        sliderPen.value = angle;
        valPen.textContent = `${angle}°`;
        serialHandler.sendCommand(`SERVO PEN ${angle}`);
      } else if (servo === 'col1') {
        sliderCol1.value = angle;
        valCol1.textContent = `${angle}°`;
        serialHandler.sendCommand(`SERVO COL1 ${angle}`);
      } else if (servo === 'col2') {
        sliderCol2.value = angle;
        valCol2.textContent = `${angle}°`;
        serialHandler.sendCommand(`SERVO COL2 ${angle}`);
      }
    });
  });

  /**
   * Botón de envío a LCD: toma el texto de los campos de entrada,
   * lo trunca a 16 caracteres por línea, lo rellena con espacios,
   * actualiza la LCD virtual y envía el comando al Arduino.
   */
  btnLcdSend.addEventListener('click', () => {
    let l1 = inputLcdL1.value.substring(0, 16);
    let l2 = inputLcdL2.value.substring(0, 16);

    const padL1 = l1.padEnd(16, ' ');
    const padL2 = l2.padEnd(16, ' ');

    lcdL1.textContent = padL1;
    lcdL2.textContent = padL2;

    serialHandler.sendCommand(`LCD ${l1}|${l2}`);
  });

  /**
   * Botón de consulta de botones físicos: envía el comando 'BUTTONS'
   * al Arduino para solicitar el estado actual de los botones YES y NO.
   */
  btnButtonsPoll.addEventListener('click', () => {
    serialHandler.sendCommand('BUTTONS');
  });

  /**
   * Botón de prueba de EEPROM: limpia el estado anterior, muestra un
   * mensaje de "Enviando..." y envía el comando 'EEPROM' al Arduino.
   */
  btnEepromTest.addEventListener('click', () => {
    eepromStatusBox.className = 'eeprom-status';
    eepromStatusBox.textContent = 'Enviando comando de prueba...';
    serialHandler.sendCommand('EEPROM');
  });

  /**
   * Botón de ping: reinicia el resultado, establece el color en amarillo
   * (en espera), guarda la marca de tiempo actual y envía el comando
   * 'PING' al Arduino.
   */
  btnPing.addEventListener('click', () => {
    pingResult.textContent = 'Calculando...';
    pingResult.style.color = 'var(--yellow)';
    pingStart = performance.now();
    serialHandler.sendCommand('PING');
  });
});
