/**
 * serial_handler.js
 * Maneja la comunicación Web Serial API con el Arduino Plotter
 *
 * @module SerialHandler
 */

/**
 * Gestiona la conexión serial con el Arduino mediante la Web Serial API.
 * Proporciona un sistema de cola para enviar comandos G-code, manejo de
 * reanudación desde línea específica, control de pausa/cancelación, y
 * lectura asíncrona del flujo de datos entrantes.
 *
 * @class
 */
class SerialHandler {
  /**
   * @param {Function} [onMessage]   - Callback invocado al recibir un mensaje del sistema.
   * @param {Function} [onConnect]   - Callback invocado cuando se establece la conexión.
   * @param {Function} [onDisconnect] - Callback invocado cuando se pierde o cierra la conexión.
   */
  constructor(onMessage, onConnect, onDisconnect) {
    /** @type {SerialPort|null} Puerto serial abierto con el Arduino. */
    this.port         = null;
    /** @type {ReadableStreamDefaultReader|null} Lector del flujo de entrada del puerto serial. */
    this.reader       = null;
    /** @type {WritableStreamDefaultWriter|null} Escritor del flujo de salida del puerto serial. */
    this.writer       = null;
    /** @type {boolean} Indica si hay una conexión activa con el Arduino. */
    this.isConnected  = false;

    // Callbacks
    /** @type {Function} Callback para mensajes del sistema/estado. */
    this.onMessage    = onMessage    || (() => {});
    /** @type {Function} Callback que se ejecuta al conectar exitosamente. */
    this.onConnect    = onConnect    || (() => {});
    /** @type {Function} Callback que se ejecuta al desconectar. */
    this.onDisconnect = onDisconnect || (() => {});

    // Cola de envío
    /** @type {string[]} Cola de comandos G-code pendientes de enviar. */
    this.queue        = [];
    /** @type {boolean} Flag que indica si estamos esperando confirmación 'ok' del Arduino. */
    this.waitingOk    = false;
    /** @type {boolean} Flag que indica si el envío está pausado. */
    this.paused       = false;
    /** @type {boolean} Flag que indica si el envío ha sido cancelado. */
    this.cancelled    = false;

    // Progreso
    /** @type {number} Número total de líneas G-code a enviar. */
    this.totalLines   = 0;
    /** @type {number} Número de líneas G-code enviadas hasta el momento. */
    this.sentLines    = 0;
    /** @type {Function|null} Callback de progreso, recibe (enviados, total). */
    this.onProgress   = null;

    // Buffer de lectura (los mensajes pueden llegar fragmentados)
    /** @type {string} Buffer de caracteres recibidos sin procesar aún. */
    this.readBuffer   = '';

    // Resumir desde línea específica
    /** @type {number} Línea desde la cual reanudar la transmisión. */
    this.resumeFromLine = 0;

    // Writer persistente (evita adquirir/release en cada envío)
    /** @type {WritableStreamDefaultWriter|null} Writer persistente del puerto serial. */
    this._writer = null;
  }

  // ─────────────────────────────────────────────
  //  CONECTAR
  // ─────────────────────────────────────────────

  /**
   * Solicita un puerto serial al usuario y abre la conexión a la velocidad indicada.
   * Configura el writer persistente, inicia el bucle de lectura, y dispara
   * los callbacks de conexión y mensaje de sistema.
   *
   * @async
   * @param {number} [baudRate=115200] - Velocidad de baudios para la comunicación serial.
   * @returns {Promise<void>} Promesa que se resuelve cuando la conexión se ha establecido.
   * @throws {Error} Si la Web Serial API no está disponible en el navegador.
   * @throws {Error} Si ocurre un error al solicitar o abrir el puerto.
   */
  async connect(baudRate = 115200) {
    if (!('serial' in navigator)) {
      throw new Error('Web Serial API no disponible. Usa Chrome o Edge.');
    }

    try {
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate });

      this.isConnected = true;
      this._writer = this.port.writable.getWriter();
      this._startReadLoop();
      this.onConnect();

