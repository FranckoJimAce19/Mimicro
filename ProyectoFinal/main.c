/*
 * ================================================================
 *  PLOTTER DVD - Firmware v1.1 (Bare-metal AVR-GCC)
 *
 *  MCU:   ATmega328P @ 16 MHz
 *  Build: avr-gcc, -Os (sin dependencias Arduino)
 *
 *  Cableado idéntico al firmware Arduino original (CNC Shield v3 +
 *  LCD 16x2 paralelo + 3 servos + 2 botones).
 *
 *  --- Calibración / Fijación del CERO (origen) ---
 *  Permite indicar al plotter dónde debe comenzar a dibujar:
 *    1. Botones:  mantener pulsado SI al arrancar -> modo JOG
 *                  SI = mover en la dirección actual (paso 1 mm)
 *                  NO = cambia de eje/dirección (X+ -> X- -> Y+ -> Y- -> FIJAR)
 *                  En "FIJAR": SI confirma el cero, NO vuelve a X+.
 *    2. Serial:   $cal        -> entra al modo JOG físico
 *                  $jx<mm>     -> jog incremental X (acepta signo, ej. $jx-0.5)
 *                  $jy<mm>     -> jog incremental Y
 *                  $setzero    -> fija la posición actual como (0,0)
 *    3. G-code:   G92 X0 Y0   (mismo efecto que $setzero)
 *
 *  Protocolo serial (115200 8N1) idéntico al firmware original.
 * ================================================================
 */

/** Frecuencia del procesador en Hz (16 MHz). */
#define F_CPU 16000000UL

/** Velocidad de baudios para el puerto serie. */
#define BAUD  115200UL

#include <avr/io.h>
#include <avr/interrupt.h>
#include <avr/eeprom.h>
#include <util/delay.h>
#include <stdint.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <stdio.h>
#include <math.h>

/* ====================== Mapeo de pines (Arduino -> AVR) ====================== */
/* Steppers / Enable (CNC Shield v3) */

/** Puerto DDR para el pin STEP del eje X (Arduino D2). */
#define X_STEP_DDR    DDRD
/** Puerto de datos para el pin STEP del eje X (Arduino D2). */
#define X_STEP_PORT   PORTD
/** Bit del pin STEP del eje X (Arduino D2). */
#define X_STEP_BIT    PD2
/** Puerto DDR para el pin STEP del eje Y (Arduino D3). */
#define Y_STEP_DDR    DDRD
/** Puerto de datos para el pin STEP del eje Y (Arduino D3). */
#define Y_STEP_PORT   PORTD
/** Bit del pin STEP del eje Y (Arduino D3). */
#define Y_STEP_BIT    PD3
/** Puerto DDR para el pin DIR del eje X (Arduino D5). */
#define X_DIR_DDR     DDRD
/** Puerto de datos para el pin DIR del eje X (Arduino D5). */
#define X_DIR_PORT    PORTD
/** Bit del pin DIR del eje X (Arduino D5). */
#define X_DIR_BIT     PD5
/** Puerto DDR para el pin DIR del eje Y (Arduino D6). */
#define Y_DIR_DDR     DDRD
/** Puerto de datos para el pin DIR del eje Y (Arduino D6). */
#define Y_DIR_PORT    PORTD
/** Bit del pin DIR del eje Y (Arduino D6). */
#define Y_DIR_BIT     PD6
/** Puerto DDR para el pin ENABLE de los drivers (Arduino D8). */
#define EN_DDR        DDRB
/** Puerto de datos para el pin ENABLE de los drivers (Arduino D8). */
#define EN_PORT       PORTB
/** Bit del pin ENABLE de los drivers (Arduino D8); LOW = encendido. */
#define EN_BIT        PB0

/* Servos */

/** Puerto DDR para el servo de la pluma (Arduino D11). */
#define SV_PEN_DDR    DDRB
/** Puerto de datos para el servo de la pluma (Arduino D11). */
#define SV_PEN_PORT   PORTB
/** Bit del servo de la pluma (Arduino D11). */
#define SV_PEN_BIT    PB3
/** Puerto DDR para el servo selector de color 1 (Arduino D12). */
#define SV_C1_DDR     DDRB
/** Puerto de datos para el servo selector de color 1 (Arduino D12). */
#define SV_C1_PORT    PORTB
/** Bit del servo selector de color 1 (Arduino D12). */
#define SV_C1_BIT     PB4
/** Puerto DDR para el servo selector de color 2 (Arduino D13). */
#define SV_C2_DDR     DDRB
/** Puerto de datos para el servo selector de color 2 (Arduino D13). */
#define SV_C2_PORT    PORTB
/** Bit del servo selector de color 2 (Arduino D13). */
#define SV_C2_BIT     PB5

/* Botones (activo LOW, pull-up interno) */

/** Puerto DDR para los botones (A0, A1). */
#define BTN_DDR       DDRC
/** Puerto de datos (pull-up) para los botones (A0, A1). */
#define BTN_PORT      PORTC
/** Puerto de entrada para los botones (A0, A1). */
#define BTN_PIN       PINC
/** Bit del botón SI (Arduino A0). */
#define BTN_YES_BIT   PC0
/** Bit del botón NO (Arduino A1). */
#define BTN_NO_BIT    PC1

/* LCD 4 bits (RS, E en PORTC; D4..D7 entre PORTB y PORTC) */

/** Puerto DDR para la línea RS del LCD (Arduino A5). */
#define LCD_RS_DDR    DDRC
/** Puerto de datos para la línea RS del LCD (Arduino A5). */
#define LCD_RS_PORT   PORTC
/** Bit de la línea RS del LCD (Arduino A5). */
#define LCD_RS_BIT    PC5
/** Puerto DDR para la línea E del LCD (Arduino A4). */
#define LCD_E_DDR     DDRC
/** Puerto de datos para la línea E del LCD (Arduino A4). */
#define LCD_E_PORT    PORTC
/** Bit de la línea E del LCD (Arduino A4). */
#define LCD_E_BIT     PC4
/** Puerto DDR para el bit D4 del LCD (Arduino D9). */
#define LCD_D4_DDR    DDRB
/** Puerto de datos para el bit D4 del LCD (Arduino D9). */
#define LCD_D4_PORT   PORTB
/** Bit del dato D4 del LCD (Arduino D9). */
#define LCD_D4_BIT    PB1
/** Puerto DDR para el bit D5 del LCD (Arduino D10). */
#define LCD_D5_DDR    DDRB
/** Puerto de datos para el bit D5 del LCD (Arduino D10). */
#define LCD_D5_PORT   PORTB
/** Bit del dato D5 del LCD (Arduino D10). */
#define LCD_D5_BIT    PB2
/** Puerto DDR para el bit D6 del LCD (Arduino A3). */
#define LCD_D6_DDR    DDRC
/** Puerto de datos para el bit D6 del LCD (Arduino A3). */
#define LCD_D6_PORT   PORTC
/** Bit del dato D6 del LCD (Arduino A3). */
#define LCD_D6_BIT    PC3
/** Puerto DDR para el bit D7 del LCD (Arduino A2). */
#define LCD_D7_DDR    DDRC
/** Puerto de datos para el bit D7 del LCD (Arduino A2). */
#define LCD_D7_PORT   PORTC
/** Bit del dato D7 del LCD (Arduino A2). */
#define LCD_D7_BIT    PC2

/**
 * Pone en 1 un bit de un puerto.
 * @param port puerto (ej. PORTB)
 * @param bit  número de bit (ej. PB0)
 */
#define SETP(port, bit) ((port) |=  (1 << (bit)))

/**
 * Pone en 0 un bit de un puerto.
 * @param port puerto (ej. PORTB)
 * @param bit  número de bit (ej. PB0)
 */
#define CLRP(port, bit) ((port) &= ~(1 << (bit)))

/**
 * Lee el valor de un bit de un puerto de entrada.
 * @param pin  registro PIN (ej. PINC)
 * @param bit  número de bit (ej. PC0)
 * @return     1 si el bit está alto, 0 si está bajo
 */
