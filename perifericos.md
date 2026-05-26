# Periféricos del Plotter DVD — Justificación Técnica

Este documento detalla por qué se eligió cada periférico del proyecto, su función dentro del sistema, y las consideraciones técnicas detrás de cada decisión.

---

## 1. MCU: ATmega328P (Arduino Uno)

| Especificación | Valor |
|---|---|
| Arquitectura | AVR 8-bit |
| Frecuencia | 16 MHz |
| Flash | 32 KB (30 KB utilizables) |
| SRAM | 2 KB |
| EEPROM | 1 KB |
| GPIO | 14 digitales + 6 analógicos |
| Timers | 3 (2× 8-bit, 1× 16-bit) |
| Comunicación | USART, I²C, SPI |

### ¿Por qué este microcontrolador?

1. **Suficiente para la tarea**: El plotter necesita generar pulsos de paso a paso (2 ejes), controlar 3 servos por PWM, manejar un LCD, leer 2 botones y comunicarse por serial. El ATmega328P tiene exactamente los periféricos necesarios sin excederse.

2. **Ecosistema maduro**: Arduino es la plataforma más documentada del mundo. Cualquier problema de firmware tiene solución documentada.

3. **CNC Shield compatible**: El CNC Shield v3 está diseñado específicamente para Arduino Uno. No hay alternativa directa con otro MCU sin diseñar una PCB custom.

4. **EEPROM interna**: Los 1 KB de EEPROM son suficientes para guardar el estado de recuperación (`PlotterState` ≈ 20 bytes) y la configuración persistente (`ConfigState` ≈ 28 bytes) sin necesidad de memoria externa.

5. **Interrupciones**: El Timer1 de 16 bits permite generar una base de tiempo de 0.5 µs para microsegundos precisos necesarios en el control de servos por bit-bang.

---

## 2. CNC Shield v3

| Especificación | Valor |
|---|---|
| Stepper drivers | 3× sockets (A4988/DRV8825) |
| Pines de step/dir | X: D2/D5, Y: D3/D6, Z: D4/D7 |
| Enable | D8 (LOW activo) |
| Endstops | 3× (X-, Y-, Z-) |
| Spindle PWM | D11 |
| Coolant | D12 |

### ¿Por qué este shield?

1. **Propósito específico**: No es un shield de propósito general, está diseñado para control CNC/plotter. Trae los pines de STEP/DIR/ENABLE organizados y etiquetados.

2. **Drivers A4988**: Cada motor paso a paso usa un driver A4988 que permite:
   - Control con solo 2 pines (STEP + DIR)
   - Microstepping hasta 1/16 (mayor suavidad)
   - Limitación de corriente ajustable (protege los motores)
   - Salida de hasta 35V/2A

3. **Pines reconvertidos**: El shield expone pines que reutilizamos para servos y LCD:
   - D11 (Spindle PWM) → Servo pluma
   - D12 (Coolant) → Servo color 1
   - D13 → Servo color 2
   - A2 (Resume) → LCD D7
   - A3 (CoolEn) → LCD D6
   - A4 (SDA) → LCD Enable
   - A5 (SCL) → LCD RS

4. **Enable global**: D8 controla todos los drivers simultáneamente con una sola señal. Permite apagar los motores en reposo para ahorrar energía y reducir ruido y temperatura.

---

## 3. Motores Paso a Paso de Lectoras DVD

| Especificación | Valor típico |
|---|---|
| Tipo | Bipolar (2 bobinas, 4 hilos) |
| Pasos por revolución | 20 (con A4988 en 1/16 → 320 micro pasos/rev) |
| Rosca | M2 o M3, paso ~0.5-1 mm |
| Corriente | ~150-300 mA por bobina |
| Voltaje nominal | ~3-5 V |

### ¿Por qué motores de DVD?

1. **Reciclaje**: Estos motores se encuentran en cualquier lectora de DVD desechada. Reducen el costo del proyecto a prácticamente cero en la parte mecánica.

2. **Suficiente precisión**: Un motor de DVD típico da ~20 pasos/revolución. Con microstepping 1/16 del A4988 obtenemos 320 micropasos/rev. Con un husillo de paso 1 mm, cada micropaso equivale a 1/320 ≈ 3.1 µm de desplazamiento lineal. Sobrado para dibujo con pluma.