      this.onMessage({ type: 'system', text: `Conectado a ${baudRate} baud` });
    } catch (err) {
      throw new Error(`Error de conexión: ${err.message}`);
    }
  }

  // ─────────────────────────────────────────────
  //  DESCONECTAR
  // ─────────────────────────────────────────────

  /**
   * Cierra la conexión serial de forma ordenada: cancela el lector, libera
   * el writer, cierra el puerto, y resetea todos los flags. Dispara los
   * callbacks de desconexión y mensaje de sistema.
   *
   * @async
   * @returns {Promise<void>} Promesa que se resuelve cuando la desconexión ha finalizado.
   */
  async disconnect() {
    this.cancelled = true;
    this.queue     = [];

    try {
      if (this.reader) {
        await this.reader.cancel();
        this.reader = null;
      }
      if (this._writer) {
        try { this._writer.releaseLock(); } catch (_) {}
        this._writer = null;
      }
      if (this.port && this.port.readable) {
        await this.port.close();
      }
    } catch (_) {}

    this.port        = null;
    this.isConnected = false;
    this.waitingOk   = false;
    this.onDisconnect();
    this.onMessage({ type: 'system', text: 'Desconectado' });
  }

  // ─────────────────────────────────────────────
  //  LOOP DE LECTURA (en background)
  // ─────────────────────────────────────────────

  /**
   * Inicia un bucle de lectura asíncrono en background que pipea el flujo
   * legible del puerto a un decodificador de texto, acumula los datos en
   * un buffer interno, y procesa línea por línea los mensajes completos
   * delimitados por '\n'.
   *
   * @async
   * @private
   * @returns {Promise<void>} Promesa que se resuelve cuando el bucle de lectura termina.
   */
  async _startReadLoop() {
    const textDecoder = new TextDecoderStream();
    this.port.readable.pipeTo(textDecoder.writable);
    this.reader = textDecoder.readable.getReader();

    try {
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) break;

        this.readBuffer += value;
        // Procesar líneas completas
        let newlineIdx;
        while ((newlineIdx = this.readBuffer.indexOf('\n')) !== -1) {
          const line = this.readBuffer.slice(0, newlineIdx).trim();
          this.readBuffer = this.readBuffer.slice(newlineIdx + 1);
          if (line.length > 0) {
            this._handleIncoming(line);
          }
        }
      }
    } catch (err) {
      if (!this.cancelled) {
        this.onMessage({ type: 'error', text: `Error de lectura: ${err.message}` });
        this.onDisconnect();
        this.isConnected = false;
      }
    }
  }

  // ─────────────────────────────────────────────
  //  PROCESAR MENSAJE ENTRANTE DEL ARDUINO
  // ─────────────────────────────────────────────

  /**
   * Analiza una línea de texto recibida del Arduino y ejecuta la acción
   * correspondiente:
   * - 'ok': baja el flag waitingOk y envía el siguiente comando de la cola.
   * - 'progress:X/Y': actualiza el progreso.
   * - 'resume_line:N': guarda la línea de reanudación y dispara callback.
   * - 'error': muestra el error en pantalla.
   *
   * @private
   * @param {string} line - Línea de texto recibida del Arduino (sin saltos de línea).
   * @returns {void}
   */
  _handleIncoming(line) {
    this.onMessage({ type: 'recv', text: line });

    // ─ ok: listo para el siguiente comando ─
    if (line.startsWith('ok')) {
      this.waitingOk = false;
      if (!this.paused && !this.cancelled) {
        this._sendNext();
      }

    // ─ progress: X/Y ─
    } else if (line.startsWith('progress:')) {
      const parts = line.replace('progress:', '').split('/');
      const curr  = parseInt(parts[0], 10);
      const total = parseInt(parts[1], 10);
      if (this.onProgress) this.onProgress(curr, total);

    // ─ resume_line: N  (Arduino pide reanudar desde línea N) ─
    } else if (line.startsWith('resume_line:')) {
      const n = parseInt(line.replace('resume_line:', ''), 10);
      this.resumeFromLine = n;
      if (this.onResumeRequest) this.onResumeRequest(n);

    // ─ error ─
    } else if (line.startsWith('error')) {
      this.onMessage({ type: 'error', text: line });
    }
  }

  // ─────────────────────────────────────────────
  //  ENVIAR TEXTO RAW AL ARDUINO
  // ─────────────────────────────────────────────

  /**
   * Codifica un texto en UTF-8 y lo escribe directamente al puerto serial
   * añadiendo un salto de línea al final. No utiliza la cola de comandos.
   *
   * @async
   * @private
   * @param {string} text - Texto a enviar al Arduino.
   * @returns {Promise<void>} Promesa que se resuelve cuando el texto ha sido escrito.
   */
  async _sendRaw(text) {
    if (!this.isConnected || !this._writer) return;
    try {
      const encoded = new TextEncoder().encode(text + '\n');
      await this._writer.write(encoded);
    } catch (err) {
      this.onMessage({ type: 'error', text: `Error de escritura: ${err.message}` });
    }
  }

  // ─────────────────────────────────────────────
  //  CARGAR COLA DE G-CODE Y EMPEZAR ENVÍO
  // ─────────────────────────────────────────────

  /**
   * Procesa el contenido G-code proporcionado: filtra líneas vacías y
   * comentarios, opcionalmente salta líneas según `startFromLine`, llena
   * la cola de comandos, e inicia el envío secuencial llamando a `_sendNext`.
   *
   * @param {string} gcodeContent - Contenido completo del archivo G-code.
   * @param {Object} [options] - Opciones de configuración del envío.
   * @param {number} [options.startFromLine=0] - Número de línea desde el cual comenzar a enviar.
   * @returns {void}
   */
  sendGcode(gcodeContent, options = {}) {
    if (!this.isConnected) {
      this.onMessage({ type: 'error', text: 'No conectado al Arduino.' });
      return;
    }

    this.cancelled = false;
    this.paused    = false;
    this.queue     = [];
    this.sentLines = 0;

    const startFromLine = options.startFromLine || 0;

    // Filtrar líneas: eliminar comentarios vacíos, mantener M101/M100
    const rawLines = gcodeContent.split('\n');
    let lineIndex  = 0;

    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;                    // vacía
      if (trimmed.startsWith(';')) continue;     // solo comentario

      // Quitar comentario en línea
      const cmd = trimmed.split(';')[0].trim();
      if (!cmd) continue;

      if (lineIndex >= startFromLine) {
        this.queue.push(cmd);
      }
      lineIndex++;
    }

    this.totalLines = this.queue.length;
    if (this.onProgress) this.onProgress(0, this.totalLines);

    this.onMessage({ type: 'system', text: `Enviando ${this.totalLines} líneas...` });
    this._sendNext();
  }

  // ─────────────────────────────────────────────
  //  ENVIAR SIGUIENTE COMANDO DE LA COLA
  // ─────────────────────────────────────────────

  /**
   * Extrae y envía el siguiente comando de la cola de G-code. Si la cola
   * está vacía, informa que el envío ha finalizado. Respeta los flags de
   * cancelación y pausa. Espera confirmación 'ok' antes de avanzar.
   *
   * @private
   * @returns {void}
   */
  _sendNext() {
    if (this.cancelled || this.paused) return;
    if (this.queue.length === 0) {
      this.onMessage({ type: 'system', text: '✓ G-code enviado completamente.' });
      if (this.onProgress) this.onProgress(this.totalLines, this.totalLines);
      return;
    }

    const line = this.queue.shift();
    this.sentLines++;
    this.waitingOk = true;

    this.onMessage({ type: 'send', text: line });
    this._sendRaw(line);

    if (this.onProgress) this.onProgress(this.sentLines, this.totalLines);
  }

  // ─────────────────────────────────────────────
  //  ENVIAR COMANDO ÚNICO INMEDIATO (sin cola)
  // ─────────────────────────────────────────────

  /**
   * Envía un comando único de forma inmediata sin pasar por la cola de
   * G-code. Útil para comandos de control como M5, G28, etc.
   *
   * @async
   * @param {string} cmd - Comando a enviar (ej. 'M5', 'G0 X0 Y0').
   * @returns {Promise<void>} Promesa que se resuelve cuando el comando ha sido escrito.
   */
  async sendCommand(cmd) {
    if (!this.isConnected) return;
    this.onMessage({ type: 'send', text: cmd });
    await this._sendRaw(cmd);
  }

  // ─────────────────────────────────────────────
  //  CONTROL DE IMPRESIÓN
  // ─────────────────────────────────────────────

  /**
   * Pausa el envío de la cola de G-code. Los comandos ya enviados se
   * completan, pero no se enviarán nuevos hasta que se llame a `resume()`.
   *
   * @returns {void}
   */
  pause() {
    this.paused = true;
    this.onMessage({ type: 'system', text: 'Impresión pausada.' });
  }

  /**
   * Reanuda el envío de la cola de G-code después de una pausa. Si no hay
   * un 'ok' pendiente, envía el siguiente comando inmediatamente.
   *
   * @returns {void}
   */
  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.onMessage({ type: 'system', text: 'Impresión reanudada.' });
    if (!this.waitingOk) this._sendNext();
  }

  /**
   * Cancela la impresión en curso: vacía la cola, resetea flags, envía
   * comandos de emergencia (subir pluma y volver al origen), y resetea
   * el progreso a cero.
   *
   * @returns {void}
   */
  cancel() {
    this.cancelled = true;
    this.paused    = false;
    this.queue     = [];
    this.waitingOk = false;
    this.sendCommand('M5');      // Subir pluma inmediatamente
    this.sendCommand('G0 X0 Y0'); // Volver al origen
    this.onMessage({ type: 'system', text: '⛔ Impresión cancelada.' });
    if (this.onProgress) this.onProgress(0, 0);
  }

  /**
   * Envía el comando G28 (homing o retorno a posición de reposo) al Arduino.
   *
   * @returns {void}
   */
  home() {
    this.sendCommand('G28');
  }
}
