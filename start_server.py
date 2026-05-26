#!/usr/bin/env python3
"""
start_server.py
Servidor HTTP local para PlotterDVD Controller.

La Web Serial API de Chrome/Edge REQUIERE un contexto seguro
(HTTPS o localhost). Este servidor sirve la carpeta web_interface/
en http://localhost:8085 para que funcione correctamente.

USO:
  python start_server.py
  (El navegador se abre automáticamente)
"""

import http.server
import socketserver
import webbrowser
import os
import sys
import threading

# Puerto en el que se servirá la interfaz web (localhost)
PORT = 8085
# Directorio raíz que se servirá: carpeta web_interface/ junto al script
SERVE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web_interface")


class ReusableTCPServer(socketserver.TCPServer):
    """
    TCPServer con SO_REUSEADDR habilitado ANTES del bind().
    Evita el WinError 10048 cuando el puerto queda en TIME_WAIT
    tras un cierre previo del servidor.
    """
    allow_reuse_address = True


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    """
    Handler personalizado que sirve archivos sin caché y con las
    cabeceras Cross-Origin necesarias para la Web Serial API.

    Atributo de clase:
        directory (str): Ruta absoluta a la carpeta web_interface.
    """

    def __init__(self, *args, **kwargs):
        """Inicializa el handler apuntando al directorio SERVE_DIR."""
        super().__init__(*args, directory=SERVE_DIR, **kwargs)

    def end_headers(self):
        """
        Añade cabeceras HTTP antes de finalizar la respuesta:
          - Cache-Control: deshabilita la caché del navegador.
          - Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy:
            necesarias para que Web Serial API funcione correctamente.
        """
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        super().end_headers()

    def log_message(self, format, *args):
        """Registra cada petición en consola con formato simplificado."""
        print(f"  [{self.log_date_time_string()}] {args[0]} {args[1]}")


def open_browser():
    """
    Abre el navegador web predeterminado apuntando a la URL
    del servidor local, después de una pausa de 1 segundo para
    asegurar que el servidor ya está escuchando.
    """
    import time
    time.sleep(1.0)
    url = f"http://localhost:{PORT}"
    print(f"\n  [WEB] Abriendo {url} en el navegador...")
    webbrowser.open(url)


# ────────────────────────────────────────────────────────────────
# Punto de entrada principal:
#   1. Verifica que la carpeta web_interface/ existe.
#   2. Muestra información del servidor en consola.
#   3. Abre el navegador en un hilo separado.
#   4. Inicia el servidor HTTP hasta que el usuario pulse Ctrl+C.
# ────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    if not os.path.isdir(SERVE_DIR):
        print(f"ERROR: No se encontro la carpeta web_interface/ en:\n  {SERVE_DIR}")
        sys.exit(1)

    print("=" * 54)
    print("      PlotterDVD Controller - Servidor Local")
    print("=" * 54)
    print(f"\n  Sirviendo:  {SERVE_DIR}")
    print(f"  URL:        http://localhost:{PORT}")
    print(f"\n  [INFO] Usa Google Chrome o Microsoft Edge")
    print(f"         (requieren Web Serial API)\n")
    print("  Presiona Ctrl+C para detener el servidor.")
    print("-" * 54)

    # Abrir navegador en segundo plano
    threading.Thread(target=open_browser, daemon=True).start()

    try:
        with ReusableTCPServer(("", PORT), NoCacheHandler) as httpd:
            try:
                httpd.serve_forever()
            except KeyboardInterrupt:
                print("\n\n  Servidor detenido. Hasta luego!")
    except OSError as e:
        if getattr(e, "winerror", None) == 10048 or "Address already in use" in str(e):
            print(f"\n  [ERROR] El puerto {PORT} ya esta en uso.")
            print( "         Cierra la instancia anterior del servidor o libera el puerto:")
            print(f"           netstat -ano | findstr :{PORT}")
            print( "           taskkill /F /PID <PID>")
            sys.exit(1)
        raise
