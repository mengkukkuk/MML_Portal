"""Digital-twin configuration.

Read from the environment at import time, like the backend's ``config.py``. The
module has its own database settings and deliberately does NOT use the app DB or
``datasources``: the twin keeps its data in the ``digi_twin`` schema of whichever
database ``DIGI_TWIN_DB_NAME`` names (default ``mmldata``).
"""
import os

import config as app_config

SCHEMA = "digi_twin"  # fixed: sch_digi_twin.sql, the views and the NOTIFY channel all assume it


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


DB_HOST = os.getenv("DIGI_TWIN_DB_HOST", app_config.APP_DB_HOST)
DB_PORT = _int("DIGI_TWIN_DB_PORT", 5432)
DB_NAME = os.getenv("DIGI_TWIN_DB_NAME", "mmldata")
DB_USER = os.getenv("DIGI_TWIN_DB_USER", app_config.APP_DB_USER)
# dpapi:-aware like every other secret; falls back to the app DB password so a
# single-server install needs no extra setting.
DB_PASSWORD = app_config._resolve_secret("DIGI_TWIN_DB_PASSWORD", app_config.APP_DB_PASSWORD)

POOL_MIN = _int("DIGI_TWIN_POOL_MIN", 1)
POOL_MAX = _int("DIGI_TWIN_POOL_MAX", 6)
CONNECT_TIMEOUT_S = app_config.DB_CONNECT_TIMEOUT
# After a failed connection attempt, requests fail fast for this long instead of
# each paying CONNECT_TIMEOUT_S (same reasoning as db/pool._claim_probe).
FAST_FAIL_S = 5.0

# Inspection frames are files on disk; the DB keeps only the relative path.
IMAGE_ROOT = os.getenv("DIGI_TWIN_IMAGE_ROOT") or os.path.join(
    os.environ.get("ProgramData", os.path.dirname(os.path.abspath(__file__))),
    "MMLPortal",
    "digi_twin_images",
)
MAX_IMAGE_BYTES = _int("DIGI_TWIN_MAX_IMAGE_BYTES", 5 * 1024 * 1024)
MAX_OUTPUTS_BYTES = 16 * 1024  # serialized size of a result's free-form `outputs`
MAX_READINGS_PER_POST = 500

# A device that has not been heard from for this long is reported offline.
ONLINE_WINDOW_S = _int("DIGI_TWIN_ONLINE_WINDOW_S", 30)
# This many NG results in a row (including the new one) raise a critical event
# instead of a warning.
CRITICAL_NG_STREAK = _int("DIGI_TWIN_CRITICAL_NG_STREAK", 3)
# measured_at may not be further ahead than this (device clock skew guard).
MAX_FUTURE_SKEW_S = 300
