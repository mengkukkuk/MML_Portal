"""Stand-in for the real cameras and sensors (there is no MERLIC software on site).

    # 1. once: create a demo line, 4 vision stations + sensors, a SKU, a layout, and
    #    write one API key per device to a JSON file (the keys are shown only here)
    python -m digi_twin.simulate_device seed --keys-file digi_twin_keys.json

    # 2. forever: every device POSTs to the running API like a real one would
    python -m digi_twin.simulate_device run --url http://127.0.0.1:8088 \\
        --keys-file digi_twin_keys.json --interval 2 --ng-rate 0.2

``seed`` talks to the database directly (same settings as the API: DIGI_TWIN_DB_*);
``run`` only speaks HTTP, so it exercises exactly the path a physical device uses.
Treat the keys file like a password file.
"""
import argparse
import base64
import io
import json
import os
import random
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

# Station -> (title, defect classes it can report)
STATIONS = {
    "ST-01": ("Incoming Bare PCB & Traceability", ["Paste_Smear_EdgeChip", "Surface_Scratch"]),
    "ST-02": ("Pre-Reflow Component Placement", ["Missing_Component", "Polarity_Reversed"]),
    "ST-03": ("Post-Reflow Solder AOI", ["Solder_Bridge", "Insufficient_Fillet"]),
    "ST-04": ("Final Assembly & Outgoing QA", ["Missing_Screw", "Label_Unreadable"]),
}
SENSORS = {"CV-01": ("Main conveyor", "conveyor"), "CV-02": ("Output conveyor", "conveyor"),
           "OV-01": ("Reflow oven", "oven")}

PARAMS = {
    "ST-01": [("Min_Score_Pct", "Min Confidence Score", "%", 50, 100, 1, 90),
              ("Fiducial_Tol_Px", "Fiducial Alignment Tol", "px", 0.5, 10, 0.1, 2.5),
              ("Max_Scratch_Px", "Max Surface Scratch Area", "px²", 0, 500, 5, 85)],
    "ST-02": [("Min_Score_Pct", "Min Placement Match", "%", 50, 100, 1, 92),
              ("Max_Shift_Mm", "Max X/Y Shift Offset", "mm", 0, 1, 0.01, 0.15)],
    "ST-03": [("Min_Score_Pct", "Min Solder Quality Score", "%", 50, 100, 1, 90),
              ("Min_Fillet_Pct", "Min Solder Fillet Ratio", "%", 0, 100, 1, 75)],
    "ST-04": [("Min_Score_Pct", "Min Outgoing QA Score", "%", 50, 100, 1, 95),
              ("Pin_Pitch_Tol_Mm", "Connector Pin Pitch Tol", "mm", 0, 1, 0.01, 0.25)],
}


def _speed_binding(key: str) -> dict:
    """The Monitor binding shape; datasource_id None = follow the header selection."""
    return {"datasource_id": None, "table": "device_readings", "value_col": "value_num",
            "filter_col": "reading_key", "filter_val": key, "ts_col": "ts"}


def _layout_doc() -> dict:
    """A starter 3D scene: two belts driven by their speed readings, an oven, the four
    stations as cameras, and three products riding the first belt."""
    def obj(id, type, label, pos, size, device_code=None, **options):
        o = {"id": id, "type": type, "label": label, "position": pos, "rotY": 0,
             "size": size, "options": options}
        if device_code:
            o["device_code"] = device_code
        return o

    def belt(id, label, code, x, length):
        return obj(id, "conveyor", label, [x, 0.2, 0], [length, 0.4, 1.2], device_code=code,
                   speed={"mode": "binding", "value": 0.5, "binding": _speed_binding(f"{code}.speed")})

    objs = [belt("conv-1", "Main conveyor", "CV-01", -2, 10), belt("conv-2", "Output conveyor", "CV-02", 10.5, 6),
            obj("oven-1", "machine", "Reflow oven", [5, 0.9, 0], [2, 1.8, 1.8], device_code="OV-01")]
    for i, code in enumerate(STATIONS):
        objs.append(obj(f"st-{i + 1}", "camera", STATIONS[code][0], [-6 + i * 3, 0.7, 1.8], [0.5, 1.4, 0.5],
                        device_code=code))
    for i, x in enumerate((-5, -2, 1)):
        objs.append(obj(f"p-{i + 1}", "product", f"PCB {i + 1}", [x, 0.55, 0], [0.5, 0.1, 0.4],
                        conveyorId="conv-1", speed={"mode": "inherit", "value": 0}))
    return {"version": 1, "units": "m", "grid": 0.5, "objects": objs}


