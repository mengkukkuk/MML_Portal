"""Region > Factory > Branch > line: what may hold what, and what the picker is sent."""
import json

import pytest
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError

from conftest_digi_twin import clean_db, make_device, twin_database  # noqa: F401
from digi_twin import ddl, models, pool
from digi_twin.errors import Conflict, NotFound
from digi_twin.routers import admin, read

ADMIN = {"username": "a"}
SCENE = {"version": 1, "objects": []}


def group(name, parent=None):
    return admin.create_plant_group(models.PlantGroupIn(name=name, parent_id=parent), ADMIN)["id"]


def line(code, branch=None):
    return admin.create_line(models.LineIn(code=code, name=code, branch_id=branch), ADMIN)


def assign(codes, branch):
    admin.assign_lines(models.AssignLinesIn(lines=codes, branch_id=branch), ADMIN)


def branches():
    return {ln["code"]: ln["branch_id"] for ln in read.get_plants()["lines"]}


@pytest.fixture
def branch(clean_db):
    return group("Branch 1", group("Factory A", group("Central")))


def test_the_level_follows_from_the_parent(branch):
    assert [g["level"] for g in sorted(read.get_plants()["groups"], key=lambda g: g["id"])] == [
        "region", "factory", "branch"]
    with pytest.raises(Conflict):
        group("Too deep", branch)
    with pytest.raises(NotFound):
        group("Orphan", 9999)


def test_siblings_need_different_names_but_cousins_do_not(branch):
    with pytest.raises(Conflict):
        group("central")
    east = group("East")
    group("Factory A", east)
    with pytest.raises(Conflict):
        admin.rename_plant_group(east, models.NameIn(name="CENTRAL"), ADMIN)
    assert admin.rename_plant_group(east, models.NameIn(name=" North "), ADMIN)["name"] == "North"


def test_a_blank_name_is_refused():
    with pytest.raises(ValidationError):
        models.NameIn(name="   ")


def test_only_a_branch_holds_lines(branch):
    region = group("East")
    with pytest.raises(Conflict):
        line("L1", region)
    line("L1", branch)
    with pytest.raises(Conflict):
        assign(["L1"], region)
    assert branches() == {"L1": branch}


def test_lines_move_together_or_not_at_all(branch):
    line("L1")
    line("L2")
    with pytest.raises(NotFound):
        assign(["L1", "NOPE"], branch)
    assert branches() == {"L1": None, "L2": None}
    assign(["L1", "L2"], branch)
    assert branches() == {"L1": branch, "L2": branch}
    assign(["L2"], None)
    assert branches() == {"L1": branch, "L2": None}


def test_a_group_is_deleted_only_when_empty(branch):
    line("L1", branch)
    for g in read.get_plants()["groups"]:
        with pytest.raises(Conflict):
            admin.delete_plant_group(g["id"], ADMIN)
    assign(["L1"], None)
    admin.delete_plant_group(branch, ADMIN)
    assert len(read.get_plants()["groups"]) == 2
    with pytest.raises(NotFound):
        admin.delete_plant_group(branch, ADMIN)


def test_renaming_a_line_keeps_its_code_and_branch(branch):
    line("L1", branch)
    row = admin.rename_line("L1", models.NameIn(name="Packing"), ADMIN)
    assert (row["code"], row["name"]) == ("L1", "Packing")
    assert branches() == {"L1": branch}


def test_a_line_is_deleted_only_when_it_has_no_scenes_or_devices(branch):
    line("L1", branch)
    lay = admin.create_layout("L1", models.LayoutCreate(name="Main", doc=SCENE), ADMIN)
    with pytest.raises(Conflict, match="scenes"):
        admin.delete_line("L1", ADMIN)
    admin.delete_layout(lay["id"], ADMIN)
    with pool.connection() as c:
        make_device(c, "ST-01", line="L1")
    assert read.get_plants()["lines"][0]["devices"] == 1
    with pytest.raises(Conflict, match="devices"):
        admin.delete_line("L1", ADMIN)
    admin.delete_device("ST-01", ADMIN)
    admin.delete_line("L1", ADMIN)
    assert branches() == {}
    with pytest.raises(NotFound):
        admin.delete_line("L1", ADMIN)


def test_the_catalog_lists_scenes_without_their_documents(branch):
    row = line("L1", branch)
    lay = admin.create_layout("L1", models.LayoutCreate(name="Main", doc=SCENE), ADMIN)
    got = read.get_plants()
    assert got["scenes"] == [{"id": lay["id"], "line_id": row["id"], "name": "Main"}]
    json.dumps(jsonable_encoder(got))


def test_the_schema_can_be_applied_again_over_data(branch):
    line("L1", branch)
    assert ddl.init_schema()
    assert branches() == {"L1": branch}
