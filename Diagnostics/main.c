/*
 * ================================================================
 *  PLOTTER DVD - Firmware de Diagnóstico v1.1 (Bare-metal AVR-GCC)
 *  Port del .ino original a Microchip Studio.
 *
 *  MCU: ATmega328P @ 16 MHz
 *  Mismo cableado que el firmware principal.
 *
 *  Comandos seriales (115200 8N1):
 *    PING                       -> PONG
 *    LCD texto1|texto2          -> escribe LCD (| separa líneas)
 *    SERVO PEN  <angulo>        -> mueve servo pluma  (0-180)
 *    SERVO COL1 <angulo>        -> mueve servo color1 (0-180)
 *    SERVO COL2 <angulo>        -> mueve servo color2 (0-180)
 *    STEP X <pasos> [dir]       -> mueve motor X (dir +/-1)
 *    STEP Y <pasos> [dir]       -> mueve motor Y
 *    EEPROM                     -> test escritura/lectura EEPROM
 *    BUTTONS                    -> consulta estado actual botones
 *
 *  Adicionalmente, cada 100 ms reporta cambios de estado de los
 *  botones físicos vía "BTN_STATUS YES=PRES NO=LIBR".
 * ================================================================
 */

/** Frecuencia del microcontrolador en Hz (16 MHz). */
#define F_CPU 16000000UL
/** Baudrate de la comunicación serial. */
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

/* ====================== Mapeo de pines (Arduino -> AVR) ====================== */
/**
 * Stepper motor X — pin STEP.
 * Puerto y bit: PORTD, PD2 — Arduino D2 (pin físico 4 del ATmega328P).
 */
#define X_STEP_DDR    DDRD
#define X_STEP_PORT   PORTD
#define X_STEP_BIT    PD2

/**
 * Stepper motor Y — pin STEP.
 * Puerto y bit: PORTD, PD3 — Arduino D3 (pin físico 5).
 */
#define Y_STEP_DDR    DDRD
#define Y_STEP_PORT   PORTD
#define Y_STEP_BIT    PD3

/**
 * Stepper motor X — pin DIR.
 * Puerto y bit: PORTD, PD5 — Arduino D5 (pin físico 11).
 */
#define X_DIR_DDR     DDRD
#define X_DIR_PORT    PORTD
#define X_DIR_BIT     PD5

/**
 * Stepper motor Y — pin DIR.
 * Puerto y bit: PORTD, PD6 — Arduino D6 (pin físico 12).
 */
#define Y_DIR_DDR     DDRD
#define Y_DIR_PORT    PORTD
#define Y_DIR_BIT     PD6

/**
 * Stepper motors — pin ENABLE.
 * Puerto y bit: PORTB, PB0 — Arduino D8 (pin físico 14).
 * Nivel HIGH desactiva ambos motores; LOW los habilita.
 */
#define EN_DDR        DDRB
#define EN_PORT       PORTB
#define EN_BIT        PB0

/**
 * Servo de la pluma (PEN).
 * Puerto y bit: PORTB, PB3 — Arduino D11 (pin físico 17).
 */
#define SV_PEN_DDR    DDRB
#define SV_PEN_PORT   PORTB
#define SV_PEN_BIT    PB3

/**
 * Servo de color 1 (COL1).
 * Puerto y bit: PORTB, PB4 — Arduino D12 (pin físico 18).
 */
#define SV_C1_DDR     DDRB
#define SV_C1_PORT    PORTB
#define SV_C1_BIT     PB4

/**
 * Servo de color 2 (COL2).
 * Puerto y bit: PORTB, PB5 — Arduino D13 (pin físico 19).
 */
#define SV_C2_DDR     DDRB
#define SV_C2_PORT    PORTB
#define SV_C2_BIT     PB5

/**
 * Botones físicos YES y NO.
 * Puerto y bit: PORTC, PC0 (YES) y PC1 (NO) — Arduino A0 y A1
 * (pines físicos 23 y 24).
 */
#define BTN_DDR       DDRC
#define BTN_PORT      PORTC
#define BTN_PIN       PINC
#define BTN_YES_BIT   PC0
#define BTN_NO_BIT    PC1

