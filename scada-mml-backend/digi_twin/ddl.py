"""Apply sch_digi_twin.sql (idempotent) at boot."""
import logging
import os
import threading
from time import monotonic

from fastapi import HTTPException

from . import pool

logger = logging.getLogger("mml-api.digi_twin")

SQL_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sch_digi_twin.sql"
)

_ready = False
_retry_lock = threading.Lock()
_last_attempt = 0.0
RETRY_EVERY_S = 10.0
LOCK_TIMEOUT_S = 3
STATEMENT_TIMEOUT_S = 30


def schema_ready() -> bool:
    return _ready


def init_schema() -> bool:
    """Create/upgrade the ``digi_twin`` schema. Never raises.

    Called from a startup handler, which must not abort the lifespan: a database
    that is down, a role without CREATE rights or a missing .sql file all leave the
    rest of the portal serving and the twin routes answering 503/empty.
    """
    global _ready, _last_attempt
    _last_attempt = monotonic()
    try:
        with open(SQL_PATH, "r", encoding="utf-8") as fh:
            ddl = fh.read()
    except OSError as e:
        logger.warning("digi_twin schema file unreadable (%s); twin routes will not work", e)
        _ready = False
        return False
    try:
        # No query parameters, so psycopg sends the whole script in one simple-query
        # round trip; the connection context commits it as one transaction.
        with pool.connection() as conn:
            # Startup blocks the whole portal (uvicorn binds only after it), so the DDL
            # must never wait on a lock held by another tool or an idle transaction on
            # a plant database: give up fast and let require_schema() retry later.
            conn.execute(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT_S}s'")
            conn.execute(f"SET LOCAL statement_timeout = '{STATEMENT_TIMEOUT_S}s'")
            conn.execute(ddl)
    except Exception as e:  # PoolTimeout is not a psycopg.Error; nothing may abort boot
        first = str(e).strip().splitlines()[0] if str(e).strip() else repr(e)
        logger.warning("digi_twin schema init deferred - %s", first)
        _ready = False
        return False
    _ready = True
    logger.info("digi_twin schema ready (%s)", pool._conn_kwargs()["dbname"])
    return True


def require_schema() -> None:
    """Router dependency: the twin routes answer 503 until the schema exists, and a
    database that was down at boot heals itself on a later request (retried at most
    every RETRY_EVERY_S) instead of needing a service restart."""
    if _ready:
        return
    with _retry_lock:
        if not _ready and monotonic() - _last_attempt >= RETRY_EVERY_S:
            init_schema()
    if not _ready:
        raise HTTPException(503, "Digital twin database is not ready - check DIGI_TWIN_DB_* settings.")