3. **Guías lineales incorporadas**: La lectora de DVD ya incluye guías lineales de metal con muy poco juego y baja fricción, ideales para el movimiento XY del plotter.

4. **Tamaño compacto**: El área de dibujo (~40×40 mm) es pequeña pero suficiente para dibujos tipo sello o tarjeta.

### Limitación

- Sin encoder ni sensor de posición. El sistema funciona en lazo abierto: asumimos que el motor dio los pasos indicados. Si se pierde un paso (por obstáculo o falta de torque), no hay detección. Esto se mitiga con la velocidad moderada (400-600 pasos/s) para evitar pérdida de paso.

---

## 4. Servomotores SG90 (×3)

| Especificación | Valor |
|---|---|
| Tipo | Micro servo 9g |
| Voltaje | 4.8-6 V |
| Torque | 1.8 kg·cm a 4.8V |
| Velocidad | 0.1 s/60° |
| Rango | 0-180° |
| Control | PWM 50 Hz, 1-2 ms pulso |

### 4.1 Servo Pluma (D11)

**Función**: Subir y bajar la pluma del papel.

**Rango de ángulos**:
- `PEN_UP_DEG = 95°` → Pluma levantada (no dibuja)
- `PEN_DOWN_DEG = 50°` → Pluma apoyada (dibuja)

**Justificación**: Necesitamos un actuador rápido, silencioso y de bajo perfil para levantar la pluma entre trazos y al cambiar de posición. El SG90 es el servo más pequeño y barato del mercado. Consume ~200 mA en movimiento y ~10 mA en reposo. El tiempo de ~100 ms para subir/bajar es aceptable para la velocidad del plotter.

### 4.2 Servo Color 1 (D12) y Servo Color 2 (D13)

**Función**: Selector de color mediante 2 servos actuando como bits.

**Combinaciones**:
| T-code | Servo 1 | Servo 2 | Color |
|---|---|---|---|
| T0 | 0° | 0° | Negro (base) |
| T1 | 90° | 0° | Rojo |
| T2 | 0° | 90° | Verde |
| T3 | 90° | 90° | Azul |

**Justificación**: En lugar de un costoso servo de posición continua o un solenoide, usamos 2 servos de 9g como actuadores binarios. Cada servo empuja/retrae un mecanismo que coloca la pluma correspondiente en posición de dibujo. Es una solución de bajo costo (2 servos ≈ $6 USD total) que permite 4 colores sin mecánica compleja.

---

## 5. LCD 16×2 en Modo 4 Bits

| Especificación | Valor |
|---|---|
| Controlador | HD44780 (o compatible) |
| Formato | 2 líneas × 16 caracteres |
| Interfaz | Paralelo 4 bits (ahorra 4 pines) |
| Pines usados | RS (A5), E (A4), D4-D7 (D9, D10, A3, A2) |
| Velocidad | ~1-2 ms por operación |

### ¿Por qué este LCD?

1. **Información en tiempo real**: Muestra estado del plotter, color actual, y barra de progreso sin depender del navegador web. Esencial cuando el plotter está funcionando autónomamente y el usuario no está mirando la pantalla.

2. **Modo 4 bits**: El modo 8 bits necesitaría 8 pines de datos, que no tenemos disponibles. El modo 4 bits reduce el uso a 6 pines (2 de control + 4 de datos), dejando pines libres para servos y botones.

3. **Sin I2C**: Aunque existe un adaptador I2C para LCD, optamos por el modo paralelo directo porque:
   - El bus I2C comparte pines con los botones (A4/A5)
   - La librería I2C introduce latencia adicional (~5 ms por escritura vs ~2 ms en paralelo)
   - No necesitamos el ahorro de pines que daría I2C (ya estamos usando los pines disponibles)

4. **Caracteres personalizados**: Definimos 4 caracteres para la barra de progreso (lleno, medio, cuarto, vacío) que permiten una barra de 11×5 = 55 segmentos de resolución.

---

## 6. Botones Físicos SI (A0) y NO (A1)

| Especificación | Valor |
|---|---|
| Configuración | Pull-up interno (INPUT_PULLUP) |
| Lógica | LOW = presionado, HIGH = liberado |
| Anti-rebote | Software (50 ms de delay + verificación) |

