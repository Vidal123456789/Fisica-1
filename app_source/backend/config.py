import os
from pathlib import Path

def get_data_dir() -> Path:
    env_dir = os.environ.get("BPF_DATA_DIR", "").strip()
    if env_dir:
        p = Path(env_dir)
    else:
        local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
        if local_app_data:
            p = Path(local_app_data) / "BancoPruebasFisica"
        else:
            p = Path.home() / ".banco_pruebas_fisica"
    p.mkdir(parents=True, exist_ok=True)
    return p

DB_PATH = get_data_dir() / "banco_fisica_enterprise.db"