#define RDIN(pin,  bit) (((pin) >> (bit)) & 1)

/* ====================== Constantes ====================== */

/** Ángulo del servo de la pluma cuando está levantada (grados, valor runtime). */
static int PEN_UP_DEG = 95;

/** Ángulo del servo de la pluma cuando está apoyada (grados, valor runtime). */
static int PEN_DOWN_DEG = 50;

/** Tiempo de espera para que el selector de color se estabilice (ms). */
#define COLOR_SETTLE_MS  800

/** Valor mágico para verificar que la EEPROM contiene datos válidos. */
#define EEPROM_MAGIC_VAL   0xA5

/** Dirección EEPROM donde se guarda el byte mágico de estado del plotter. */
#define EEPROM_ADDR_MAGIC  ((uint8_t*)0)

/** Dirección EEPROM donde se guarda el estado del plotter (PlotterState). */
#define EEPROM_ADDR_DATA   ((void*)1)

/** Dirección EEPROM donde se guarda el byte mágico de configuración. */
#define EEPROM_ADDR_CONFIG_MAGIC ((uint8_t*)200)

/** Dirección EEPROM donde se guarda la configuración (ConfigState). */
#define EEPROM_ADDR_CONFIG_DATA  ((void*)201)

/**
 * Estructura que contiene la configuración persistente (ajustable desde
 * comandos $x=, $y=, $f=, $r=, $w=, $h=).
 */
typedef struct {
    /** Pasos por milímetro del eje X (float). */
    float steps_mm_x;
    /** Pasos por milímetro del eje Y (float). */
    float steps_mm_y;
    /** Velocidad de dibujo en mm/min (long). */
    long  speed_draw;
    /** Velocidad de desplazamiento rápido en mm/min (long). */
    long  speed_fast;
    /** Límite físico máximo del eje X en mm (float). */
    float limit_x_max;
    /** Límite físico máximo del eje Y en mm (float). */
    float limit_y_max;
    /** Ángulo servo pluma arriba (0-180). */
    int   pen_up_deg;
    /** Ángulo servo pluma abajo (0-180). */
    int   pen_down_deg;
    /** Ángulos selector de color [color][servo]. */
    int   color_angles[4][2];
} ConfigState;

/** Tamaño máximo del buffer de comandos recibidos por USART. */
#define CMD_BUFFER_SIZE  128

/* Caracteres LCD para barra de progreso */

/** Patrón LCD: bloque completamente lleno (5x8 píxeles). */
static const uint8_t lcFull[8]  = {0x1F,0x1F,0x1F,0x1F,0x1F,0x1F,0x1F,0x1F};

/** Patrón LCD: bloque medio lleno (mitad derecha, 5x8 píxeles). */
static const uint8_t lcHalf[8]  = {0x1E,0x1E,0x1E,0x1E,0x1E,0x1E,0x1E,0x1E};

/** Patrón LCD: bloque 1/4 lleno (tercio derecho, 5x8 píxeles). */
static const uint8_t lcQrtr[8]  = {0x18,0x18,0x18,0x18,0x18,0x18,0x18,0x18};

/** Patrón LCD: vacío (5x8 píxeles). */
static const uint8_t lcEmpty[8] = {0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00};

/** Índice del carácter LCD personalizado para bloque lleno. */
#define LCD_CHAR_FULL   0

/** Índice del carácter LCD personalizado para bloque medio. */
#define LCD_CHAR_HALF   1

/** Índice del carácter LCD personalizado para bloque 1/4. */
#define LCD_CHAR_QRTR   2

/** Índice del carácter LCD personalizado para bloque vacío. */
#define LCD_CHAR_EMPTY  3

/** Nombres de los colores en español para mostrar en LCD. */
static const char* const COLOR_NAMES[4] = {"Negro", "Rojo ", "Verde", "Azul "};

/** Carácter abreviatura de cada color (para LCD/Serial). */
static const char        COLOR_CHARS[4] = {' ', 'R', 'G', 'B'};

/**
 * Ángulos del selector de color para cada servo (grados).
 * [color][0] = ángulo servo 1, [color][1] = ángulo servo 2.
 */
static int COLOR_ANGLES[4][2] = {
    {  0,   0},   /**< Negro: ambos servos en 0° */
    { 90,   0},   /**< Rojo:  servo1 a 90°, servo2 a 0° */
    {  0,  90},   /**< Verde: servo1 a 0°, servo2 a 90° */
    { 90,  90}    /**< Azul:  ambos servos a 90° */
};

/* ====================== Configuración runtime ====================== */

/** Pasos por milímetro del eje X (valor runtime, se carga desde EEPROM). */
static float STEPS_MM_X = 80.0f;

/** Pasos por milímetro del eje Y (valor runtime, se carga desde EEPROM). */
static float STEPS_MM_Y = 80.0f;

/** Velocidad de dibujo en mm/min (valor runtime). */
static long  SPEED_DRAW = 400;

/** Velocidad de desplazamiento rápido en mm/min (valor runtime). */
static long  SPEED_FAST = 600;

/** Velocidad de retorno a home en mm/min (valor runtime). */
static long  SPEED_HOME = 250;

/** Límite máximo del eje X en mm (~1 pulgada). */
static float LIMIT_X_MAX = 25.4f;

/** Límite máximo del eje Y en mm (~1 pulgada). */
static float LIMIT_Y_MAX = 25.4f;

/** Límite mínimo del eje X en mm (origen). */
static float LIMIT_X_MIN = 0.0f;

/** Límite mínimo del eje Y en mm (origen). */
static float LIMIT_Y_MIN = 0.0f;

/* ====================== Estado del plotter ====================== */

/**
 * Estructura que representa el estado completo del plotter en un instante,
 * utilizada para guardar/restaurar progreso en EEPROM.
 */
typedef struct {
    /** Posición X en mm. */
    float   x_mm;
    /** Posición Y en mm. */
    float   y_mm;
    /** Línea actual del trabajo (progreso). */
    long    curr_line;
    /** Número total de líneas del trabajo. */
    long    total_lines;
    /** Índice del color activo (0-3). */
    uint8_t color;
} PlotterState;

/** Coordenada X actual del plotter en mm. */
static float   gX = 0.0f;

/** Coordenada Y actual del plotter en mm. */
static float   gY = 0.0f;

/** Indica si la pluma está apoyada (true = abajo, false = arriba). */
static bool    gPenDown = false;

/** Índice del color activo (0 = Negro, 1 = Rojo, 2 = Verde, 3 = Azul). */
static uint8_t gColor = 0;

/** Número de línea actual del trabajo que se está procesando. */
static long    gCurrLine = 0;

/** Número total de líneas del trabajo en curso. */
static long    gTotalLines = 0;

/** Ángulo actual del servo de la pluma en grados. Se reasigna en servos_init() al valor de PEN_UP_DEG vigente. */
static uint8_t g_pen_angle  = 95;

/** Ángulo actual del servo selector de color 1 en grados. */
static uint8_t g_col1_angle = 0;

/** Ángulo actual del servo selector de color 2 en grados. */
static uint8_t g_col2_angle = 0;

/** Buffer circular para almacenar los comandos entrantes del USART. */
static char    cmdBuf[CMD_BUFFER_SIZE];

/** Longitud actual del comando almacenado en cmdBuf. */
static uint8_t cmdLen = 0;

/** Microsegundos del último pulso enviado al servo de la pluma (keepalive). */
static volatile uint32_t g_last_pen_pulse_us = 0;

/** Microsegundos del último pulso enviado a los servos de color (keepalive). */
static volatile uint32_t g_last_col_pulse_us = 0;

/**
 * Bandera para suprimir la verificación de límites software.
 * Se activa durante el modo JOG/calibración para permitir
 * movimiento libre.
 */
static bool gIgnoreLimits = false;

/* ====================== Reloj µs/ms (Timer1, /8 → 0.5 µs/tick) ====================== */

