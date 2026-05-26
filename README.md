# 🖊 Plotter DVD Casero con Cambio de Color Automático (RGB)

Este proyecto es un plotter de dibujo casero construido utilizando piezas de lectoras de DVD antiguas (para los ejes X e Y), controlado por un **Arduino Uno** con un **Arduino CNC Shield v3**. El sistema incluye un cabezal de pluma de 4 colores accionado por servomotores, una pantalla LCD 16x2 para visualizar el progreso y botones físicos para interactuar. Cuenta con protección contra cortes de energía, permitiendo reanudar el dibujo desde el punto exacto donde se interrumpió.

---

## 🚀 Características
1. **Área de Dibujo Compacta:** Basada en motores paso a paso y guías de DVD (típicamente de 40x40mm a 80x80mm).
2. **Sistema Multi-Color:** Soporte para pluma de 4 colores mediante 2 servomotores selectores (2 bits, 4 combinaciones) y 1 servomotor para subir/bajar la pluma.
3. **Interfaz Web Unificada:** 
   - Carga de imágenes por arrastrar y soltar (Drag & Drop).
   - Conversión de imagen a G-code en tiempo real.
   - Modos de dibujo: **Blanco y Negro** (trazado continuo) y **Color RGB** (descomposición en canales Rojo, Verde y Azul con cambio automático de pluma).
   - Conexión serial directa desde el navegador mediante **Web Serial API** (sin necesidad de instalar software intermedio).
   - Consola serial integrada para comandos manuales y depuración.
4. **Pantalla LCD 16x2 I2C:** Muestra el color seleccionado, el estado del plotter y una barra de progreso fluida (porcentaje y caracteres de densidad personalizada).
5. **Recuperación tras Cortes de Luz:** 
   - La línea actual de dibujo se almacena periódicamente en la EEPROM del Arduino.
   - Si se desconecta la alimentación y se reinicia, el Arduino muestra un mensaje en pantalla: *"¿Cont. dibujo? [SI] o [NO]"*.
   - A través de la interfaz web, se abre un modal que te permite sincronizar y continuar la impresión desde la línea exacta interrumpida.

---

## 🔌 Conexiones de Hardware (Arduino Uno + CNC Shield v3)

El Arduino CNC Shield v3 se monta directamente sobre el Arduino Uno. A continuación se detallan las conexiones del cableado:

| Componente | Pin en CNC Shield / Arduino | Notas |
| :--- | :--- | :--- |
| **Driver Eje X** | Zócalo Eje X | Motor del carro X (DVD) |
| **Driver Eje Y** | Zócalo Eje Y | Motor del carro Y (DVD) |
| **Pin Enable** | D8 (interno Shield) | Habilita/deshabilita los motores |
| **Servo Pluma** | **D11 / Spindle PWM (Z+)** | Sube o baja la pluma del papel |
| **Servo Color 1** | **D12 / Coolant (SpnDir)** | Bit 0 del selector de pluma |
| **Servo Color 2** | **D13** *(Pin Digital 13)* | Bit 1 del selector de pluma |
| **LCD RS** | **A5** (Pin SCL) | Registro de selección (Register Select) |
| **LCD E** | **A4** (Pin SDA) | Habilitación (Enable) |
| **LCD D4** | **D9** (Pin X-Limit) | Bit de datos 4 |
| **LCD D5** | **D10** (Pin Y-Limit) | Bit de datos 5 |
| **LCD D6** | **A3** (Pin CoolEn) | Bit de datos 6 |
| **LCD D7** | **A2** (Pin Resume) | Bit de datos 7 |
| **Botón SÍ** | **A0** (Entrada con Pull-Up) | Conectado a GND al presionarse |
| **Botón NO** | **A1** (Entrada con Pull-Up) | Conectado a GND al presionarse |

> [!IMPORTANT]
> **Alimentación:** Los servomotores consumen picos de corriente significativos al moverse. Se recomienda **no** alimentarlos directamente desde el pin de 5V del Arduino Uno. En su lugar, usa una fuente externa de 5V/2A y conecta las masas (GND) del Arduino y la fuente externa entre sí.
> El CNC Shield requiere alimentación externa de 12V (en sus bornes principales) para los motores paso a paso.

---

## 🛠 Mecanismo del Selector de 4 Colores
El cambio de color se realiza utilizando 2 servomotores (`servoCol1` y `servoCol2`) colocados en un mecanismo basculante o de carrusel de 2 grados de libertad. Las posiciones de los dos servos actúan como una tabla binaria para seleccionar 4 colores (`T0`, `T1`, `T2`, `T3` en G-code):

| Código G-Code | Color Representativo | Ángulo Servo 1 (`D12`) | Ángulo Servo 2 (`D13`) |
| :---: | :--- | :---: | :---: |
| **`T0`** | Negro / Base | `0°` | `0°` |
| **`T1`** | Rojo | `90°` | `0°` |
| **`T2`** | Verde | `0°` | `90°` |
| **`T3`** | Azul | `90°` | `90°` |

