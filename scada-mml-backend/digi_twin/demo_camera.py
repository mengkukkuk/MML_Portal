"""A test camera for Live Stations: sends results and pictures as one existing camera.

    # once: give the camera a key (saved to the keys file, never printed)
    python -m digi_twin.demo_camera key L13-CAM-01

    # then: one inspected part every 5 s until Ctrl+C
    python -m digi_twin.demo_camera run L13-CAM-01

``key`` talks to the database (the same settings as the API); ``run`` only speaks HTTP,
so it takes the path a real camera would. It does not pull ``/ingest/config``, so the
portal never reports settings as applied to a camera that did not get them.

Its results are real rows: serial numbers start with ``TEST-`` and they stay in the
camera's history and counts. Pictures are saved under ``<image root>/<camera code>/``;
choose that image folder for the camera in Edit scene to see them.

Unlike ``simulate_device``, which builds its own demo line, this uses a camera you have.
"""
import argparse
import base64
import json
import os
import random
import sys
import time
import urllib.error
from datetime import datetime, timezone

from digi_twin.simulate_device import _call, _frame

KEYS_FILE = "digi_twin_camera_keys.json"
DEFECT = "Test_Defect"


def _load(path: str) -> dict:
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def issue_key(code: str, keys_file: str = KEYS_FILE, *, replace: bool = False) -> None:
    """Give an existing device a key. Refuses to take over from a key already in use."""
    from digi_twin import devices, keys, pool
    from digi_twin.errors import Conflict

    with pool.connection() as conn:
        devices.get_device(conn, code)  # NotFound for a code nobody created
        row = conn.execute("SELECT api_key_hash IS NOT NULL AS used FROM devices WHERE code = %s", (code,)).fetchone()
        if row["used"] and not replace:
            raise Conflict(f"{code} already has a key. A new one locks out whatever uses it now; "
                           "add --replace if that is what you want.")
        key = keys.new_key()
        devices.set_key_hash(conn, code, keys.hash_key(key))
        # Written inside the transaction: if the file cannot be saved, the key is not set.
        saved = _load(keys_file)
        saved[code] = key
        with open(keys_file, "w", encoding="utf-8") as fh:
            json.dump(saved, fh, indent=2)


def run(code: str, url: str, keys_file: str = KEYS_FILE, *, interval: float = 5.0,
        ng_rate: float = 0.2, once: bool = False) -> None:
    key = _load(keys_file).get(code)
    if not key:
        sys.exit(f"No key for {code} in {keys_file}. Make one first: python -m digi_twin.demo_camera key {code}")
    endpoint = url.rstrip("/") + "/api/digital-twin/ingest/inspection"
    seq = int(time.time() * 1000)
    part = 0
    while True:
        part += 1
        seq += 1
        ok = random.random() >= ng_rate
        serial = f"TEST-{datetime.now():%H%M%S}-{part:04d}"
        try:
            out = _call(endpoint, key, "POST", {
                "seq": seq, "ok": ok, "serial_number": serial,
                "defect_class": None if ok else DEFECT,
                "cycle_time_ms": round(random.uniform(44, 70), 1),
                "measured_at": datetime.now(timezone.utc).isoformat(),
                "outputs": {"Part_OK": ok},
                "frames": [{"layer": "Station_Image",
                            "data_base64": base64.b64encode(_frame(ok, serial)).decode()}]})
            print(f"{code} {serial} {'OK' if ok else 'NG'} -> result {out['id']}", flush=True)
        except urllib.error.HTTPError as e:
            sys.exit(f"{code}: the portal refused it, HTTP {e.code} {e.read().decode(errors='replace')[:200]}")
        except OSError as e:  # refused, timed out or dropped (URLError is one of these)
            why = getattr(e, "reason", e)
            if once:
                sys.exit(f"{code}: cannot reach the portal at {url} ({why})")
            print(f"{code}: cannot reach the portal at {url} ({why}), trying again", flush=True)
        if once:
            return
        time.sleep(interval)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    k = sub.add_parser("key", help="give an existing camera a key")
    k.add_argument("device")
    k.add_argument("--replace", action="store_true", help="take over from the key it has")
    r = sub.add_parser("run", help="send test results and pictures")
    r.add_argument("device")
    r.add_argument("--url", default="http://127.0.0.1:8088")
    r.add_argument("--interval", type=float, default=5.0, help="seconds between parts (under 30 stays Online)")
    r.add_argument("--ng-rate", type=float, default=0.2, help="fraction of failed parts (0..1)")
    r.add_argument("--once", action="store_true", help="send one part and exit")
    for p in (k, r):
        p.add_argument("--keys-file", default=KEYS_FILE)
    a = ap.parse_args()
    if a.cmd == "key":
        from digi_twin import pool
        from digi_twin.errors import Conflict, NotFound
        try:
            issue_key(a.device, a.keys_file, replace=a.replace)
            print(f"{a.device}: key saved to {a.keys_file}. Treat that file like a password.")
        except (Conflict, NotFound) as e:
            sys.exit(str(e))
        finally:
            pool.close()  # else the pool's worker threads trip interpreter shutdown
    else:
        try:
            run(a.device, a.url, a.keys_file, interval=a.interval, ng_rate=a.ng_rate, once=a.once)
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
