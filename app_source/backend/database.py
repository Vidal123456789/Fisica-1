import hashlib
import json
import math
import secrets
import sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from . import config

TEAM_USERS = [
    ("jcamacho", "camacho2026", "José Camacho", "Administrador de Laboratorio"),
    ("jvidal", "vidal2026", "José Vidal", "Investigador Principal"),
    ("davendano", "avendano2026", "Diego Avendaño", "Ingeniero de Telemetría"),
    ("adelima", "delima2026", "Abraham Delima", "Analista de Ondas y Datos"),
]

def _hash_password(password: str, salt: Optional[str] = None) -> str:
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"{salt}${dk.hex()}"

def _verify_password(password: str, stored: str) -> bool:
    try:
        salt, digest = stored.split("$", 1)
    except ValueError:
        return False
    check = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return secrets.compare_digest(digest, check)

def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(config.DB_PATH), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn

def init_db() -> None:
    with get_connection() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                display_name TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'Investigador'
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS experiments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'General',
                notes TEXT NOT NULL DEFAULT '',
                readings_json TEXT NOT NULL,
                stats_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        for username, plain_pw, display_name, role in TEAM_USERS:
            existing = conn.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
            if not existing:
                conn.execute(
                    "INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)",
                    (username, _hash_password(plain_pw), display_name, role),
                )
        conn.commit()

def login_user(username: str, password: str) -> Optional[Dict[str, Any]]:
    u = (username or "").strip().lower()
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (u,)).fetchone()
        if not row or not _verify_password(password or "", row["password_hash"]):
            return None
        token = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc).isoformat()
        conn.execute("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)", (token, row["id"], now))
        conn.commit()
        return {
            "token": token,
            "user_id": row["id"],
            "username": row["username"],
            "display_name": row["display_name"],
            "role": row["role"],
        }

def logout_token(token: str) -> None:
    if not token:
        return
    with get_connection() as conn:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
        conn.commit()

def get_user_by_token(token: str) -> Optional[Dict[str, Any]]:
    if not token:
        return None
    with get_connection() as conn:
        row = conn.execute("""
            SELECT u.id, u.username, u.display_name, u.role
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
        """, (token,)).fetchone()
        if not row:
            return None
        return dict(row)

def compute_stats(readings: List[Dict[str, Any]]) -> Dict[str, Any]:
    vals = []
    for item in readings:
        try:
            v = float(item.get("value", 0.0))
            if math.isfinite(v):
                vals.append(v)
        except (TypeError, ValueError):
            continue
    if not vals:
        return {"count": 0, "min": 0.0, "max": 0.0, "avg": 0.0, "std": 0.0}
    count = len(vals)
    min_v = min(vals)
    max_v = max(vals)
    avg_v = sum(vals) / count
    var_v = sum((x - avg_v) ** 2 for x in vals) / count
    std_v = math.sqrt(var_v)
    return {
        "count": count,
        "min": round(min_v, 4),
        "max": round(max_v, 4),
        "avg": round(avg_v, 4),
        "std": round(std_v, 4),
    }

def save_experiment(user_id: int, title: str, category: str, notes: str, readings_json: str) -> Dict[str, Any]:
    try:
        parsed = json.loads(readings_json)
        if not isinstance(parsed, list):
            parsed = []
    except Exception:
        parsed = []
    stats = compute_stats(parsed)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    clean_title = (title or "Experimento de Laboratorio").strip()[:140]
    clean_cat = (category or "General").strip()[:60]
    clean_notes = (notes or "").strip()[:400]
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO experiments (user_id, title, category, notes, readings_json, stats_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, clean_title, clean_cat, clean_notes, json.dumps(parsed), json.dumps(stats), now),
        )
        conn.commit()
        exp_id = cur.lastrowid
    return {
        "id": exp_id,
        "user_id": user_id,
        "title": clean_title,
        "category": clean_cat,
        "notes": clean_notes,
        "readings_json": json.dumps(parsed),
        "stats_json": json.dumps(stats),
        "stats": stats,
        "created_at": now,
    }

def list_experiments(user_id: int) -> List[Dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM experiments WHERE user_id = ? ORDER BY id DESC LIMIT 100",
            (user_id,),
        ).fetchall()
        return [dict(r) for r in rows]

def delete_experiment(user_id: int, exp_id: int) -> bool:
    with get_connection() as conn:
        cur = conn.execute("DELETE FROM experiments WHERE id = ? AND user_id = ?", (exp_id, user_id))
        conn.commit()
        return cur.rowcount > 0