> [!TIP]
> Puedes calibrar y ajustar libremente estos ángulos en el firmware para adaptarlo a tu diseño mecánico tridimensional. Modifica la matriz `COLOR_ANGLES` en la línea 84 de [PlotterFirmware.ino](file:///d:/Proyectos/Microcontroladores/ProyectoFinal/firmware/PlotterFirmware/PlotterFirmware.ino):
> ```cpp
> int COLOR_ANGLES[4][2] = {
>   {  0,   0},   // T0
>   { 90,   0},   // T1
>   {  0,  90},   // T2
>   { 90,  90}    // T3
> };
> ```

---

## 📐 Calibración del Firmware

Antes de dibujar por primera vez, realiza los siguientes ajustes en el archivo [PlotterFirmware.ino](file:///d:/Proyectos/Microcontroladores/ProyectoFinal/firmware/PlotterFirmware/PlotterFirmware.ino):

1. **Resolución de los ejes (Pasos por milímetro):**
   Las variables `STEPS_MM_X` y `STEPS_MM_Y` controlan la escala del dibujo. Por defecto están en `80.0`.
   - Si tu motor usa un tornillo sin fin de 3mm de paso y el motor tiene 200 pasos por vuelta con microstepping de 1/8:
     $$\text{Pasos por mm} = \frac{200 \times 8}{3} = 533.33$$
   - Puedes configurar esto de forma permanente en el código o enviando los comandos configuradores por la consola serial:
     - Escribe `$x=533.33` y presiona Enviar para ajustar el eje X.
     - Escribe `$y=533.33` y presiona Enviar para ajustar el eje Y.
     - Escribe `$$` para verificar la configuración actual del plotter.

2. **Ángulos de la pluma (Levantar/Bajar):**
   Ajusta las constantes `PEN_UP_DEG` (por defecto `95`) y `PEN_DOWN_DEG` (por defecto `50`) para que la pluma presione suavemente el papel pero se despegue por completo al trasladarse.

---

## 🖥 Guía de Inicio Rápido (Software)

1. **Subir el firmware al Arduino:**
   - Abre la carpeta `firmware/PlotterFirmware` en el Arduino IDE.
   - Conecta tu Arduino Uno y sube el sketch a la placa (se utiliza la librería estándar **LiquidCrystal** preinstalada en el IDE).

2. **Iniciar la Interfaz Web:**
   - Haz doble clic en el archivo [start.bat](file:///d:/Proyectos/Microcontroladores/ProyectoFinal/start.bat) en la raíz del proyecto.
   - Esto abrirá una consola que ejecutará un servidor HTTP local seguro (`http://localhost:8085`) y lanzará tu navegador Chrome o Edge de forma automática.
   *(Nota: La Web Serial API requiere correr bajo un entorno localhost o HTTPS por seguridad).*

3. **Uso de la Interfaz:**
   - Haz clic en **🔌 Conectar Arduino** y selecciona el puerto COM de tu Arduino en la ventana emergente.
   - Arrastra una imagen a la zona de carga (o haz clic en ella).
   - Configura las dimensiones en milímetros (ej: `80 x 80`), el umbral de contraste y las velocidades de trazado.
   - Selecciona el modo: **Blanco/Negro** para dibujos sencillos o **Color RGB** para dibujos a color.
   - Haz clic en **⚡ Generar G-code**. Verás una previsualización del trazado en tiempo real en la pantalla y tarjetas con los archivos generados.
   - En el panel inferior, selecciona el archivo G-code generado y haz clic en **▶ Iniciar Dibujo**.

---

## 🛡 Comportamiento ante Cortes de Energía (Recuperación)

Si el plotter está dibujando y de repente se corta la luz:

1. El Arduino almacena el progreso de las líneas procesadas (gracias a los comandos de sincronización rápida `M101` que se inyectan en el G-code cada 50 comandos de dibujo).
2. Cuando vuelve la luz y se enciende el Arduino, el LCD mostrará:
   ```text
   Cont. dibujo?
   [SI] o [NO]
   ```
3. Si presionas el botón físico **SÍ** (pin `A0`) en el plotter:
   - El Arduino se configurará para reanudar el trabajo, restaurará la última posición X/Y guardada y enviará por el puerto serie el mensaje `resume_line:XXXXX`.
4. Al abrir o estar conectado a la Interfaz Web en la computadora:
   - Se mostrará automáticamente un cuadro de diálogo flotante informando que hay un trabajo interrumpido.
   - Al hacer clic en **✓ Sí, continuar**, la web cargará el dibujo en la cola a partir de la línea exacta en la que se interrumpió la alimentación.
   - Presiona **▶ Iniciar Dibujo** en la web y el plotter continuará su trabajo sin dañar el boceto.
5. Si presionas el botón físico **NO** (pin `A1`) en el plotter, la EEPROM se limpia y el dispositivo vuelve al estado inicial en espera de un nuevo dibujo.
#   M i m i c r o  
 