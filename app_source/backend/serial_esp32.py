import math
import random
import threading
import time
from collections import deque
from typing import Any, Dict, List

try:
    import serial
    from serial.tools import list_ports
except ImportError:
    serial = None
    list_ports = None

class Esp32SerialManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._serial_conn = None

        self._connected = False
        self._mode = "desconectado"
        self._port = ""
        self._baudrate = 115200
        self._sim_profile = "pendulo"
        self._start_time = time.time()
        self._packets_received = 0
        self._last_value = 0.0
        self._last_raw = "Sin datos"
        self._last_ts = time.time()

        self._wave_active = False
        self._wave_type = "ultrasonido"
        self._wave_freq_hz = 2.0
        self._wave_amp = 1.0
        self._wave_end_ts = 0.0

        self._history: deque[Dict[str, Any]] = deque(maxlen=300)

    def list_ports(self) -> List[Dict[str, str]]:
        if list_ports is None:
            return []
        result = []
        for p in list_ports.comports():
            result.append({
                "device": p.device,
                "description": p.description or "Dispositivo Serial",
            })
        return result

    def connect(self, port: str, baudrate: int = 115200, simulate: bool = False, profile: str = "pendulo") -> Dict[str, Any]:
        self.disconnect()
        with self._lock:
            self._stop_event.clear()
            self._port = port
            self._baudrate = int(baudrate or 115200)
            self._sim_profile = profile or "pendulo"
            self._start_time = time.time()
            self._packets_received = 0

            if simulate or port == "SIMULACION":
                self._connected = True
                self._mode = f"simulador:{self._sim_profile}"
                self._thread = threading.Thread(target=self._sim_loop, daemon=True)
                self._thread.start()
                return {"ok": True, "mode": self._mode}

            if serial is None:
                return {"ok": False, "error": "pyserial no está instalado en el entorno Python."}

            try:
                self._serial_conn = serial.Serial(port=self._port, baudrate=self._baudrate, timeout=0.5)
                self._connected = True
                self._mode = f"serial:{self._port}@{self._baudrate}"
                self._thread = threading.Thread(target=self._serial_loop, daemon=True)
                self._thread.start()
                return {"ok": True, "mode": self._mode}
            except Exception as exc:
                self._connected = False
                self._mode = "desconectado"
                return {"ok": False, "error": str(exc)}

    def disconnect(self) -> None:
        self._stop_event.set()
        t = None
        conn = None
        with self._lock:
            t = self._thread
            self._thread = None
            conn = self._serial_conn
            self._serial_conn = None
            self._connected = False
            self._mode = "desconectado"
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
        if t is not None and t.is_alive():
            t.join(timeout=1.0)

    def send_command(self, command: str) -> Dict[str, Any]:
        cmd = (command or "").strip()
        if not cmd:
            return {"ok": False, "error": "Comando vacío"}
        with self._lock:
            if not self._connected:
                return {"ok": False, "error": "No hay conexión activa con ESP32 ni simulador"}
            if self._serial_conn is not None:
                try:
                    self._serial_conn.write((cmd + "\n").encode("utf-8"))
                except Exception as exc:
                    return {"ok": False, "error": str(exc)}
            self._last_raw = f"CMD_TX:{cmd}"
            return {"ok": True, "sent": cmd}

    def configure_wave_sensor(
        self,
        enabled: bool,
        wave_type: str = "ultrasonido",
        frequency_hz: float = 2.0,
        amplitude: float = 1.0,
        countdown_seconds: int = 20,
    ) -> Dict[str, Any]:
        with self._lock:
            self._wave_active = bool(enabled)
            self._wave_type = wave_type or "ultrasonido"
            self._wave_freq_hz = max(0.05, float(frequency_hz or 2.0))
            self._wave_amp = float(amplitude or 1.0)
            self._wave_end_ts = time.time() + max(1, int(countdown_seconds or 20)) if enabled else 0.0
            if self._serial_conn is not None:
                try:
                    if enabled:
                        msg = f"WAVEON:{self._wave_type}:{self._wave_freq_hz}:{self._wave_amp}\n"
                    else:
                        msg = "WAVEOFF\n"
                    self._serial_conn.write(msg.encode("utf-8"))
                except Exception:
                    pass
            return {
                "ok": True,
                "wave_active": self._wave_active,
                "wave_type": self._wave_type,
                "frequency_hz": self._wave_freq_hz,
                "amplitude": self._wave_amp,
            }

    def _record_sample(self, value: float, raw: str) -> None:
        now = time.time()
        with self._lock:
            if self._wave_active and now >= self._wave_end_ts:
                self._wave_active = False
            self._packets_received += 1
            self._last_value = round(float(value), 4)
            self._last_raw = raw
            self._last_ts = now
            self._history.append({
                "value": self._last_value,
                "raw": raw,
                "timestamp": round(now, 3),
            })

    def _sim_loop(self) -> None:
        while not self._stop_event.is_set():
            now = time.time()
            elapsed = now - self._start_time
            with self._lock:
                wave_on = self._wave_active and now < self._wave_end_ts
                wtype = self._wave_type
                wfreq = self._wave_freq_hz
                wamp = self._wave_amp
                prof = self._sim_profile

            if wave_on:
                val = wamp * math.sin(2.0 * math.pi * wfreq * elapsed) + random.gauss(0, 0.02 * max(0.1, abs(wamp)))
                raw = f"ONDA:tipo={wtype};freq={wfreq:.2f};amp={wamp:.2f};val={val:.4f}"
            elif prof == "pendulo":
                val = 9.81 + 0.18 * math.sin(2.4 * elapsed) * math.exp(-0.04 * elapsed) + random.gauss(0, 0.02)
                raw = f"PENDULO:g_eff={val:.4f};t={elapsed:.2f}s"
            elif prof == "caida_libre":
                cycle = elapsed % 2.5
                val = 0.5 * 9.81 * (cycle ** 2) + random.gauss(0, 0.05)
                raw = f"CAIDA:y={val:.4f}m;t={cycle:.2f}s"
            elif prof == "resorte":
                val = 2.5 * math.cos(3.5 * elapsed) * math.exp(-0.03 * elapsed) + random.gauss(0, 0.03)
                raw = f"RESORTE:x={val:.4f}cm;t={elapsed:.2f}s"
            elif prof == "pulso":
                val = 5.0 if (int(elapsed * 2) % 2 == 0) else 0.0
                val += random.gauss(0, 0.01)
                raw = f"PULSO:v={val:.4f}V;t={elapsed:.2f}s"
            else:
                val = 1.5 * math.sin(2.0 * math.pi * 1.5 * elapsed) + random.gauss(0, 0.02)
                raw = f"ONDAS:y={val:.4f};t={elapsed:.2f}s"

            self._record_sample(val, raw)
            time.sleep(0.12)

    def _serial_loop(self) -> None:
        while not self._stop_event.is_set():
            conn = None
            with self._lock:
                conn = self._serial_conn
            if conn is None:
                break
            try:
                line = conn.readline().decode("utf-8", errors="ignore").strip()
                if not line:
                    continue
                val = self._last_value
                if "val=" in line:
                    part = line.split("val=", 1)[1].split(";", 1)[0]
                    val = float(part)
                else:
                    val = float(line.split(",")[-1].split(":")[-1])
                self._record_sample(val, line)
            except ValueError:
                with self._lock:
                    self._last_raw = line
            except Exception:
                break

    def get_latest(self) -> Dict[str, Any]:
        now = time.time()
        with self._lock:
            rem = max(0.0, round(self._wave_end_ts - now, 1)) if self._wave_active else 0.0
            if self._wave_active and now >= self._wave_end_ts:
                self._wave_active = False
                rem = 0.0
            return {
                "connected": self._connected,
                "mode": self._mode,
                "port": self._port,
                "baudrate": self._baudrate,
                "packets_received": self._packets_received,
                "uptime_sec": round(now - self._start_time, 1) if self._connected else 0.0,
                "value": self._last_value,
                "raw": self._last_raw,
                "timestamp": self._last_ts,
                "wave_active": self._wave_active,
                "wave_type": self._wave_type,
                "wave_frequency_hz": self._wave_freq_hz,
                "wave_amplitude": self._wave_amp,
                "wave_remaining_sec": rem,
            }
