@echo off
title PlotterDVD Controller - Servidor Local
echo ========================================================
echo       PlotterDVD Controller - Servidor de Desarrollo
echo ========================================================
echo.
echo Buscando Python en el sistema...
where python >nul 2>&1
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Python no esta instalado o no se encuentra en el PATH.
    echo Por favor, instala Python 3 desde www.python.org y marca la
    echo casilla "Add Python to PATH" durante la instalacion.
    echo.
    pause
    exit /b 1
)

echo Iniciando servidor en http://localhost:8085...
echo (Se abrira automaticamente Google Chrome o Microsoft Edge)
echo.
python "%~dp0start_server.py"
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Hubo un problema al iniciar el servidor.
    pause
)
