"""Shared fixtures for the digital-twin tests that need a real PostgreSQL.

Each test session creates a throwaway database, applies sch_digi_twin.sql to it,
points the twin's pool at it, and drops it afterwards. If no server is reachable
with the configured credentials the dependent tests are skipped, so the suite
still runs on a machine without PostgreSQL.

Imported (not auto-collected) by the test modules: ``from conftest_digi_twin import *``.
"""
import os
import uuid

import psycopg
import pytest

from digi_twin import ddl, images, keys, pool, settings

_DATA_TABLES = (
    "twin_events, device_readings, inspection_images, device_state, inspection_results, "
    "setup_writes, setup_targets, camera_param_writes, twin_layouts, parameter_values, parameter_defs, sku_device_settings, "
    "devices, lines, plant_groups, skus"
)


@pytest.fixture(scope="session")
def twin_database():
    name = "dt_test_" + uuid.uuid4().hex[:8]
    admin_kw = dict(host=settings.DB_HOST, port=settings.DB_PORT, user=settings.DB_USER,
                    password=settings.DB_PASSWORD, dbname="postgres", connect_timeout=3,
                    autocommit=True)
    try:
        admin = psycopg.connect(**admin_kw)
    except psycopg.Error as e:
        pytest.skip(f"PostgreSQL not reachable for digital-twin DB tests: {e}")
    try:
        admin.execute(f'CREATE DATABASE "{name}"')
    except psycopg.Error as e:
        admin.close()
        pytest.skip(f"cannot create a scratch database: {e}")
    pool.configure(dbname=name)
    assert ddl.init_schema(), "sch_digi_twin.sql failed to apply"
    yield name
    pool.configure()  # forget the override and close the pool before dropping
    admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    admin.close()


@pytest.fixture
def clean_db(twin_database, tmp_path, monkeypatch):
    """Empty tables and an empty image root. For tests that drive the routers, which
    open their own connections and so cannot see an uncommitted fixture transaction."""
    monkeypatch.setattr(settings, "IMAGE_ROOT", str(tmp_path / "images"))
    with pool.connection() as c:
        c.execute(f"TRUNCATE {_DATA_TABLES} RESTART IDENTITY CASCADE")
    yield twin_database


@pytest.fixture
def conn(clean_db):
    """One connection (a single transaction) on a clean schema, for data-layer tests."""
    with pool.connection() as c:
        yield c


def make_device(conn, code="ST-01", *, line="LINE-A", device_type="vision_station",
                with_key=True):
    """Create the line (if needed) and a device; returns (device_row, plaintext_key)."""
    from digi_twin import devices

    try:
        devices.get_line(conn, line)
    except Exception:  # noqa: BLE001 - NotFound on first use
        devices.create_line(conn, line, "Production Line A")
    key = keys.new_key() if with_key else None
    dev = devices.create_device(
        conn, line_code=line, code=code, name=f"Station {code}", device_type=device_type,
        key_hash=keys.hash_key(key) if key else None,
    )
    return dev, key


def jpeg_bytes(size=(32, 24), color=(10, 120, 40)) -> bytes:
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="JPEG")
    return buf.getvalue()