/**
 * LCD — pines RS, E y datos D4-D7.
 * RS en PORTC5 (Arduino A5, pin físico 28).
 * E  en PORTC4 (Arduino A4, pin físico 27).
 * D4 en PORTB1 (Arduino D9,  pin físico 15).
 * D5 en PORTB2 (Arduino D10, pin físico 16).
 * D6 en PORTC3 (Arduino A3,  pin físico 26).
 * D7 en PORTC2 (Arduino A2,  pin físico 25).
 */
#define LCD_RS_DDR    DDRC
#define LCD_RS_PORT   PORTC
#define LCD_RS_BIT    PC5
#define LCD_E_DDR     DDRC
#define LCD_E_PORT    PORTC
#define LCD_E_BIT     PC4
#define LCD_D4_DDR    DDRB
#define LCD_D4_PORT   PORTB
#define LCD_D4_BIT    PB1
#define LCD_D5_DDR    DDRB
#define LCD_D5_PORT   PORTB
#define LCD_D5_BIT    PB2
#define LCD_D6_DDR    DDRC
#define LCD_D6_PORT   PORTC
#define LCD_D6_BIT    PC3
#define LCD_D7_DDR    DDRC
#define LCD_D7_PORT   PORTC
#define LCD_D7_BIT    PC2

/**
 * Macro: pone en 1 un bit específico de un puerto.
 * @param p puerto (ej. PORTB)
 * @param b número del bit
 */
#define SETP(p, b) ((p) |=  (1 << (b)))

/**
 * Macro: pone en 0 un bit específico de un puerto.
 * @param p puerto (ej. PORTB)
 * @param b número del bit
 */
#define CLRP(p, b) ((p) &= ~(1 << (b)))

/**
 * Macro: lee el valor de un bit de un puerto de entrada.
 * @param p puerto de entrada (ej. PINC)
 * @param b número del bit
 * @return 0 o 1
 */
#define RDIN(p, b) (((p) >> (b)) & 1)

/**
 * Tamaño del buffer circular para recepción serial.
 * Se reserva 1 byte extra para el terminador nulo (\0).
 */
#define RX_BUF_SIZE  64

/* ====================== Timer1 (µs/ms libres) ====================== */

/**
 * Contador de desbordamientos del Timer1.
 * Se incrementa en 32768 cada vez que TCNT1 pasa de 0xFFFF a 0,
 * lo que permite extender la cuenta de microsegundos más allá de
 * los 32 ms que cubre un solo ciclo del timer.
 */
static volatile uint32_t g_micros_high = 0;

/**
 * ISR: desbordamiento del Timer1.
 * Cada 65536 ticks (~32.768 ms con prescaler /8) suma 32768
 * al acumulador g_micros_high para llevar la cuenta de tiempo
 * sin interrupción del desbordamiento.
 */
ISR(TIMER1_OVF_vect) { g_micros_high += 32768UL; }

/**
 * Inicializa el Timer1 en modo normal con prescaler de /8.
 * Con F_CPU = 16 MHz, cada tick equivale a 0.5 µs.
 * Habilita la interrupción por desbordamiento (TOIE1).
 */
static void timer1_init(void) {
    TCCR1A = 0;
    TCCR1B = (1 << CS11);  /* /8 -> 0.5 µs/tick */
    TCNT1  = 0;
    TIMSK1 = (1 << TOIE1);
}

/**
 * Obtiene el timestamp actual en microsegundos.
 * Combina el valor actual del timer (TCNT1) con el contador
 * de desbordamientos (g_micros_high). Corrige si hay un
 * desbordamiento pendiente que aún no disparó la ISR.
 * @return número de microsegundos desde el inicio del sistema
 */
static uint32_t micros_now(void) {
    uint8_t sreg = SREG;
    cli();
    uint16_t t = TCNT1;
    uint32_t h = g_micros_high;
    if ((TIFR1 & (1 << TOV1)) && t < 1000) h += 32768UL;
    SREG = sreg;
    return h + (uint32_t)(t >> 1);
}

/**
 * Obtiene el timestamp actual en milisegundos.
 * @return número de milisegundos desde el inicio del sistema
 */
static uint32_t millis_now(void) { return micros_now() / 1000UL; }

/**
 * Retardo por espera activa (busy-wait) en microsegundos.
 * Utiliza micros_now() para mayor precisión que _delay_us
 * cuando la demora es larga o variable.
 * @param us microsegundos a esperar
 */
