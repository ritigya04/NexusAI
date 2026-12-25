"""The Alembic migration must produce exactly the schema described by the models."""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def test_migration_upgrade_and_matches_models():
    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ, "DATABASE_URL": f"sqlite:///{tmp}/m.db"}
        for args in (["upgrade", "head"], ["check"], ["downgrade", "base"]):
            proc = subprocess.run([sys.executable, "-m", "alembic", *args], cwd=BACKEND, env=env,  # noqa: S603
                                  capture_output=True, text=True)
            assert proc.returncode == 0, proc.stderr
