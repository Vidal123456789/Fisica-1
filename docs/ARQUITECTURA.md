# Arquitectura — Banco de Pruebas de Física Enterprise 2026

1. **Capa de Adquisición (`serial_esp32.py` + `firmware_esp32/`)**: Abstrae hardware físico vía puerto serie y simuladores matemáticos en hilos dedicados (`threading.Thread`) con búfer circular `deque`.
2. **Capa de API y Sesión (`server.py` + `launcher.py`)**: Expone endpoints REST (`/api/health`, `/api/login`, `/api/ports`, `/api/serial/*`, `/api/wave/configure`, `/api/experiments`) y selecciona automáticamente un puerto TCP libre (`8765..8784`).
3. **Capa de Persistencia (`database.py`)**: Almacena usuarios, tokens de sesión y experimentos con estadísticas precalculadas en SQLite (`WAL` mode) dentro de `%LOCALAPPDATA%\BancoPruebasFisica` o `BPF_DATA_DIR`.
4. **Capa de Presentación y Análisis (`frontend/` + `banco_fisica_web/`)**: Interfaz reactiva con osciloscopio Canvas, calculadora rápida y motor de análisis científico Kakareta AI.
