"""The digital twin's own connection pool.

One pool, one database (``settings.DB_NAME``), ``search_path = digi_twin``. It is
opened with ``open(wait=False)`` so an unreachable database never blocks boot or
the first request; the failure surfaces as ``PoolTimeout`` when a caller asks for
a connection, which ``main._db_unavailable`` already turns into a 503.
"""
import logging
import sys
import threading
from contextlib import contextmanager
from time import monotonic

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

from . import settings

logger = logging.getLogger("mml-api.digi_twin")

_pool: ConnectionPool | None = None
_lock = threading.Lock()
_down_until = 0.0
# Overridable so tests can aim the pool at a scratch database.
_overrides: dict[str, object] = {}


def _conn_kwargs() -> dict:
    kw = dict(
        host=settings.DB_HOST,
        port=settings.DB_PORT,
        dbname=settings.DB_NAME,
        user=settings.DB_USER,
        password=settings.DB_PASSWORD,
        connect_timeout=settings.CONNECT_TIMEOUT_S,
        options=f"-c search_path={settings.SCHEMA}",
        row_factory=dict_row,
    )
    kw.update(_overrides)
    return kw


def get_pool() -> ConnectionPool:
    global _pool
    with _lock:
        if _pool is None:
            pool = ConnectionPool(
                kwargs=_conn_kwargs(),
                min_size=settings.POOL_MIN,
                max_size=settings.POOL_MAX,
                open=False,
                name="digi_twin",
                timeout=settings.CONNECT_TIMEOUT_S,
            )
            pool.open(wait=False)
            _pool = pool
        return _pool


def configure(**overrides) -> None:
    """Point the pool somewhere else (tests). Drops the current pool."""
    _overrides.clear()
    _overrides.update(overrides)
    close()


def close() -> None:
    global _pool, _down_until
    with _lock:
        pool, _pool = _pool, None
        _down_until = 0.0
    if pool is not None:
        try:
            pool.close()
        except Exception:  # noqa: BLE001 - shutdown must not raise
            logger.debug("digi_twin pool close failed", exc_info=True)


@contextmanager
def connection():
    """A pooled connection: commits on clean exit, rolls back on any exception.

    Raises ``PoolTimeout`` when no connection can be made, and fails fast for
    ``FAST_FAIL_S`` after a failure so a powered-off database costs one connect
    timeout per window, not one per request.
    """
    global _down_until
    if monotonic() < _down_until:
        raise PoolTimeout("digi_twin database unreachable (fast-fail)")
    cm = get_pool().connection()
    try:
        conn = cm.__enter__()
    except (PoolTimeout, psycopg.OperationalError):
        _down_until = monotonic() + settings.FAST_FAIL_S
        raise
    try:
        yield conn
    except BaseException:
        if not cm.__exit__(*sys.exc_info()):
            raise
    else:
        cm.__exit__(None, None, None)