static void delay_us_v(uint32_t us) {
    uint32_t s = micros_now();
    while ((micros_now() - s) < us) {}
}

/* ====================== USART ====================== */

/**
 * Inicializa la USART0 en modo asíncrono 8N1 a 115200 baud.
 * Activa el modo de doble velocidad (U2X) para reducir el error
 * de baudrate.
 */
static void usart_init(void) {
    UCSR0A = (1 << U2X0);
    UBRR0H = 0;
    UBRR0L = 16;                 /* 115200 (≈117647) @16MHz */
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}

/**
 * Transmite un carácter por el puerto serial.
 * Espera en bucle hasta que el buffer de transmisión esté libre.
 * @param c carácter a transmitir
 */
static void usart_putc(char c) {
    while (!(UCSR0A & (1 << UDRE0)));
    UDR0 = (uint8_t)c;
}

/**
 * Verifica si hay datos disponibles en el buffer de recepción.
 * @return true si hay al menos un byte recibido, false en caso contrario
 */
static bool usart_available(void) { return (UCSR0A & (1 << RXC0)) != 0; }

/**
 * Lee un carácter del puerto serial (bloqueante).
 * Espera hasta que haya un dato disponible.
 * @return carácter recibido
 */
static char usart_getc(void)      { while (!usart_available()); return (char)UDR0; }

/**
 * Envía una cadena ASCII terminada en nulo por el puerto serial.
 * @param s puntero a la cadena a transmitir
 */
static void sprint(const char* s)   { while (*s) usart_putc(*s++); }

/**
 * Envía una cadena seguida de retorno de carro y salto de línea.
 * @param s puntero a la cadena a transmitir
 */
static void sprintln(const char* s) { sprint(s); usart_putc('\r'); usart_putc('\n'); }

/**
 * Envía un entero con signo en representación decimal.
 * Convierte el entero a cadena con itoa() y lo transmite.
 * @param v valor entero a transmitir
 */
static void sprint_i(int v) {
    char buf[16];
    itoa(v, buf, 10);
    sprint(buf);
}

/* ====================== LCD 16x2 (4 bits) ====================== */

/**
 * Genera el pulso de habilitación (E) del LCD.
 * Pone E en HIGH, espera 2 µs, lo vuelve a LOW, y espera 50 µs
 * para cumplir con los tiempos de setup/hold del HD44780.
 */
static void lcd_pulse_e(void) {
    SETP(LCD_E_PORT, LCD_E_BIT);
    _delay_us(2);
    CLRP(LCD_E_PORT, LCD_E_BIT);
    _delay_us(50);
}

/**
 * Escribe un nibble (4 bits) en el bus de datos del LCD.
 * Coloca cada bit en la línea correspondiente (D4-D7) y genera
 * el pulso de enable.
 * @param nib nibble (4 bits menos significativos) a escribir
 */
static void lcd_write_nibble(uint8_t nib) {
    if (nib & 0x01) SETP(LCD_D4_PORT, LCD_D4_BIT); else CLRP(LCD_D4_PORT, LCD_D4_BIT);
    if (nib & 0x02) SETP(LCD_D5_PORT, LCD_D5_BIT); else CLRP(LCD_D5_PORT, LCD_D5_BIT);
    if (nib & 0x04) SETP(LCD_D6_PORT, LCD_D6_BIT); else CLRP(LCD_D6_PORT, LCD_D6_BIT);
    if (nib & 0x08) SETP(LCD_D7_PORT, LCD_D7_BIT); else CLRP(LCD_D7_PORT, LCD_D7_BIT);
    lcd_pulse_e();
}

/**
 * Escribe un byte completo en el LCD, ya sea comando o dato.
 * Envía primero el nibble alto y luego el nibble bajo.
 * @param byte byte a escribir
 * @param isData true para escribir dato (RS=1), false para comando (RS=0)
 */
static void lcd_write(uint8_t byte, bool isData) {
    if (isData) SETP(LCD_RS_PORT, LCD_RS_BIT); else CLRP(LCD_RS_PORT, LCD_RS_BIT);
    lcd_write_nibble(byte >> 4);
    lcd_write_nibble(byte & 0x0F);
    _delay_us(50);
}

/**
 * Envía un comando al LCD.
 * @param c código del comando
 */