def seed(keys_file: str) -> None:
    from digi_twin import ddl, devices, keys, layouts, pool, skus

    if not ddl.init_schema():
        sys.exit("Could not apply the digi_twin schema - check DIGI_TWIN_DB_* and the log above.")
    issued: dict[str, str] = {}
    with pool.connection() as conn:
        if not any(l["code"] == "LINE-A" for l in devices.list_lines(conn)):
            devices.create_line(conn, "LINE-A", "Production Line A")
        skus_now = {s["code"] for s in skus.list_skus(conn)}
        if "PCB-SMART-CTRL-24" not in skus_now:
            skus.create_sku(conn, "PCB-SMART-CTRL-24", "MVTEC-SMART-CTRL REV 2.4", "Demo SKU")
        for code, (name, _) in STATIONS.items():
            issued[code] = _ensure_device(conn, devices, keys, code, name, "vision_station", 8040 + list(STATIONS).index(code))
        for code, (name, kind) in SENSORS.items():
            issued[code] = _ensure_device(conn, devices, keys, code, name, kind, None)
        for code, defs in PARAMS.items():
            dev = devices.get_device(conn, code)
            skus.replace_defs(conn, dev["id"], [
                dict(key=k, label=lbl, unit=u, min_value=lo, max_value=hi, step_value=st, default_value=dv)
                for k, lbl, u, lo, hi, st, dv in defs])
            skus.set_recipe(conn, dev["id"], "PCB-SMART-CTRL-24", 0, f"{code}_demo.mvapp")
        skus.set_active_sku(conn, "LINE-A", "PCB-SMART-CTRL-24")
        if not layouts.list_layouts(conn, "LINE-A"):
            layouts.create_layout(conn, "LINE-A", "Main", _layout_doc(), "simulator")
    new_keys = {c: k for c, k in issued.items() if k}
    existing = json.load(open(keys_file)) if os.path.exists(keys_file) else {}
    existing.update(new_keys)
    with open(keys_file, "w", encoding="utf-8") as fh:
        json.dump(existing, fh, indent=2)
    print(f"Seeded LINE-A with {len(STATIONS)} stations and {len(SENSORS)} sensors; "
          f"{len(new_keys)} new key(s) written to {keys_file}")


def _ensure_device(conn, devices, keys, code, name, kind, port):
    """Create the device if missing and return its fresh key; None when it already existed."""
    if any(d["code"] == code for d in devices.list_devices(conn, "LINE-A")):
        return None
    key = keys.new_key()
    devices.create_device(conn, line_code="LINE-A", code=code, name=name, device_type=kind,
                          ip_address="127.0.0.1" if port else None, port=port,
                          key_hash=keys.hash_key(key))
    return key