/**
 * Contador de microsegundos high-res (parte alta).
 * Se incrementa cada desbordamiento del Timer1 (cada 32768 µs).
 * Volátil porque se modifica desde la ISR.
 */
static volatile uint32_t g_micros_high = 0;

/**
 * ISR de desbordamiento del Timer1.
 * Se ejecuta cada 65536 ticks × 0.5 µs = 32768 µs.
 * Incrementa el contador de microsegundos de la parte alta.
 * @note Deshabilita otras interrupciones implícitamente durante la ejecución.
 */
ISR(TIMER1_OVF_vect) {
    /* 65536 ticks * 0.5 µs = 32768 µs por overflow */
    g_micros_high += 32768UL;
}

/**
 * Inicializa el Timer1 para temporización de microsegundos.
 * Configura: modo normal, prescaler /8 → 2 MHz → 0.5 µs/tick.
 * Habilita la interrupción por desbordamiento.
 */
static void timer1_init(void) {
    TCCR1A = 0;
    TCCR1B = (1 << CS11);            /* clk/8 -> 2 MHz */
    TCNT1  = 0;
    TIMSK1 = (1 << TOIE1);
}

/**
 * Obtiene el tiempo actual en microsegundos desde el inicio.
 * @return número de microsegundos transcurridos (uint32_t, wraps ~71 min).
 * @note Deshabilita interrupciones momentáneamente para lectura atómica.
 */
static uint32_t micros_now(void) {
    uint8_t sreg = SREG;
    cli();
    uint16_t t = TCNT1;
    uint32_t h = g_micros_high;
    /* Corrige si el overflow ocurrió entre leer TCNT1 y leer g_micros_high */
    if ((TIFR1 & (1 << TOV1)) && t < 1000) {
        h += 32768UL;
    }
    SREG = sreg;
    return h + (uint32_t)(t >> 1);   /* /2 porque cada tick son 0.5 µs */
}

/**
 * Retardo por software en microsegundos (busy-wait).
 * @param us microsegundos a esperar
 * @note Bloquea la CPU durante la espera.
 */
static void delay_us_v(uint32_t us) {
    uint32_t start = micros_now();
    while ((micros_now() - start) < us) { /* busy-wait */ }
}

/**
 * Retardo por software en milisegundos.
 * @param ms milisegundos a esperar
 * @note Bloquea la CPU durante la espera.
 */
static void delay_ms_v(uint32_t ms) {
    while (ms--) _delay_ms(1);
}

/* ====================== USART ====================== */

/**
 * Inicializa el USART0 en modo asíncrono.
 * Configura: 115200 baud (nominal), 8N1, U2X activo.
 * Habilita recepción y transmisión.
 */
static void usart_init(void) {
    /* U2X=1, UBRR=16 -> 117647 baud @16MHz (115200 nominal, error 2.1%) */
    UCSR0A = (1 << U2X0);
    UBRR0H = 0;
    UBRR0L = 16;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}

/**
 * Envía un carácter por el USART0 (bloqueante).
 * @param c carácter a transmitir
 */
static void usart_putc(char c) {
    while (!(UCSR0A & (1 << UDRE0)));
    UDR0 = (uint8_t)c;
}

/**
 * Verifica si hay datos disponibles en el búfer de recepción del USART0.
 * @return true si hay al menos un carácter disponible
 */
static bool usart_available(void) {
    return (UCSR0A & (1 << RXC0)) != 0;
}

/**
 * Lee un carácter del USART0 (bloqueante).
 * @return el carácter recibido
 */
static char usart_getc(void) {
    while (!usart_available());
    return (char)UDR0;
}

/** Envía una cadena terminada en '\0' por USART. */
static void sprint(const char* s)  { while (*s) usart_putc(*s++); }

/** Envía una cadena terminada en '\0' por USART con CR+LF al final. */
static void sprintln(const char* s){ sprint(s); usart_putc('\r'); usart_putc('\n'); }

/**
 * Envía un número flotante por USART (con 2 decimales).
 * @param v valor flotante a enviar
 */
static void sprint_f(float v) {
    char buf[16];
    dtostrf(v, 0, 2, buf);
    sprint(buf);
}

/**
 * Envía un entero largo por USART.
 * @param v valor entero a enviar
 */
static void sprint_l(long v) {
    char buf[16];
    ltoa(v, buf, 10);
    sprint(buf);
}

/** Envía la respuesta "ok" por USART. */
static void send_ok(void) { sprintln("ok"); }

/* ====================== LCD 16x2 (4 bits) ====================== */

/**
 * Genera el pulso de habilitación (E) del LCD.
 * El pulso dura aproximadamente 2 µs en alto y 50 µs en bajo.
 */
static void lcd_pulse_e(void) {
    SETP(LCD_E_PORT, LCD_E_BIT);
    _delay_us(2);
    CLRP(LCD_E_PORT, LCD_E_BIT);
    _delay_us(50);
}

/**
 * Escribe un nibble (4 bits) en el bus de datos del LCD.
 * Los bits se escriben en D4, D5, D6, D7 y luego se pulsa E.
 * @param nib nibble (bits 0-3) a escribir
 */
static void lcd_write_nibble(uint8_t nib) {
    if (nib & 0x01) SETP(LCD_D4_PORT, LCD_D4_BIT); else CLRP(LCD_D4_PORT, LCD_D4_BIT);
    if (nib & 0x02) SETP(LCD_D5_PORT, LCD_D5_BIT); else CLRP(LCD_D5_PORT, LCD_D5_BIT);
    if (nib & 0x04) SETP(LCD_D6_PORT, LCD_D6_BIT); else CLRP(LCD_D6_PORT, LCD_D6_BIT);
    if (nib & 0x08) SETP(LCD_D7_PORT, LCD_D7_BIT); else CLRP(LCD_D7_PORT, LCD_D7_BIT);
    lcd_pulse_e();
}

/**
 * Escribe un byte completo en el LCD (dato o comando).
 * @param byte   valor a escribir
 * @param isData true para escribir un dato, false para un comando
 */
static void lcd_write(uint8_t byte, bool isData) {
    if (isData) SETP(LCD_RS_PORT, LCD_RS_BIT); else CLRP(LCD_RS_PORT, LCD_RS_BIT);
    lcd_write_nibble(byte >> 4);
    lcd_write_nibble(byte & 0x0F);
    _delay_us(50);
}

/** Envía un comando al LCD. */
static void lcd_cmd (uint8_t c) { lcd_write(c, false); }

/** Envía un dato (carácter) al LCD. */
static void lcd_data(uint8_t c) { lcd_write(c, true);  }

/** Limpia la pantalla del LCD. */
static void lcd_clear(void)               { lcd_cmd(0x01); _delay_ms(2); }

/**
 * Posiciona el cursor del LCD en una columna y fila.
 * @param col columna (0-15)
 * @param row fila (0 o 1)
 */
static void lcd_set_cursor(uint8_t col, uint8_t row) {
    lcd_cmd(0x80 | (col + (row ? 0x40 : 0)));
}

/** Imprime una cadena en la posición actual del LCD. */
static void lcd_print(const char* s)      { while (*s) lcd_data((uint8_t)*s++); }

/**
 * Graba un carácter personalizado en la CGRAM del LCD.
 * @param loc índice (0-7) donde almacenar el patrón
 * @param pat puntero a 8 bytes con el patrón del carácter
 */
static void lcd_create_char(uint8_t loc, const uint8_t* pat) {
    lcd_cmd(0x40 | ((loc & 7) << 3));
    for (uint8_t i = 0; i < 8; i++) lcd_data(pat[i]);
}

/**
 * Inicializa el LCD en modo 4 bits, 2 líneas, 5x8.
 * Configura los pines como salidas, secuencia de inicialización
 * estándar del HD44780.
 */