### ¿Por qué botones físicos?

1. **Operación autónoma**: El plotter puede funcionar sin la interfaz web. Los botones permiten:
   - Reanudar dibujo tras corte de luz (SI = continuar, NO = reiniciar)
   - Responder a pausas M0 (SI = continuar)
   - Modo calibración JOG físico ($cal)

2. **Modo JOG**: Manteniendo SI al arrancar se entra al modo de calibración donde los botones controlan el movimiento. NO cambia de eje/dirección, SI mueve 1 mm. Esto permite fijar el origen sin necesidad de computadora.

3. **Pull-up interno**: Ahorramos 2 resistencias externas usando los pull-ups internos del ATmega328P.

### Anti-rebote

Los botones mecánicos rebotan ~10-20 ms al presionarse/soltarse. Implementamos:
```c
if (btn_down()) {
    _delay_ms(50);      // Esperar que se estabilice
    if (btn_down()) {   // Verificar que sigue presionado
        // Acción
        while (btn_down()); // Esperar que suelte
    }
}
```

---

## 7. A4988 Stepper Drivers (en CNC Shield)

| Especificación | Valor |
|---|---|
| Voltaje máximo | 35 V |
| Corriente máxima | 2 A por bobina (con disipador) |
| Microsteps | 1, 1/2, 1/4, 1/8, 1/16 (seleccionable por jumpers) |
| Interfaz | STEP + DIR |
| Protecciones | Sobre temperatura, sobre corriente |

### ¿Por qué A4988?

1. **Interfaz simple**: 2 pines por motor (STEP = pulso para avanzar, DIR = dirección). El driver se encarga de la secuencia de las 2 bobinas, la limitación de corriente y el microstepping.

2. **Microstepping 1/16**: Con jumpers en el CNC Shield configuramos 1/16 de paso. Esto:
   - Reduce vibraciones y ruido
   - Aumenta la resolución efectiva 16×
   - Suaviza el movimiento a baja velocidad

3. **Limitación de corriente**: Se ajusta con un potenciómetro. Esto permite:
   - Usar motores de diferentes voltajes con el mismo driver
   - Evitar sobrecalentamiento
   - Optimizar torque vs temperatura

4. **Sleep/Enable**: El pin ENABLE (D8) permite apagar los drivers cuando el motor no se mueve, reduciendo el consumo y la temperatura.

---

## 8. USART Serial a 115200 baud

| Especificación | Valor |
|---|---|
| Velocidad | 115200 baud |
| Formato | 8N1 (8 bits, sin paridad, 1 stop) |
| Buffer | Circular de 128 bytes |
| U2X | Sí (doble velocidad, error ~2.1%) |

### ¿Por qué 115200 baud?

1. **Velocidad suficiente**: Cada comando G-code tiene ~20-40 bytes. A 115200 baud (≈11.5 KB/s efectivos), enviar 1000 líneas toma ~3-5 segundos, mucho menos que el tiempo de dibujo (~5-10 minutos).

2. **Balance con CPU**: El ATmega328P a 16 MHz puede manejar 115200 baud sin perder caracteres (el bucle principal solo procesa serial entre movimientos de stepper). Velocidades mayores (250000+) aumentan el riesgo de buffer overflow durante los movimientos.

3. **U2X (doble velocidad)**: Con el bit U2X activado, el USART funciona al doble de velocidad de sampleo, reduciendo el error de baud rate de ~3.5% a ~2.1%, aún dentro del margen aceptable (< 2.5%).

---

## 9. EEPROM Interna (1 KB)

| Especificación | Valor |
|---|---|
| Dirección magic byte | 0x00 |
| Dirección PlotterState | 0x01 (≈20 bytes) |
| Dirección ConfigState | 0xC8 (200, ≈28 bytes) |
| Ciclos de escritura | 100,000 por byte |

### ¿Por qué EEPROM?

1. **Recuperación tras corte de luz**: Cada `M101` guarda en EEPROM la posición actual (X, Y), la línea actual, el total de líneas y el color activo. Si el Arduino pierde alimentación y se reinicia, lee estos datos y pregunta si reanudar.