# --- run mode: plain HTTP, like a real device -------------------------------
def _frame(ok: bool, serial: str) -> bytes:
    from PIL import Image, ImageDraw

    im = Image.new("RGB", (640, 480), (18, 30, 60))
    d = ImageDraw.Draw(im)
    d.rectangle((90, 60, 550, 420), fill=(30, 120, 60), outline=(200, 200, 200), width=3)
    d.rectangle((260, 180, 380, 300), fill=(20, 40, 30))  # the MCU
    for i in range(10):
        d.rectangle((120 + i * 14, 90, 128 + i * 14, 110), fill=(220, 200, 120))
    d.text((100, 395), serial, fill=(255, 255, 255))
    if not ok:
        x, y = random.randint(140, 500), random.randint(120, 380)
        d.ellipse((x, y, x + 36, y + 24), outline=(255, 60, 60), width=3)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=80)
    return buf.getvalue()


def _sensor_reading(code: str) -> tuple[str, float]:
    """One simulated reading: a belt reports its speed (m/s), anything else a temperature."""
    if SENSORS[code][1] == "conveyor":
        return "speed", round(random.uniform(0.6, 1.6), 2)
    return "temperature", round(random.gauss(245, 2), 1)


def _call(url: str, key: str, method: str = "GET", body: dict | None = None) -> dict:
    req = urllib.request.Request(
        url, method=method, data=json.dumps(body).encode() if body is not None else None,
        headers={"X-Device-Key": key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read() or b"{}")


def run(url: str, keys_file: str, interval: float, ng_rate: float, once: bool) -> None:
    keys = json.load(open(keys_file, encoding="utf-8"))
    base = url.rstrip("/") + "/api/digital-twin/ingest"
    seqs = {code: int(time.time() * 1000) for code in keys}
    part = 0
    print(f"Simulating {', '.join(keys)} -> {base} (Ctrl+C to stop)")
    while True:
        part += 1
        serial = f"PCB-{datetime.now(timezone.utc).year}-{part:04d}"
        for code, key in keys.items():
            try:
                if code in STATIONS:
                    ok = random.random() >= ng_rate
                    seqs[code] += 1
                    out = _call(f"{base}/inspection", key, "POST", {
                        "seq": seqs[code], "ok": ok, "serial_number": serial,
                        "defect_class": None if ok else random.choice(STATIONS[code][1]),
                        "cycle_time_ms": round(random.uniform(44, 70), 1),
                        "measured_at": datetime.now(timezone.utc).isoformat(),
                        "outputs": {"Part_OK": ok, "Station_Image": "1280x960 (idx 0)"},
                        "frames": [{"layer": "Station_Image",
                                    "data_base64": base64.b64encode(_frame(ok, serial)).decode()}]})
                    print(f"{code} #{seqs[code]} {'OK ' if ok else 'NG '} -> result {out['id']}")
                else:
                    tag, value = _sensor_reading(code)
                    _call(f"{base}/readings", key, "POST", {"readings": [{"tag": tag, "value": value}]})
                if part % 5 == 1:
                    _call(f"{base}/config", key)  # heartbeat + config pull
            except urllib.error.HTTPError as e:
                print(f"{code}: HTTP {e.code} {e.read().decode()[:200]}")
            except urllib.error.URLError as e:
                print(f"{code}: cannot reach API ({e.reason})")
        if once:
            return
        time.sleep(interval)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("seed", help="create the demo line/devices/SKU/layout and write device keys")
    s.add_argument("--keys-file", default="digi_twin_keys.json")
    r = sub.add_parser("run", help="POST simulated results/readings to a running API")
    r.add_argument("--url", default="http://127.0.0.1:8088")
    r.add_argument("--keys-file", default="digi_twin_keys.json")
    r.add_argument("--interval", type=float, default=2.0, help="seconds between parts")
    r.add_argument("--ng-rate", type=float, default=0.2, help="fraction of NG results (0..1)")
    r.add_argument("--once", action="store_true", help="send a single round and exit")
    a = ap.parse_args()
    if a.cmd == "seed":
        from digi_twin import pool
        try:
            seed(a.keys_file)
        finally:
            pool.close()  # else the pool's worker threads trip interpreter shutdown
    else:
        try:
            run(a.url, a.keys_file, a.interval, a.ng_rate, a.once)
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