static void lcd_init(void) {
    SETP(LCD_RS_DDR, LCD_RS_BIT);
    SETP(LCD_E_DDR,  LCD_E_BIT);
    SETP(LCD_D4_DDR, LCD_D4_BIT);
    SETP(LCD_D5_DDR, LCD_D5_BIT);
    SETP(LCD_D6_DDR, LCD_D6_BIT);
    SETP(LCD_D7_DDR, LCD_D7_BIT);
    CLRP(LCD_RS_PORT, LCD_RS_BIT);
    CLRP(LCD_E_PORT,  LCD_E_BIT);

    _delay_ms(40);
    lcd_write_nibble(0x03); _delay_ms(5);
    lcd_write_nibble(0x03); _delay_us(150);
    lcd_write_nibble(0x03); _delay_us(150);
    lcd_write_nibble(0x02); _delay_us(150);  /* 4-bit mode */

    lcd_cmd(0x28);  /* 4-bit, 2 líneas, 5x8 */
    lcd_cmd(0x0C);  /* display on, cursor off */
    lcd_cmd(0x06);  /* entry mode: avance derecha */
    lcd_clear();
}

/**
 * Imprime dos líneas completas (16 caracteres cada una) en el LCD,
 * rellenando con espacios si son más cortas.
 * @param l1 primera línea (se rellena a 16 chars)
 * @param l2 segunda línea (se rellena a 16 chars)
 */
static void lcd_print2(const char* l1, const char* l2) {
    lcd_set_cursor(0, 0); lcd_print(l1);
    uint8_t len1 = 0; while (l1[len1]) len1++;
    while (len1 < 16) { lcd_data(' '); len1++; }
    lcd_set_cursor(0, 1); lcd_print(l2);
    uint8_t len2 = 0; while (l2[len2]) len2++;
    while (len2 < 16) { lcd_data(' '); len2++; }
}

/* ====================== Servos (bit-bang) ======================
 * Refresca los 3 servos con pulsos secuenciales de 50 Hz. Cycles
 * indica cuántos pulsos enviar (cada uno ~20 ms). El bit-bang
 * sobre Timer1 funciona porque sólo se usa al cambiar pluma/color,
 * nunca durante el movimiento de los steppers.
 */

/**
 * Refresca los tres servos (pluma, color1, color2) mediante bit-bang.
 * Genera pulsos PWM secuenciales de ~50 Hz durante el número de ciclos
 * indicado. Cada ciclo dura ~20 ms.
 * @param cycles número de ciclos de 20 ms a ejecutar
 * @note Bloquea la CPU durante cycles × 20 ms. No debe usarse durante
 *       movimiento de steppers.
 */
/**
 * Envía un pulso completo al servo de la pluma (calcula ancho desde
 * g_pen_angle) y actualiza el timestamp keepalive.
 */
static void servo_pen_pulse(void) {
    uint16_t us = 500 + (uint16_t)((uint32_t)g_pen_angle * 2000UL / 180UL);
    SETP(SV_PEN_PORT, SV_PEN_BIT);
    delay_us_v(us);
    CLRP(SV_PEN_PORT, SV_PEN_BIT);
    g_last_pen_pulse_us = micros_now();
}

/**
 * Envía un pulso completo a los servos de color (calcula desde
 * g_col1_angle / g_col2_angle) y actualiza el timestamp keepalive.
 */
static void servo_color_pulse(void) {
    uint16_t c1_us = 500 + (uint16_t)((uint32_t)g_col1_angle * 2000UL / 180UL);
    uint16_t c2_us = 500 + (uint16_t)((uint32_t)g_col2_angle * 2000UL / 180UL);

    SETP(SV_C1_PORT, SV_C1_BIT);
    delay_us_v(c1_us);
    CLRP(SV_C1_PORT, SV_C1_BIT);

    SETP(SV_C2_PORT, SV_C2_BIT);
    delay_us_v(c2_us);
    CLRP(SV_C2_PORT, SV_C2_BIT);
    g_last_col_pulse_us = micros_now();
}

/**
 * Refresca los tres servos mediante bit-bang durante el número de ciclos
 * indicado (cada ciclo ~20 ms a 50 Hz).
 * Tras el último ciclo los servos se quedan sin pulsos, por lo que
 * debe llamarse a servo_keepalive() periódicamente para mantener
 * la posición del servo de la pluma.
 */
static void servos_refresh(uint16_t cycles) {
    for (uint16_t i = 0; i < cycles; i++) {
        servo_pen_pulse();
        servo_color_pulse();
        uint32_t elapsed = micros_now() - g_last_pen_pulse_us;
        if (elapsed < 20000UL) delay_us_v(20000UL - elapsed);
    }
}

/**
 * Mantiene el servo de la pluma en su posición actual enviando un pulso
 * si han pasado >= 18 ms desde el último. Debe llamarse periódicamente
 * desde moveTo() y desde el loop principal.
 */
static void servo_pen_keepalive(void) {
    uint32_t now = micros_now();
    if (now - g_last_pen_pulse_us >= 18000UL) {
        uint16_t us = 500 + (uint16_t)((uint32_t)g_pen_angle * 2000UL / 180UL);
        SETP(SV_PEN_PORT, SV_PEN_BIT);
        delay_us_v(us);
        CLRP(SV_PEN_PORT, SV_PEN_BIT);
        g_last_pen_pulse_us = micros_now();
    }
}

/**
 * Mantiene los servos de color en su posición actual.
 */
static void servo_color_keepalive(void) {
    uint32_t now = micros_now();
    if (now - g_last_col_pulse_us >= 18000UL) {
        uint16_t c1_us = 500 + (uint16_t)((uint32_t)g_col1_angle * 2000UL / 180UL);
        uint16_t c2_us = 500 + (uint16_t)((uint32_t)g_col2_angle * 2000UL / 180UL);
        SETP(SV_C1_PORT, SV_C1_BIT);
        delay_us_v(c1_us);
        CLRP(SV_C1_PORT, SV_C1_BIT);
        SETP(SV_C2_PORT, SV_C2_BIT);
        delay_us_v(c2_us);
        CLRP(SV_C2_PORT, SV_C2_BIT);
        g_last_col_pulse_us = micros_now();
    }
}

/**
 * Inicializa los servos: configura los pines como salidas, asegura
 * pulsos en bajo, establece los ángulos por defecto (pluma arriba,
 * color negro) y emite ~500 ms de pulsos para posicionar.
 */
static void servos_init(void) {
    SETP(SV_PEN_DDR, SV_PEN_BIT);
    SETP(SV_C1_DDR,  SV_C1_BIT);
    SETP(SV_C2_DDR,  SV_C2_BIT);
    CLRP(SV_PEN_PORT, SV_PEN_BIT);
    CLRP(SV_C1_PORT,  SV_C1_BIT);
    CLRP(SV_C2_PORT,  SV_C2_BIT);

    g_pen_angle  = PEN_UP_DEG;
    g_col1_angle = (uint8_t)COLOR_ANGLES[0][0];
    g_col2_angle = (uint8_t)COLOR_ANGLES[0][1];
    g_last_pen_pulse_us = 0;
    g_last_col_pulse_us = 0;
    servos_refresh(25);  /* ~500 ms para posicionar al arranque */
}

/**
 * Sube o baja la pluma cambiando el ángulo del servo.
 * @param down true para bajar la pluma, false para subirla
 * @note Bloquea ~160 ms (8 ciclos de servo) para posicionar.
 */
static void set_pen(bool down) {
    g_pen_angle = down ? PEN_DOWN_DEG : PEN_UP_DEG;
    gPenDown = down;
    servos_refresh(8);   /* ~160 ms */
}

/* ====================== Steppers ====================== */

/**
 * Genera un pulso STEP en el eje X (~3 µs).
 * Función inline para máxima velocidad en el bucle de Bresenham.
 */
static inline void step_x(void) {
    SETP(X_STEP_PORT, X_STEP_BIT);
    _delay_us(3);
    CLRP(X_STEP_PORT, X_STEP_BIT);
}

/**
 * Genera un pulso STEP en el eje Y (~3 µs).
 * Función inline para máxima velocidad en el bucle de Bresenham.
 */