2. **Configuración persistente**: Los valores de calibración (`STEPS_MM_X`, `STEPS_MM_Y`, velocidades, límites) se guardan en EEPROM cuando se modifican vía `$x=`, `$y=`, etc. Así la calibración no se pierde al apagar el plotter.

3. **No requiere hardware externo**: La EEPROM está dentro del ATmega328P. No ocupa pines, no consume corriente adicional, y tiene suficiente capacidad.

4. **Actualización frecuente**: El `M101` puede ejecutarse cada 50 líneas. Con 100,000 ciclos de escritura por byte, la EEPROM duraría ~5 millones de líneas antes de fallar.

---

## 10. Web Serial API (Interfaz de Comunicación)

| Especificación | Valor |
|---|---|
| Tecnología | API nativa del navegador (Chrome/Edge ≥89) |
| Transporte | USB CDC (el Arduino se ve como puerto COM) |
| Velocidad | 115200 baud |
| Seguridad | Solo funciona en HTTPS o localhost |

### ¿Por qué Web Serial API?

1. **Sin software intermedio**: No necesita Node.js, Python, ni ninguna aplicación de escritorio. El navegador se comunica directamente con el Arduino a través del puerto USB.

2. **Cross-platform**: Funciona en Windows, macOS, Linux, ChromeOS. No hay que compilar para cada plataforma.

3. **UI moderna**: La interfaz web permite arrastrar imágenes, previsualizar el trazado en canvas, ver la consola serial en tiempo real, y controlar el plotter con botones. Todo desde el navegador.

4. **localhost seguro**: El servidor Python (`start_server.py`) sirve los archivos en `localhost:8085`, que Chrome/Edge consideran un contexto seguro para la Web Serial API.

---

## 11. Protocolo con Handshake "ok"

### ¿Por qué handshake con "ok"?

1. **Control de flujo**: El Arduino confirma cada comando con "ok". El navegador espera el "ok" antes de enviar el siguiente. Esto evita que el buffer serial del Arduino se desborde.

2. **Sincronización**: Si el Arduino está ocupado (durante un movimiento largo o un delay), retrasa el "ok". El navegador se adapta automáticamente a la velocidad real del plotter.

3. **Detección de errores**: Si el Arduino responde con "error", el navegador puede detener el envío o tomar una acción correctiva.

---

## 12. Interpolación Bresenham

### ¿Por qué Bresenham?

1. **Eficiencia en MCU**: El algoritmo de Bresenham usa solo suma/resta y comparaciones enteras. Sin multiplicaciones, divisiones ni floats en el bucle crítico de tiempo.

2. **Movimiento suave**: Interpola simultáneamente los ejes X e Y, dando la ilusión de movimiento diagonal recto. Sin interpolación, el plotter movería primero un eje y luego el otro, generando escalones.

3. **Velocidad constante**: El delay entre pasos se mantiene constante, dando una velocidad uniforme en todo el trazado.

---

## Mapa de Pines Completo

```
Pin      | Periférico              | Notas
─────────┼─────────────────────────┼──────────────────────
D2       | STEP X                  | Pulso de paso
D3       | STEP Y                  | Pulso de paso
D5       | DIR X                   | Dirección (HIGH/LOW)
D6       | DIR Y                   | Dirección (HIGH/LOW)
D8       | ENABLE                  | LOW = motores activos
D9       | LCD D4                  | Dato LCD bit 0
D10      | LCD D5                  | Dato LCD bit 1
D11      | Servo Pluma (PWM)       | 50 Hz, 1-2 ms pulso
D12      | Servo Color 1 (PWM)     | 50 Hz, 1-2 ms pulso
D13      | Servo Color 2 (PWM)     | 50 Hz, 1-2 ms pulso
A0       | Botón SI (YES)          | Pull-up, LOW = presionado
A1       | Botón NO                | Pull-up, LOW = presionado
A2       | LCD D7                  | Dato LCD bit 3
A3       | LCD D6                  | Dato LCD bit 2
A4       | LCD Enable (E)          | Pulso de enable
A5       | LCD Register Select (RS)| 0 = comando, 1 = dato
RX (D0)  | Serial RX               | 115200 8N1
TX (D1)  | Serial TX               | 115200 8N1
```