static void lcd_cmd (uint8_t c) { lcd_write(c, false); }

/**
 * Envía un dato (carácter) al LCD.
 * @param c código ASCII del carácter
 */
static void lcd_data(uint8_t c) { lcd_write(c, true);  }

/**
 * Limpia la pantalla del LCD y coloca el cursor en la posición (0,0).
 */
static void lcd_clear(void) { lcd_cmd(0x01); _delay_ms(2); }

/**
 * Posiciona el cursor del LCD en una columna y fila determinadas.
 * @param col columna (0-15)
 * @param row fila (0-1)
 */
static void lcd_set_cursor(uint8_t col, uint8_t row) {
    lcd_cmd(0x80 | (col + (row ? 0x40 : 0)));
}

/**
 * Imprime una cadena en la posición actual del cursor del LCD.
 * @param s puntero a la cadena terminada en nulo
 */
static void lcd_print(const char* s) { while (*s) lcd_data((uint8_t)*s++); }

/**
 * Inicializa el LCD en modo 4 bits, 2 líneas, display encendido,
 * cursor apagado, auto-incremento a la derecha.
 * Sigue la secuencia de inicialización recomendada por el
 * fabricante del HD44780.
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
    lcd_write_nibble(0x02); _delay_us(150);
    lcd_cmd(0x28);   /* 4-bit, 2 líneas */
    lcd_cmd(0x0C);   /* display on, cursor off */
    lcd_cmd(0x06);   /* avance derecha */
    lcd_clear();
}

/* ====================== Servos (bit-bang) ====================== */

/** Ángulo actual del servo de la pluma (0-180). Inicia en 90° (centro). */
static uint8_t g_pen_angle  = 90;

/** Ángulo actual del servo de color 1 (0-180). */
static uint8_t g_col1_angle = 0;

/** Ángulo actual del servo de color 2 (0-180). */
static uint8_t g_col2_angle = 0;

/**
 * Refresca los servos generando pulsos PWM por software (bit-bang).
 * Cada ciclo de 20 ms envía los pulsos correspondientes a los tres
 * servos simultáneamente. Se repite el número de veces indicado.
 * @param cycles cantidad de ciclos de 20 ms a generar
 */
static void servos_refresh(uint16_t cycles) {
    for (uint16_t i = 0; i < cycles; i++) {
        uint16_t pen_us = 500 + (uint16_t)((uint32_t)g_pen_angle  * 2000UL / 180UL);
        uint16_t c1_us  = 500 + (uint16_t)((uint32_t)g_col1_angle * 2000UL / 180UL);
        uint16_t c2_us  = 500 + (uint16_t)((uint32_t)g_col2_angle * 2000UL / 180UL);

        SETP(SV_PEN_PORT, SV_PEN_BIT); delay_us_v(pen_us); CLRP(SV_PEN_PORT, SV_PEN_BIT);
        SETP(SV_C1_PORT,  SV_C1_BIT);  delay_us_v(c1_us);  CLRP(SV_C1_PORT,  SV_C1_BIT);
        SETP(SV_C2_PORT,  SV_C2_BIT);  delay_us_v(c2_us);  CLRP(SV_C2_PORT,  SV_C2_BIT);

        uint32_t used = (uint32_t)pen_us + c1_us + c2_us;
        if (used < 20000UL) delay_us_v(20000UL - used);
    }
}

/**
 * Inicializa los pines de los servos como salidas y los pone en LOW.
 * Luego genera 25 ciclos de PWM para posicionar los servos en
 * sus ángulos iniciales.
 */
static void servos_init(void) {
    SETP(SV_PEN_DDR, SV_PEN_BIT);
    SETP(SV_C1_DDR,  SV_C1_BIT);
    SETP(SV_C2_DDR,  SV_C2_BIT);
    CLRP(SV_PEN_PORT, SV_PEN_BIT);
    CLRP(SV_C1_PORT,  SV_C1_BIT);
    CLRP(SV_C2_PORT,  SV_C2_BIT);
    servos_refresh(25);
}

/* ====================== Steppers ====================== */

/**
 * Inicializa los pines de los motores paso a paso como salidas.
 * STEP, DIR para X e Y, y ENABLE. El pin ENABLE se pone en HIGH
 * para mantener los motores desactivados inicialmente.
 */
