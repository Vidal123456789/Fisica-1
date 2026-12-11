# Banco de Pruebas de Física & Kakareta AI — Enterprise Edition (2026)

## Características Principales
- **Backend Multihilo en Python (`app_source/backend/`)**: Servidor HTTP concurrente, gestión de sesiones autenticadas con `PBKDF2-HMAC-SHA256`, SQLite en modo `WAL` con cálculo automático de media, desviación estándar, mínimo y máximo.
- **Telemetría ESP32 & Simulador Físico (`serial_esp32.py`)**: Lectura de puertos serie (`pyserial`), 5 perfiles de simulación (`pendulo`, `caida_libre`, `resorte`, `pulso`, `ondas`), envío de comandos (`PING`, `ZERO`, `STAT`, `WAVEON`, `WAVEOFF`) y decodificación de tramas `ONDA:tipo=...;freq=...;amp=...;val=...`.
- **Interfaz Enterprise (`app_source/frontend/` y `banco_fisica_web/`)**: Osciloscopio digital en tiempo real con rejilla calibrada, exportación CSV, calculadora física integrada y asistente **Kakareta AI**.
- **Firmware ESP32 (`firmware_esp32/esp32_banco_fisica.ino`)**: Código listo para cargar en placas ESP32 con sensor ultrasónico HC-SR04 / entrada analógica.
- **Empaquetado Windows (`windows_installer_package/`)**: Scripts para compilación con PyInstaller e instalador con Inno Setup 6.

## Ejecución Rápida
```bash
python app_source/launcher.py
```

## Ejecutar Pruebas Unitarias
```bash
python -m unittest discover -s tests -v
```