static inline void step_y(void) {
    SETP(Y_STEP_PORT, Y_STEP_BIT);
    _delay_us(3);
    CLRP(Y_STEP_PORT, Y_STEP_BIT);
}

/**
 * Inicializa los pines de los steppers (STEP, DIR, ENABLE) como salidas.
 * Los motores empiezan desactivados (ENABLE = HIGH).
 */
static void steppers_init(void) {
    SETP(X_STEP_DDR, X_STEP_BIT);
    SETP(Y_STEP_DDR, Y_STEP_BIT);
    SETP(X_DIR_DDR,  X_DIR_BIT);
    SETP(Y_DIR_DDR,  Y_DIR_BIT);
    SETP(EN_DDR,     EN_BIT);
    SETP(EN_PORT,    EN_BIT);  /* HIGH = motores desactivados */
}

/**
 * Mueve los steppers a la posición (tx, ty) usando interpolación lineal
 * de Bresenham para trayectorias diagonales suaves.
 * @param tx    posición destino en X (mm)
 * @param ty    posición destino en Y (mm)
 * @param speed velocidad en mm/min
 * @note Si gIgnoreLimits es false, recorta tx/ty a los límites software.
 *       Activa los drivers al inicio; si la pluma está arriba los desactiva
 *       al finalizar.
 */
static void moveTo(float tx, float ty, long speed) {
    if (!gIgnoreLimits) {
        if (isnan(tx) || isinf(tx)) tx = gX;
        if (isnan(ty) || isinf(ty)) ty = gY;
        if (tx > LIMIT_X_MAX) tx = LIMIT_X_MAX;
        if (tx < LIMIT_X_MIN) tx = LIMIT_X_MIN;
        if (ty > LIMIT_Y_MAX) ty = LIMIT_Y_MAX;
        if (ty < LIMIT_Y_MIN) ty = LIMIT_Y_MIN;
    }

    long dx = lroundf((tx - gX) * STEPS_MM_X);
    long dy = lroundf((ty - gY) * STEPS_MM_Y);

    if (dx == 0 && dy == 0) {
        gX = tx; gY = ty;
        return;
    }

    CLRP(EN_PORT, EN_BIT);  /* enable drivers */

    if (dx >= 0) SETP(X_DIR_PORT, X_DIR_BIT); else CLRP(X_DIR_PORT, X_DIR_BIT);
    if (dy >= 0) SETP(Y_DIR_PORT, Y_DIR_BIT); else CLRP(Y_DIR_PORT, Y_DIR_BIT);

    long ax = labs(dx);
    long ay = labs(dy);

    long stepUs = 1000000L / (speed > 1 ? speed : 1);
    if (stepUs < 80) stepUs = 80;

    if (ax >= ay) {
        long err = 2 * ay - ax;
        for (long i = 0; i < ax; i++) {
            step_x();
            if (err >= 0) { step_y(); err -= 2 * ax; }
            err += 2 * ay;
            delay_us_v((uint32_t)stepUs);
            servo_pen_keepalive();
        }
    } else {
        long err = 2 * ax - ay;
        for (long i = 0; i < ay; i++) {
            step_y();
            if (err >= 0) { step_x(); err -= 2 * ay; }
            err += 2 * ax;
            delay_us_v((uint32_t)stepUs);
            servo_pen_keepalive();
        }
    }

    gX = tx; gY = ty;

    if (!gPenDown) SETP(EN_PORT, EN_BIT);   /* apagar motores en reposo */
}

/* ====================== Home / Color ====================== */

/**
 * Ejecuta la secuencia de home: levanta la pluma, se mueve al origen
 * (0,0) a velocidad de home, y resetea las coordenadas internas.
 */
static void doHome(void) {
    lcd_print2("Volviendo al    ", "origen...       ");
    set_pen(false);
    moveTo(0.0f, 0.0f, SPEED_HOME);
    gX = 0.0f; gY = 0.0f;
    lcd_print2("En origen       ", "                ");
}

/**
 * Cambia al color especificado moviendo los servos del selector.
 * @param color índice del color (0 = Negro, 1 = Rojo, 2 = Verde, 3 = Azul)
 * @note Si el color ya está activo, no hace nada.
 *       Levanta la pluma antes de cambiar y espera ~800 ms para
 *       que el selector se estabilice.
 */
static void set_color(uint8_t color) {
    if (color == gColor) return;
    set_pen(false);
    g_col1_angle = (uint8_t)COLOR_ANGLES[color][0];
    g_col2_angle = (uint8_t)COLOR_ANGLES[color][1];
    servos_refresh(40);   /* ~800 ms */
    gColor = color;

    char l1[17];
    snprintf(l1, sizeof(l1), "Color: %-6s    ", COLOR_NAMES[color]);
    lcd_set_cursor(0, 0);
    lcd_print(l1);
}

/* ====================== LCD progreso ====================== */

/**
 * Dibuja una barra de progreso en el LCD de 11 caracteres de ancho
 * usando los patrones personalizados (lleno, medio, cuarto, vacío)
 * seguida del porcentaje numérico.
 * @param pct porcentaje completado (0-100)
 */
static void draw_progress_bar(int pct) {
    const int total_units = 55;
    int filled = (int)((long)pct * total_units / 100);
    for (int c = 0; c < 11; c++) {
        int cell = filled - c * 5;
        if      (cell >= 5) lcd_data(LCD_CHAR_FULL);
        else if (cell >= 3) lcd_data(LCD_CHAR_HALF);
        else if (cell >= 1) lcd_data(LCD_CHAR_QRTR);
        else                lcd_data(LCD_CHAR_EMPTY);
    }
    char buf[6];
    snprintf(buf, sizeof(buf), "%3d%%", pct);
    lcd_print(buf);
}

/**
 * Actualiza la pantalla LCD con el progreso actual del dibujo.
 * Muestra "Dibujando..." con el indicador de color en la primera línea
 * y la barra de progreso con porcentaje en la segunda.
 */
static void update_lcd_progress(void) {
    char l1[17];
    snprintf(l1, sizeof(l1), "Dibujando...%c   ", COLOR_CHARS[gColor]);
    lcd_set_cursor(0, 0); lcd_print(l1);

    int pct = 0;
    if (gTotalLines > 0) pct = (int)(100L * gCurrLine / gTotalLines);
    lcd_set_cursor(0, 1);
    draw_progress_bar(pct);
}

/* ====================== EEPROM ====================== */

/**
 * Guarda el estado actual del plotter (posición, progreso, color)
 * en la EEPROM para permitir reanudación tras apagado.
 * Escribe el byte mágico de validación y los datos en bloque.
 */
static void eeprom_save(void) {
    PlotterState st;
    st.x_mm        = gX;
    st.y_mm        = gY;
    st.curr_line   = gCurrLine;
    st.total_lines = gTotalLines;
    st.color       = gColor;
    eeprom_update_byte(EEPROM_ADDR_MAGIC, EEPROM_MAGIC_VAL);
    eeprom_update_block(&st, EEPROM_ADDR_DATA, sizeof(st));
}

/**
 * Invalida los datos guardados en EEPROM escribiendo 0x00
 * en la dirección del byte mágico, marcando que no hay
 * progreso que reanudar.
 */
static void eeprom_clear(void) {
    eeprom_update_byte(EEPROM_ADDR_MAGIC, 0x00);
}

/**
 * Guarda la configuración actual (STEPS_MM_X, STEPS_MM_Y,
 * SPEED_DRAW, SPEED_FAST, LIMIT_X_MAX, LIMIT_Y_MAX) en EEPROM.
 */
