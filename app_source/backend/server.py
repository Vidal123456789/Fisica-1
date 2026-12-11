import json
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Tuple
from urllib.parse import urlparse
from . import database
from .serial_esp32 import Esp32SerialManager

def resolve_frontend_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        candidate = Path(sys._MEIPASS) / "frontend"
        if candidate.exists():
            return candidate
    here = Path(__file__).resolve().parent
    for cand in [here.parent / "frontend", here.parent.parent / "banco_fisica_web"]:
        if cand.exists():
            return cand
    return here.parent / "frontend"

def create_handler(frontend_dir: Path, serial_mgr: Esp32SerialManager):
    class LabRequestHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(frontend_dir), **kwargs)

        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, status_code: int, payload: Dict[str, Any]) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _read_json_body(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length).decode("utf-8", errors="ignore")
            try:
                data = json.loads(raw)
                return data if isinstance(data, dict) else {}
            except Exception:
                return {}

        def _bearer_token(self) -> str:
            auth = self.headers.get("Authorization", "")
            if auth.lower().startswith("bearer "):
                return auth[7:].strip()
            return ""

        def _require_user(self) -> Tuple[Dict[str, Any] | None, str]:
            token = self._bearer_token()
            user = database.get_user_by_token(token)
            if not user:
                return None, token
            return user, token

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/api/health":
                self._send_json(200, {"ok": True, "service": "Banco de Pruebas de Física Enterprise 2026"})
                return

            if path == "/api/me":
                user, _ = self._require_user()
                if not user:
                    self._send_json(401, {"error": "Sesión no válida o expirada"})
                    return
                self._send_json(200, {"user": user})
                return

            if path == "/api/ports":
                self._send_json(200, {"ports": serial_mgr.list_ports()})
                return

            if path == "/api/serial/latest":
                self._send_json(200, {"reading": serial_mgr.get_latest()})
                return

            if path == "/api/experiments":
                user, _ = self._require_user()
                if not user:
                    self._send_json(401, {"error": "No autorizado"})
                    return
                self._send_json(200, {"experiments": database.list_experiments(user["id"])})
                return

            if path == "/":
                self.path = "/index.html"
            return super().do_GET()

        def do_POST(self) -> None:
            path = urlparse(self.path).path
            body = self._read_json_body()

            if path == "/api/login":
                session = database.login_user(body.get("username", ""), body.get("password", ""))
                if not session:
                    self._send_json(401, {"error": "Usuario o contraseña incorrectos"})
                    return
                self._send_json(200, session)
                return

            if path == "/api/logout":
                _, token = self._require_user()
                database.logout_token(token)
                self._send_json(200, {"ok": True})
                return

            if path == "/api/serial/connect":
                res = serial_mgr.connect(
                    port=str(body.get("port", "SIMULACION")),
                    baudrate=int(body.get("baudrate", 115200)),
                    simulate=bool(body.get("simulate", False)),
                    profile=str(body.get("profile", "pendulo")),
                )
                self._send_json(200 if res.get("ok") else 400, res)
                return

            if path == "/api/serial/disconnect":
                serial_mgr.disconnect()
                self._send_json(200, {"ok": True})
                return

            if path == "/api/serial/command":
                res = serial_mgr.send_command(str(body.get("command", "")))
                self._send_json(200 if res.get("ok") else 400, res)
                return

            if path == "/api/wave/configure":
                res = serial_mgr.configure_wave_sensor(
                    enabled=bool(body.get("enabled", False)),
                    wave_type=str(body.get("wave_type", "ultrasonido")),
                    frequency_hz=float(body.get("frequency_hz", 2.0)),
                    amplitude=float(body.get("amplitude", 1.0)),
                    countdown_seconds=int(body.get("countdown_seconds", 20)),
                )
                self._send_json(200, res)
                return

            if path == "/api/experiments":
                user, _ = self._require_user()
                if not user:
                    self._send_json(401, {"error": "No autorizado"})
                    return
                readings = body.get("readings", [])
                saved = database.save_experiment(
                    user_id=user["id"],
                    title=str(body.get("title", "")),
                    category=str(body.get("category", "General")),
                    notes=str(body.get("notes", "")),
                    readings_json=json.dumps(readings),
                )
                self._send_json(201, saved)
                return

            self._send_json(404, {"error": "Endpoint no encontrado"})

        def do_DELETE(self) -> None:
            path = urlparse(self.path).path
            if path.startswith("/api/experiments/"):
                user, _ = self._require_user()
                if not user:
                    self._send_json(401, {"error": "No autorizado"})
                    return
                try:
                    exp_id = int(path.rsplit("/", 1)[-1])
                except ValueError:
                    self._send_json(400, {"error": "ID inválido"})
                    return
                ok = database.delete_experiment(user["id"], exp_id)
                self._send_json(200 if ok else 404, {"ok": ok})
                return
            self._send_json(404, {"error": "Recurso no encontrado"})

    return LabRequestHandler

def run_server(host: str = "127.0.0.1", port: int = 8765) -> Tuple[ThreadingHTTPServer, int]:
    database.init_db()
    frontend_dir = resolve_frontend_dir()
    serial_mgr = Esp32SerialManager()
    handler_cls = create_handler(frontend_dir, serial_mgr)

    last_err = None
    for candidate_port in range(port, port + 20):
        try:
            httpd = ThreadingHTTPServer((host, candidate_port), handler_cls)
            return httpd, candidate_port
        except OSError as exc:
            last_err = exc
            continue
    raise RuntimeError(f"No se pudo enlazar ningún puerto entre {port} y {port + 19}: {last_err}")
