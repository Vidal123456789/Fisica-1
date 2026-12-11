import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.server import run_server

def main() -> None:
    httpd, bound_port = run_server("127.0.0.1", 8765)
    url = f"http://127.0.0.1:{bound_port}/"
    print(f"Banco de Pruebas de Física Enterprise 2026 activo en {url}")
    threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nCerrando servidor...")
    finally:
        httpd.shutdown()
        httpd.server_close()

if __name__ == "__main__":
    main()
