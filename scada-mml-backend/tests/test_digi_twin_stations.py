"""The Live stations catalogue: every line and scene, with only its cameras and machine cards."""
from psycopg.types.json import Jsonb

from conftest_digi_twin import clean_db, twin_database  # noqa: F401
from digi_twin import models, pool
from digi_twin.routers import admin, read

ADMIN = {"username": "a"}


def obj(oid, kind="machine", **options):
    return {"id": oid, "type": kind, "label": oid.upper(), "position": [0, 0, 0], "size": [1, 1, 1],
            "options": options}


def scene(line, name, *objects):
    """Stored as given, so a scene of any age can be tested."""
    with pool.connection() as conn:
        return conn.execute(
            """INSERT INTO twin_layouts (line_id, name, doc)
               SELECT id, %s, %s FROM lines WHERE code = %s RETURNING id""",
            (name, Jsonb({"version": 1, "objects": list(objects)}), line),
        ).fetchone()["id"]


def make_line(code, branch=None):
    admin.create_line(models.LineIn(code=code, name=code, branch_id=branch), ADMIN)


def ids(name):
    found = next(s for s in read.get_stations()["scenes"] if s["name"] == name)
    return [o["id"] for o in found["objects"]]


def test_only_cameras_and_switched_on_machine_cards_are_sent(clean_db):
    make_line("L1")
    scene("L1", "Main", obj("cam", "camera", imageFolder="ST-01"), obj("belt", "conveyor"),
          obj("plain"), obj("carded", machineCard={"enabled": True, "cols": {}}),
          obj("off", machineCard={"enabled": False}), obj("box", "product"))
    assert ids("Main") == ["cam", "carded"]
    sent = read.get_stations()["scenes"][0]["objects"][0]
    assert sent["label"] == "CAM" and sent["options"] == {"imageFolder": "ST-01"}


def test_cameras_saved_under_their_old_type_name_are_sent_too(clean_db):
    make_line("L1")
    scene("L1", "Old", obj("st", "vision_station"))
    assert ids("Old") == ["st"]


def test_lines_and_scenes_with_nothing_to_show_stay_in_the_list(clean_db):
    make_line("EMPTY")
    make_line("L1")
    layout = scene("L1", "Bare")
    out = read.get_stations()
    assert [ln["code"] for ln in out["lines"]] == ["EMPTY", "L1"]
    line_id = next(ln["id"] for ln in out["lines"] if ln["code"] == "L1")
    assert out["scenes"] == [{"id": layout, "line_id": line_id, "name": "Bare", "objects": []}]
    assert out["groups"] == []


def test_a_malformed_stored_scene_does_not_break_the_page(clean_db):
    make_line("L1")
    layout = scene("L1", "Odd")
    scene("L1", "Fine", obj("cam", "camera"))
    with pool.connection() as conn:
        conn.execute("UPDATE twin_layouts SET doc = %s WHERE id = %s", (Jsonb({"objects": "?"}), layout))
    assert ids("Odd") == [] and ids("Fine") == ["cam"]
