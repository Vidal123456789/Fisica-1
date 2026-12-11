import os
import sys
import tempfile
import unittest
from pathlib import Path

TMP_DIR = tempfile.mkdtemp(prefix="bpf_test_")
os.environ["BPF_DATA_DIR"] = TMP_DIR
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app_source"))

from backend import database
from backend.serial_esp32 import Esp32SerialManager


class TestEnterpriseSuite(unittest.TestCase):
    def setUp(self):
        database.init_db()

    def test_team_login_and_experiments_crud(self):
        session = database.login_user("jcamacho", "camacho2026")
        self.assertIsNotNone(session)
        user = database.get_user_by_token(session["token"])
        self.assertEqual(user["username"], "jcamacho")

        saved = database.save_experiment(
            user_id=user["id"],
            title="Péndulo Calibración",
            category="Oscilaciones",
            notes="Prueba automatizada",
            readings_json='[{"value": 9.80}, {"value": 9.82}]',
        )
        self.assertEqual(saved["stats"]["count"], 2)
        self.assertAlmostEqual(saved["stats"]["avg"], 9.81, places=2)

        exps = database.list_experiments(user["id"])
        self.assertTrue(any(e["id"] == saved["id"] for e in exps))
        self.assertTrue(database.delete_experiment(user["id"], saved["id"]))

    def test_serial_simulator_and_wave_frames(self):
        mgr = Esp32SerialManager()
        res = mgr.connect("SIMULACION", simulate=True, profile="ondas")
        self.assertTrue(res["ok"])
        wave_cfg = mgr.configure_wave_sensor(True, "onda_analogica", 5.0, 2.5, 15)
        self.assertTrue(wave_cfg["wave_active"])
        latest = mgr.get_latest()
        self.assertTrue(latest["connected"])
        mgr.disconnect()


if __name__ == "__main__":
    unittest.main()