static void steppers_init(void) {
    SETP(X_STEP_DDR, X_STEP_BIT);
    SETP(Y_STEP_DDR, Y_STEP_BIT);
    SETP(X_DIR_DDR,  X_DIR_BIT);
    SETP(Y_DIR_DDR,  Y_DIR_BIT);
    SETP(EN_DDR,     EN_BIT);
    SETP(EN_PORT,    EN_BIT);   /* HIGH = motores apagados */
}

/**
 * Ejecuta un movimiento en un eje con la cantidad de pasos y
 * dirección especificados. Habilita los motores, genera los
 * pulsos STEP con un retardo de 1500 µs entre flancos, y
 * finalmente los deshabilita.
 * @param axis 'X' para motor X, 'Y' para motor Y
 * @param steps cantidad de pasos (se toma el valor absoluto)
 * @param dir dirección: >= 0 para sentido positivo, < 0 para negativo
 */
static void step_axis(char axis, int steps, int dir) {
    int n = (steps < 0) ? -steps : steps;

    CLRP(EN_PORT, EN_BIT);   /* enable */

    if (axis == 'X') {
        if (dir >= 0) SETP(X_DIR_PORT, X_DIR_BIT); else CLRP(X_DIR_PORT, X_DIR_BIT);
        for (int i = 0; i < n; i++) {
            SETP(X_STEP_PORT, X_STEP_BIT);
            _delay_us(1500);
            CLRP(X_STEP_PORT, X_STEP_BIT);
            _delay_us(1500);
        }
    } else if (axis == 'Y') {
        if (dir >= 0) SETP(Y_DIR_PORT, Y_DIR_BIT); else CLRP(Y_DIR_PORT, Y_DIR_BIT);
        for (int i = 0; i < n; i++) {
            SETP(Y_STEP_PORT, Y_STEP_BIT);
            _delay_us(1500);
            CLRP(Y_STEP_PORT, Y_STEP_BIT);
            _delay_us(1500);
        }
    }

    SETP(EN_PORT, EN_BIT);   /* disable */
}

/* ====================== Botones ====================== */

/**
 * Inicializa los pines de los botones como entradas con pull-up
 * interno activado. Los botones conectan el pin a GND cuando se
 * presionan (lógica invertida: LOW = presionado).
 */
static void buttons_init(void) {
    CLRP(BTN_DDR, BTN_YES_BIT);
    CLRP(BTN_DDR, BTN_NO_BIT);
    SETP(BTN_PORT, BTN_YES_BIT);   /* pull-up */
    SETP(BTN_PORT, BTN_NO_BIT);
}

/**
 * Lee el estado del botón YES.
 * @return true si está presionado (nivel LOW en el pin), false si está libre
 */
static inline bool btn_yes_down(void) { return RDIN(BTN_PIN, BTN_YES_BIT) == 0; }

/**
 * Lee el estado del botón NO.
 * @return true si está presionado (nivel LOW en el pin), false si está libre
 */
static inline bool btn_no_down(void)  { return RDIN(BTN_PIN, BTN_NO_BIT)  == 0; }

/**
 * Envía por serial el estado actual de ambos botones en el formato:
 *   "OK BUTTONS YES=PRES NO=LIBR"
 * o "... YES=LIBR NO=PRES" según corresponda.
 */
static void report_buttons(void) {
    sprint("OK BUTTONS YES=");
    sprint(btn_yes_down() ? "PRES" : "LIBR");
    sprint(" NO=");
    sprintln(btn_no_down() ? "PRES" : "LIBR");
}

/* ====================== Parser de comandos ====================== */

/**
 * Buffer circular para la recepción de comandos seriales.
 * Almacena caracteres hasta encontrar un terminador de línea
 * (\n o \r), momento en que se procesa como comando completo.
 */
static char rxBuf[RX_BUF_SIZE];

/**
 * Cantidad de caracteres almacenados actualmente en rxBuf.
 * Se resetea a 0 después de procesar cada comando.
 */
static uint8_t rxLen = 0;

/**
 * Elimina espacios en blanco, retornos de carro y saltos de línea
 * al final de una cadena, troncándola con el carácter nulo.
 * @param s puntero a la cadena a procesar
 */
static void strip_trailing(char* s) {
    int len = (int)strlen(s);
    while (len > 0 && (s[len-1] == ' ' || s[len-1] == '\r' || s[len-1] == '\n')) {
        s[--len] = '\0';
    }
}