static void config_save(void) {
    ConfigState cfg;
    cfg.steps_mm_x   = STEPS_MM_X;
    cfg.steps_mm_y   = STEPS_MM_Y;
    cfg.speed_draw   = SPEED_DRAW;
    cfg.speed_fast   = SPEED_FAST;
    cfg.limit_x_max  = LIMIT_X_MAX;
    cfg.limit_y_max  = LIMIT_Y_MAX;
    cfg.pen_up_deg   = PEN_UP_DEG;
    cfg.pen_down_deg = PEN_DOWN_DEG;
    for (int i = 0; i < 4; i++) {
        cfg.color_angles[i][0] = COLOR_ANGLES[i][0];
        cfg.color_angles[i][1] = COLOR_ANGLES[i][1];
    }
    eeprom_update_byte(EEPROM_ADDR_CONFIG_MAGIC, EEPROM_MAGIC_VAL);
    eeprom_update_block(&cfg, EEPROM_ADDR_CONFIG_DATA, sizeof(cfg));
}

/**
 * Carga la configuración desde la EEPROM si el byte mágico
 * es válido. En caso contrario, mantiene los valores por defecto.
 */
static void config_load(void) {
    if (eeprom_read_byte(EEPROM_ADDR_CONFIG_MAGIC) != EEPROM_MAGIC_VAL) return;
    ConfigState cfg;
    eeprom_read_block(&cfg, EEPROM_ADDR_CONFIG_DATA, sizeof(cfg));
    if (cfg.steps_mm_x > 0.0f && cfg.steps_mm_x < 5000.0f) STEPS_MM_X  = cfg.steps_mm_x;
    if (cfg.steps_mm_y > 0.0f && cfg.steps_mm_y < 5000.0f) STEPS_MM_Y  = cfg.steps_mm_y;
    if (cfg.speed_draw > 0)   SPEED_DRAW  = cfg.speed_draw;
    if (cfg.speed_fast > 0)   SPEED_FAST  = cfg.speed_fast;
    if (cfg.limit_x_max > 0)  LIMIT_X_MAX = cfg.limit_x_max;
    if (cfg.limit_y_max > 0)  LIMIT_Y_MAX = cfg.limit_y_max;
    if (cfg.pen_up_deg   >= 0 && cfg.pen_up_deg   <= 180) PEN_UP_DEG   = cfg.pen_up_deg;
    if (cfg.pen_down_deg >= 0 && cfg.pen_down_deg <= 180) PEN_DOWN_DEG = cfg.pen_down_deg;
    for (int i = 0; i < 4; i++) {
        int a = cfg.color_angles[i][0];
        int b = cfg.color_angles[i][1];
        if (a >= 0 && a <= 180) COLOR_ANGLES[i][0] = a;
        if (b >= 0 && b <= 180) COLOR_ANGLES[i][1] = b;
    }
}

/* ====================== Botones ====================== */

/**
 * Inicializa los pines de los botones SI y NO como entradas
 * digitales con resistencia pull-up interna activada.
 */
static void buttons_init(void) {
    CLRP(BTN_DDR, BTN_YES_BIT);   /* entrada */
    CLRP(BTN_DDR, BTN_NO_BIT);
    SETP(BTN_PORT, BTN_YES_BIT);  /* pull-up */
    SETP(BTN_PORT, BTN_NO_BIT);
}

/** Lee el botón SI (activo en LOW). @return true si está presionado. */
static inline bool btn_yes_down(void) { return RDIN(BTN_PIN, BTN_YES_BIT) == 0; }

/** Lee el botón NO (activo en LOW). @return true si está presionado. */
static inline bool btn_no_down(void)  { return RDIN(BTN_PIN, BTN_NO_BIT)  == 0; }

/**
 * Obtiene el tiempo actual en milisegundos desde el inicio.
 * @return número de milisegundos transcurridos
 */
static uint32_t millis_now(void) { return micros_now() / 1000UL; }

/**
 * Espera hasta 60 segundos a que se presione un botón (SI o NO).
 * Implementa debounce por software (50 ms).
 * @param[out] yes true si se presionó SI, false si se presionó NO
 * @note Si transcurren 60 s sin pulsación, retorna con *yes = false.
 */
static void wait_for_button(bool* yes) {
    *yes = false;
    uint32_t start = millis_now();
    while ((millis_now() - start) < 60000UL) {
        if (btn_yes_down()) {
            _delay_ms(50);
            if (btn_yes_down()) {
                *yes = true;
                while (btn_yes_down());
                return;
            }
        }
        if (btn_no_down()) {
            _delay_ms(50);
            if (btn_no_down()) {
                *yes = false;
                while (btn_no_down());
                return;
            }
        }
    }
}

/* ====================== MODO CALIBRACIÓN (fijar origen) ======================
 * Mueve los ejes con SI/NO hasta que la pluma quede sobre el punto
 * donde el dibujo debe empezar; al confirmar, esa posición pasa a ser (0,0).
 * NO          : avanza el modo  X+ -> X- -> Y+ -> Y- -> FIJAR -> X+ ...
 * SI          : en X+/X-/Y+/Y-  jog de +/- 1 mm en ese eje/dirección
 *               en FIJAR        confirma cero y sale
 */

/**
 * Modo de calibración interactivo usando los botones SI y NO.
 * Permite desplazar la herramienta en pasos de 1 mm por cada eje
 * y fijar la posición actual como origen (0,0).
 * Desactiva temporalmente los límites software y mantiene los
 * drivers activos durante toda la rutina.
 * @note Entrada bloqueante. Solo retorna cuando el usuario confirma
 *       el cero o cancela.
 */
static void calibration_jog_mode(void) {
    const char* labels[5] = {
        "Modo Cal: X+    ",
        "Modo Cal: X-    ",
        "Modo Cal: Y+    ",
        "Modo Cal: Y-    ",
        "Modo Cal: FIJAR "
    };
    uint8_t state = 0;
    bool redraw = true;

    /* Durante la calibración ignoramos límites software para poder
       posicionar libremente. Habilitamos drivers continuos. */
    gIgnoreLimits = true;
    CLRP(EN_PORT, EN_BIT);
    sprintln("ok CAL JOG START");

    while (1) {
        if (redraw) {
            lcd_clear();
            lcd_set_cursor(0, 0); lcd_print(labels[state]);
            lcd_set_cursor(0, 1);
            if (state == 4) {
                lcd_print("SI=cero NO=>vol ");
            } else {
                char xb[8], yb[8], l2[17];
                dtostrf(gX, 5, 1, xb);
                dtostrf(gY, 5, 1, yb);
                snprintf(l2, sizeof(l2), "X%s Y%s", xb, yb);
                lcd_print(l2);
            }
            redraw = false;
        }

        if (btn_yes_down()) {
            _delay_ms(40);
            if (btn_yes_down()) {
                if (state == 4) {
                    gX = 0.0f; gY = 0.0f;
                    eeprom_clear();
                    lcd_print2("CERO fijado!    ", "Listo a dibujar ");
                    sprint("cal_zero:"); sprint_f(gX); usart_putc(','); sprint_f(gY); sprintln("");
                    sprintln("ok CAL DONE");
                    while (btn_yes_down());
                    _delay_ms(500);
                    break;
                } else {
                    float dx = 0.0f, dy = 0.0f;
                    switch (state) {
                        case 0: dx =  1.0f; break;
                        case 1: dx = -1.0f; break;
                        case 2: dy =  1.0f; break;
                        case 3: dy = -1.0f; break;
                    }
                    moveTo(gX + dx, gY + dy, SPEED_HOME);
                    redraw = true;
                }
                while (btn_yes_down());
                _delay_ms(40);
            }
        }

        if (btn_no_down()) {
            _delay_ms(40);
            if (btn_no_down()) {
                state = (uint8_t)((state + 1) % 5);
                redraw = true;
                while (btn_no_down());
                _delay_ms(40);
            }
        }
    }

    gIgnoreLimits = false;
    SETP(EN_PORT, EN_BIT);  /* drivers off */
}

/* ====================== Parser G-code ====================== */

/**
 * Verifica si un comando contiene un determinado parámetro (letra).
 * @param cmd   cadena del comando
 * @param param letra del parámetro a buscar
 * @return true si la letra aparece en cmd
 */
static bool has_param(const char* cmd, char param) {
    return strchr(cmd, param) != NULL;
}