/**
 * Procesa un comando de diagnóstico recibido por serial.
 * Primero limpia la cadena de caracteres finales, luego
 * identifica el comando y ejecuta la acción correspondiente.
 *
 * Comandos soportados:
 *   - PING: responde con "PONG".
 *   - LCD <texto1[|texto2]>: escribe en el LCD; el carácter '|'
 *     separa la línea superior de la inferior.
 *   - SERVO PEN|COL1|COL2 <angulo>: cambia el ángulo del servo
 *     indicado (0-180) y refresca los pulsos PWM.
 *   - STEP X|Y <pasos> [dir]: mueve el motor paso a paso del eje
 *     indicado. `dir` puede ser 1 (adelante) o -1 (atrás); por
 *     defecto es 1.
 *   - EEPROM: escribe un byte pseudoaleatorio en la dirección 100
 *     de la EEPROM y lo lee de vuelta para verificar la operación.
 *   - BUTTONS: consulta inmediata del estado de los botones YES/NO.
 *
 * Si el comando no coincide con ninguno, responde
 * "ERROR UNKNOWN_COMMAND: <comando>".
 *
 * @param cmd puntero a la cadena del comando (se modifica in situ)
 */
static void process_diag_cmd(char* cmd) {
    strip_trailing(cmd);
    if (*cmd == '\0') return;

    /* --- PING: comando de verificación de conectividad --- */
    if (strcmp(cmd, "PING") == 0) {
        sprintln("PONG");
        return;
    }

    /* --- LCD <texto1[|texto2]>: escribe en display LCD --- */
    if (strncmp(cmd, "LCD ", 4) == 0) {
        char* text  = cmd + 4;
        char* split = strchr(text, '|');
        lcd_clear();
        if (split) {
            *split = '\0';
            lcd_set_cursor(0, 0); lcd_print(text);
            lcd_set_cursor(0, 1); lcd_print(split + 1);
        } else {
            lcd_set_cursor(0, 0); lcd_print(text);
        }
        sprintln("OK LCD_UPDATED");
        return;
    }

    /* --- SERVO PEN|COL1|COL2 <angulo>: control de servos --- */
    if (strncmp(cmd, "SERVO ", 6) == 0) {
        char* p = cmd + 6;
        if (strncmp(p, "PEN ",  4) == 0) {
            int ang = atoi(p + 4);
            if (ang < 0) ang = 0; if (ang > 180) ang = 180;
            g_pen_angle = (uint8_t)ang;
            servos_refresh(8);
            sprint("OK SERVO_PEN_ANGLE=");  sprint_i(ang); sprintln("");
        } else if (strncmp(p, "COL1 ", 5) == 0) {
            int ang = atoi(p + 5);
            if (ang < 0) ang = 0; if (ang > 180) ang = 180;
            g_col1_angle = (uint8_t)ang;
            servos_refresh(8);
            sprint("OK SERVO_COL1_ANGLE="); sprint_i(ang); sprintln("");
        } else if (strncmp(p, "COL2 ", 5) == 0) {
            int ang = atoi(p + 5);
            if (ang < 0) ang = 0; if (ang > 180) ang = 180;
            g_col2_angle = (uint8_t)ang;
            servos_refresh(8);
            sprint("OK SERVO_COL2_ANGLE="); sprint_i(ang); sprintln("");
        }
        return;
    }

    /* --- STEP X|Y <pasos> [dir]: movimiento de motores paso a paso --- */
    if (strncmp(cmd, "STEP ", 5) == 0) {
        char* p = cmd + 5;
        char axis = p[0];
        int  steps = atoi(p + 2);
        int  dir = 1;
        char* dirPtr = strchr(p + 2, ' ');
        if (dirPtr) dir = atoi(dirPtr + 1);
        step_axis(axis, steps, dir);

        if (axis == 'X')      { sprint("OK STEPPER_X_DONE steps="); sprint_i(steps); sprintln(""); }
        else if (axis == 'Y') { sprint("OK STEPPER_Y_DONE steps="); sprint_i(steps); sprintln(""); }
        return;
    }

    /* --- EEPROM: test de escritura/lectura en EEPROM --- */
    if (strcmp(cmd, "EEPROM") == 0) {
        static uint8_t seed = 37;
        seed = (uint8_t)(seed * 1103515245u + 12345u);
        uint8_t writeVal = (uint8_t)((seed % 253) + 1);
        eeprom_update_byte((uint8_t*)100, writeVal);
        _delay_ms(10);
        uint8_t readVal = eeprom_read_byte((uint8_t*)100);
        if (writeVal == readVal) {
            sprint("OK EEPROM_SUCCESS val="); sprint_i(readVal); sprintln("");
        } else {
            sprint("FAIL EEPROM_ERROR write="); sprint_i(writeVal);
            sprint(" read="); sprint_i(readVal); sprintln("");
        }
        return;
    }

    /* --- BUTTONS: consulta inmediata del estado de botones --- */
    if (strcmp(cmd, "BUTTONS") == 0) {
        report_buttons();
        return;
    }

    /* Comando no reconocido */
    sprint("ERROR UNKNOWN_COMMAND: ");
    sprintln(cmd);
}