/**
 * Extrae el valor numérico flotante de un parámetro en el comando.
 * @param cmd   cadena del comando
 * @param param letra del parámetro (ej. 'X', 'Y', 'F')
 * @return valor flotante encontrado, o 0.0 si no existe
 */
static float parse_param(const char* cmd, char param) {
    const char* p = strchr(cmd, param);
    if (!p) return 0.0f;
    return (float)atof(p + 1);
}

/**
 * Verifica si hay un trabajo previo guardado en EEPROM y pregunta
 * al usuario si desea reanudarlo. Si hay datos válidos, restaura
 * posición, progreso y color.
 * @note Bloqueante: espera respuesta del botón hasta 60 s.
 *       Si no hay datos o el usuario rechaza, limpia la EEPROM.
 */
static void check_and_resume(void) {
    if (eeprom_read_byte(EEPROM_ADDR_MAGIC) != EEPROM_MAGIC_VAL) {
        lcd_print2("Listo. Esperando", "  comandos...   ");
        sprintln("ok PLOTTER READY");
        return;
    }
    PlotterState st;
    eeprom_read_block(&st, EEPROM_ADDR_DATA, sizeof(st));

    if (st.total_lines <= 0 || st.curr_line < 0 || st.curr_line > st.total_lines) {
        eeprom_clear();
        lcd_print2("Listo. Esperando", "  comandos...   ");
        sprintln("ok PLOTTER READY");
        return;
    }

    lcd_print2("Cont. dibujo?   ", "[SI] o [NO]     ");
    bool yes = false;
    wait_for_button(&yes);

    if (yes) {
        gX = st.x_mm;
        gY = st.y_mm;
        gCurrLine   = st.curr_line;
        gTotalLines = st.total_lines;
        gColor      = st.color;
        sprint("resume_line:"); sprint_l(gCurrLine); sprintln("");
        sprintln("ok RESUMED");
        update_lcd_progress();
    } else {
        eeprom_clear();
        lcd_print2("Listo. Esperando", "  comandos...   ");
        sprintln("ok PLOTTER READY");
    }
}

/**
 * Procesa un comando completo (G-code o comando extendido $).
 * Soporta G0, G1, G4, G28, G92, M0, M2, M3, M5, M100, M101,
 * T[n], $x=, $y=, $f=, $r=, $w=, $h=, $$, $I, $CAL, $SETZERO,
 * $jx, $jy.
 * @param cmd cadena del comando a procesar (sin CR/LF)
 * @note Modifica variables globales: gX, gY, gPenDown, gColor,
 *       gCurrLine, gTotalLines, g_pen_angle, STEPS_MM_X, etc.
 */
static void process_command(char* cmd) {
    /* Eliminar comentario en línea */
    char* comment = strchr(cmd, ';');
    if (comment) *comment = '\0';

    while (*cmd == ' ') cmd++;
    if (*cmd == '\0') { send_ok(); return; }

    char type = cmd[0];

    if (type == 'G') {
        int code = atoi(cmd + 1);
        switch (code) {
            case 0: {
                float tx = has_param(cmd, 'X') ? parse_param(cmd, 'X') : gX;
                float ty = has_param(cmd, 'Y') ? parse_param(cmd, 'Y') : gY;
                set_pen(false);
                moveTo(tx, ty, SPEED_FAST);
                break;
            }
            case 1: {
                float tx = has_param(cmd, 'X') ? parse_param(cmd, 'X') : gX;
                float ty = has_param(cmd, 'Y') ? parse_param(cmd, 'Y') : gY;
                float f  = has_param(cmd, 'F') ? parse_param(cmd, 'F') : (float)SPEED_DRAW;
                if (f < 50.0f) f = 50.0f;
                if (f > 5000.0f) f = 5000.0f;
                if (!gPenDown) set_pen(true);
                moveTo(tx, ty, (long)f);
                break;
            }
            case 4: {
                uint32_t ms = has_param(cmd, 'P') ? (uint32_t)parse_param(cmd, 'P') :
                              has_param(cmd, 'S') ? (uint32_t)(parse_param(cmd, 'S') * 1000.0f) : 0;
                if (ms > 30000UL) ms = 30000UL;
                if (ms > 0) delay_ms_v(ms);
                break;
            }
            case 28: doHome(); break;
            case 92:
                if (has_param(cmd, 'X')) gX = parse_param(cmd, 'X');
                if (has_param(cmd, 'Y')) gY = parse_param(cmd, 'Y');
                break;
        }
        send_ok();

    } else if (type == 'M') {
        int code = atoi(cmd + 1);
        switch (code) {
            case 0: {
                lcd_print2("  PAUSA M0      ", "[SI]=Continuar  ");
                bool yes = false;
                wait_for_button(&yes);
                if (yes) lcd_print2("Dibujando...    ", "                ");
                break;
            }
            case 2:
                set_pen(false);
                moveTo(0.0f, 0.0f, SPEED_FAST);
                eeprom_clear();
                gCurrLine = 0; gTotalLines = 0;
                lcd_print2("Dibujo listo!   ", "                ");
                sprintln("ok M2 DONE");
                return;
            case 3: {
                int angle = has_param(cmd, 'S') ? (int)parse_param(cmd, 'S') : PEN_DOWN_DEG;
                if (angle < 0)   angle = 0;
                if (angle > 180) angle = 180;
                g_pen_angle = (uint8_t)angle;
                gPenDown = true;
                servos_refresh(8);
                break;
            }
            case 5:  set_pen(false); break;
            case 100:
                if (has_param(cmd, 'P')) {
                    gTotalLines = (long)parse_param(cmd, 'P');
                    update_lcd_progress();
                }
                break;
            case 101:
                if (has_param(cmd, 'P')) {
                    gCurrLine = (long)parse_param(cmd, 'P');
                    eeprom_save();
                    update_lcd_progress();
                    sprint("progress:"); sprint_l(gCurrLine);
                    usart_putc('/'); sprint_l(gTotalLines); sprintln("");
                }
                break;
        }
        send_ok();

    } else if (type == 'T') {
        uint8_t color = (uint8_t)atoi(cmd + 1);
        if (color < 4) set_color(color);
        send_ok();

    } else if (type == '$') {
        /* --- Comandos extendidos --- */
        if (cmd[1] == '$') {
            sprint("$x="); sprint_f(STEPS_MM_X); sprintln("");
            sprint("$y="); sprint_f(STEPS_MM_Y); sprintln("");
            sprint("$f="); sprint_l(SPEED_DRAW); sprintln("");
            sprint("$r="); sprint_l(SPEED_FAST); sprintln("");
            sprint("$w="); sprint_f(LIMIT_X_MAX); sprintln("");
            sprint("$h="); sprint_f(LIMIT_Y_MAX); sprintln("");
            sprint("$pu="); sprint_l(PEN_UP_DEG); sprintln("");
            sprint("$pd="); sprint_l(PEN_DOWN_DEG); sprintln("");
            for (int i = 0; i < 4; i++) {
                sprint("$c"); usart_putc('0' + i); usart_putc('=');
                sprint_l(COLOR_ANGLES[i][0]); usart_putc(',');
                sprint_l(COLOR_ANGLES[i][1]); sprintln("");
            }
            send_ok();

        } else if (strncmp(cmd, "$CAL", 4) == 0 || strncmp(cmd, "$cal", 4) == 0) {
            calibration_jog_mode();
            send_ok();

        } else if (strncmp(cmd, "$SETZERO", 8) == 0 || strncmp(cmd, "$setzero", 8) == 0) {
            gX = 0.0f; gY = 0.0f;
            eeprom_clear();
            lcd_print2("Cero fijado     ", "(serial)        ");
            sprint("cal_zero:"); sprint_f(gX); usart_putc(','); sprint_f(gY); sprintln("");
            send_ok();

        } else if (cmd[1] == 'I' || cmd[1] == 'i') {
            sprintln("PLOTTER DVD Firmware v1.3 (bare-metal)");
            send_ok();

        /* ---- $ps  — Estado actual de los servos (último ángulo comandado).
           No es lectura real (imposible con SG90), pero indica si el firmware
           cree que los servos están en posiciones distintas. ---- */
        } else if ((cmd[1] == 'P' || cmd[1] == 'p') && (cmd[2] == 'S' || cmd[2] == 's')) {
            sprint("pen_now=");   sprint_l((long)g_pen_angle);  sprintln("");
            sprint("col1_now=");  sprint_l((long)g_col1_angle); sprintln("");
            sprint("col2_now=");  sprint_l((long)g_col2_angle); sprintln("");
            sprint("pen_state="); sprintln(gPenDown ? "DOWN" : "UP");
            sprint("pen_up=");    sprint_l((long)PEN_UP_DEG);   sprintln("");
            sprint("pen_down=");  sprint_l((long)PEN_DOWN_DEG); sprintln("");
            send_ok();

        } else if ((cmd[1] == 'J' || cmd[1] == 'j') &&
                   (cmd[2] == 'X' || cmd[2] == 'x' || cmd[2] == 'Y' || cmd[2] == 'y')) {
            /* $jx<mm>  /  $jy<mm>  (acepta signo) */
            float val = (float)atof(cmd + 3);
            bool prev = gIgnoreLimits;
            gIgnoreLimits = true;
            CLRP(EN_PORT, EN_BIT);
            if (cmd[2] == 'X' || cmd[2] == 'x') moveTo(gX + val, gY, SPEED_HOME);
            else                                 moveTo(gX, gY + val, SPEED_HOME);
            gIgnoreLimits = prev;
            sprint("jog_pos:"); sprint_f(gX); usart_putc(','); sprint_f(gY); sprintln("");
            send_ok();

        } else if (strlen(cmd) > 4 && cmd[3] == '=') {
            /* Comandos de 2 letras: $pu=, $pd=, $c0=..$c3= */
            if ((cmd[1] == 'P' || cmd[1] == 'p') &&
                (cmd[2] == 'U' || cmd[2] == 'u' || cmd[2] == 'D' || cmd[2] == 'd')) {
                int angle = atoi(cmd + 4);
                if (angle < 0 || angle > 180) {
                    sprintln("error angle out of range (0-180)");
                    send_ok();
                    return;
                }
                if (cmd[2] == 'U' || cmd[2] == 'u') {
                    PEN_UP_DEG = angle;
                    if (!gPenDown) g_pen_angle = (uint8_t)angle;
                } else {
                    PEN_DOWN_DEG = angle;
                    if (gPenDown) g_pen_angle = (uint8_t)angle;
                }
                config_save();
                send_ok();
                return;
            }
            /* $sp=, $s1=, $s2=: servo directo (NO persiste, solo mueve en vivo) */
            if ((cmd[1] == 'S' || cmd[1] == 's') &&
                (cmd[2] == 'P' || cmd[2] == 'p' || cmd[2] == '1' || cmd[2] == '2')) {
                int angle = atoi(cmd + 4);
                if (angle < 0 || angle > 180) {
                    sprintln("error angle out of range (0-180)");
                    send_ok();
                    return;
                }
                /* 15 ciclos x 20 ms = ~300 ms, suficiente para que un SG90
                   alcance cualquier ángulo desde cualquier posición previa. */
                if      (cmd[2] == 'P' || cmd[2] == 'p') { g_pen_angle  = (uint8_t)angle; servos_refresh(15); }
                else if (cmd[2] == '1')                  { g_col1_angle = (uint8_t)angle; servos_refresh(15); }
                else                                     { g_col2_angle = (uint8_t)angle; servos_refresh(15); }
                send_ok();
                return;
            }
            if ((cmd[1] == 'C' || cmd[1] == 'c') && cmd[2] >= '0' && cmd[2] <= '3') {
                int idx = cmd[2] - '0';
                char* comma = strchr(cmd + 4, ',');
                if (!comma) {
                    sprintln("error expected $cN=A,B");
                    send_ok();
                    return;
                }
                int a = atoi(cmd + 4);
                int b = atoi(comma + 1);
                if (a < 0 || a > 180 || b < 0 || b > 180) {
                    sprintln("error angle out of range (0-180)");
                    send_ok();
                    return;
                }
                COLOR_ANGLES[idx][0] = a;
                COLOR_ANGLES[idx][1] = b;
                if (idx == gColor) {
                    g_col1_angle = (uint8_t)a;
                    g_col2_angle = (uint8_t)b;
                }
                config_save();
                send_ok();
                return;
            }
            send_ok();

        } else if (strlen(cmd) > 3 && cmd[2] == '=') {
            float val = (float)atof(cmd + 3);
            /* Rechazar valores no físicos (<=0 o NaN): evitan dejar el plotter
               inservible tras una calibración fallida que se persistiría a EEPROM. */
            if (isnan(val) || val <= 0.0f) {
                sprint("error invalid value for $");
                usart_putc(cmd[1]);
                sprintln("");
                send_ok();
                return;
            }
            switch (cmd[1]) {
                case 'x': case 'X': STEPS_MM_X  = val; config_save(); break;
                case 'y': case 'Y': STEPS_MM_Y  = val; config_save(); break;
                case 'f': case 'F': SPEED_DRAW  = (long)val; config_save(); break;
                case 'r': case 'R': SPEED_FAST  = (long)val; config_save(); break;
                case 'w': case 'W': LIMIT_X_MAX = val; config_save(); break;
                case 'h': case 'H': LIMIT_Y_MAX = val; config_save(); break;
            }
            send_ok();
        } else {
            send_ok();
        }
    } else {
        send_ok();
    }
}

/* ====================== Main / setup ====================== */

/**
 * Punto de entrada principal del firmware.
 * Inicializa todos los periféricos, comprueba si hay progreso
 * guardado para reanudar o si el usuario solicita calibración,
 * y entra en el bucle infinito de procesamiento de comandos USART.
 * @return no retorna (bucle infinito)
 */
int main(void) {
    /* Inicialización de periféricos */
    timer1_init();
    usart_init();
    steppers_init();
    buttons_init();
    lcd_init();
    lcd_create_char(LCD_CHAR_FULL,  lcFull);
    lcd_create_char(LCD_CHAR_HALF,  lcHalf);
    lcd_create_char(LCD_CHAR_QRTR,  lcQrtr);
    lcd_create_char(LCD_CHAR_EMPTY, lcEmpty);
    servos_init();
    config_load();
    sei();

    lcd_print2("  PLOTTER DVD   ", "  Iniciando...  ");
    _delay_ms(1200);

    /* Atajo físico: si SI está pulsado al arrancar -> modo calibración */
    if (btn_yes_down()) {
        _delay_ms(200);
        if (btn_yes_down()) {
            lcd_print2(" MODO CAL/JOG   ", "Suelte boton... ");
            while (btn_yes_down());
            _delay_ms(200);
            calibration_jog_mode();
            lcd_print2("Listo. Esperando", "  comandos...   ");
            sprintln("ok PLOTTER READY");
        } else {
            check_and_resume();
        }
    } else {
        check_and_resume();
    }

    /* Loop principal: lee comandos del USART + mantiene servos activos */
    for (;;) {
        while (usart_available()) {
            char c = usart_getc();
            if (c == '\n' || c == '\r') {
                if (cmdLen > 0) {
                    cmdBuf[cmdLen] = '\0';
                    process_command(cmdBuf);
                    cmdLen = 0;
                }
            } else if (c >= 32 && cmdLen < CMD_BUFFER_SIZE - 1) {
                /* Mayúsculas, excepto justo después de '=' (preserva valores) */
                char out;
                if (cmdLen > 0 && cmdBuf[cmdLen - 1] == '=') out = c;
                else                                         out = (char)toupper((unsigned char)c);
                cmdBuf[cmdLen++] = out;
            }
        }
        /* Mantener servo de pluma activo mientras está en reposo */
        servo_pen_keepalive();
    }
}