/* ====================== Main ====================== */

/**
 * Punto de entrada del firmware de diagnóstico.
 *
 * Secuencia de inicialización:
 *   1. Timer1 para medición de tiempo (micros/millis).
 *   2. USART0 a 115200 baud para comunicación serial.
 *   3. Pines de motores paso a paso como salidas.
 *   4. Botones como entradas con pull-up.
 *   5. LCD en modo 4 bits.
 *   6. Servos con PWM bit-bang.
 *   7. Habilita interrupciones globales (sei).
 *
 * Luego muestra la pantalla de bienvenida en el LCD y envía
 * el mensaje "OK DIAGNOSTICS READY" por serial.
 *
 * Bucle principal:
 *   - Lee caracteres del puerto serial de forma no bloqueante.
 *     Cuando recibe un salto de línea (\n o \r), procesa el
 *     comando almacenado en rxBuf y resetea el buffer.
 *   - Cada ~100 ms verifica el estado de los botones YES y NO.
 *     Si detecta un cambio respecto al estado anterior, envía
 *     un reporte automático "BTN_STATUS YES=... NO=..." por serial.
 *
 * @return no retorna (bucle infinito)
 */
int main(void) {
    timer1_init();
    usart_init();
    steppers_init();
    buttons_init();
    lcd_init();
    servos_init();
    sei();

    /* Pantalla inicial */
    lcd_set_cursor(0, 0); lcd_print("PLOTTER DIAGS   ");
    lcd_set_cursor(0, 1); lcd_print("Listo (115200)  ");

    sprintln("OK DIAGNOSTICS READY");

    /**
     * Almacena el timestamp (en ms) de la última verificación
     * de botones para el reporte automático periódico.
     */
    uint32_t lastBtnCheck = 0;

    /**
     * Almacena el último estado conocido de los botones YES y NO.
     * Se utiliza para detectar cambios y enviar reportes solo
     * cuando hay una transición.
     */
    bool lastYes = false, lastNo = false;

    for (;;) {
        /* 1) RX serial no bloqueante:
         *    Acumula caracteres en rxBuf hasta recibir \n o \r,
         *    luego procesa el comando completo. */
        while (usart_available()) {
            char c = usart_getc();
            if (c == '\n' || c == '\r') {
                if (rxLen > 0) {
                    rxBuf[rxLen] = '\0';
                    process_diag_cmd(rxBuf);
                    rxLen = 0;
                }
            } else if (rxLen < RX_BUF_SIZE - 1) {
                rxBuf[rxLen++] = c;
            }
        }

        /* 2) Reporte automático de cambios de botones cada ~100 ms:
         *    Compara el estado actual con lastYes/lastNo; si hubo
         *    cambio, envía "BTN_STATUS YES=PRES|LIBR NO=PRES|LIBR". */
        uint32_t now = millis_now();
        if (now - lastBtnCheck > 100) {
            lastBtnCheck = now;
            bool yes = btn_yes_down();
            bool no  = btn_no_down();
            if (yes != lastYes || no != lastNo) {
                lastYes = yes; lastNo = no;
                sprint("BTN_STATUS YES=");
                sprint(yes ? "PRES" : "LIBR");
                sprint(" NO=");
                sprintln(no ? "PRES" : "LIBR");
            }
        }
    }
}
