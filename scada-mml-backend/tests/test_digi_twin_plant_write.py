"""The guarded single-row write to a data source table. The scratch database plays the plant."""
import psycopg
import pytest
from psycopg.rows import dict_row

import config
from conftest_digi_twin import clean_db, twin_database  # noqa: F401
from digi_twin import plant_write, settings
from digi_twin.errors import Invalid, WriteFailed

COLS = {"id": "integer", "min_score": "numeric", "max_px": "integer", "sku": "text", "label": "text", "recipe_no": "integer"}


def _connect(dbname, user=None, password=None):
    return psycopg.connect(host=settings.DB_HOST, port=settings.DB_PORT, dbname=dbname,
                           user=user or settings.DB_USER, password=password or settings.DB_PASSWORD,
                           row_factory=dict_row, connect_timeout=3)


@pytest.fixture
def plant(twin_database, monkeypatch):
    """The scratch database as a plant: patch plant_conn to a fresh connection on schema public."""
    created: list[str] = []
    admin = _connect(twin_database)
    admin.autocommit = True

    def use(user=None, password=None):
        from contextlib import contextmanager

        @contextmanager
        def fake(datasource_id):
            c = _connect(twin_database, user, password)
            try:
                yield c, "public"
            finally:
                c.close()
        monkeypatch.setattr(plant_write, "plant_conn", fake)

    def table(name="recipe_cfg", cols=None, rows=None):
        cols = cols or {"id": "integer", "min_score": "numeric(6,2)", "max_px": "integer",
                        "sku": "text", "label": "text", "recipe_no": "integer"}
        admin.execute(f'DROP TABLE IF EXISTS public."{name}"')
        admin.execute(f'CREATE TABLE public."{name}" ({", ".join(f"""{chr(34)}{c}{chr(34)} {t}""" for c, t in cols.items())})')
        created.append(name)
        for r in rows if rows is not None else [{"id": 7, "min_score": 80, "max_px": 5}, {"id": 8, "min_score": 70, "max_px": 6}]:
            names = ", ".join(f'"{k}"' for k in r)
            admin.execute(f'INSERT INTO public."{name}" ({names}) VALUES ({", ".join(["%s"] * len(r))})', list(r.values()))

    def rows(name="recipe_cfg"):
        return admin.execute(f'SELECT * FROM public."{name}" ORDER BY 1').fetchall()

    use()
    yield type("Plant", (), {"table": staticmethod(table), "rows": staticmethod(rows), "use": staticmethod(use), "admin": admin})
    for n in created:
        admin.execute(f'DROP TABLE IF EXISTS public."{n}"')
    admin.close()


def _target(**over):
    t = dict(datasource_id=5, table_name="recipe_cfg", key_col="id", key_val="7",
             param_columns={"min_score": "min_score", "max_px": "max_px"},
             sku_col=None, recipe_id_col=None, recipe_label_col=None)
    t.update(over)
    return t


def _run(target=None, **kw):
    kw.setdefault("values", {"min_score": 92.5, "max_px": 9})
    return plant_write.execute(target or _target(), sku=kw.pop("sku", None), recipe=kw.pop("recipe", None), **kw)


def test_execute_updates_exactly_the_mapped_row(plant):
    plant.table()
    result = _run()
    rows = {r["id"]: r for r in plant.rows()}
    assert float(rows[7]["min_score"]) == 92.5 and rows[7]["max_px"] == 9
    assert float(rows[8]["min_score"]) == 70 and rows[8]["max_px"] == 6
    assert result["old"] == {"min_score": 80.0, "max_px": 5}
    assert result["new"] == {"min_score": 92.5, "max_px": 9}


def test_sku_and_recipe_columns_are_written_when_mapped(plant):
    plant.table()
    t = _target(sku_col="sku", recipe_id_col="recipe_no", recipe_label_col="label")
    _run(t, sku="PCB-A", recipe={"recipe_id": 3, "recipe_label": "demo.mvapp"})
    row = {r["id"]: r for r in plant.rows()}[7]
    assert (row["sku"], row["recipe_no"], row["label"]) == ("PCB-A", 3, "demo.mvapp")


def test_key_matching_zero_rows_changes_nothing(plant):
    plant.table()
    before = plant.rows()
    with pytest.raises(Invalid, match="matched 0 rows"):
        _run(_target(key_val="999"))
    assert plant.rows() == before


def test_key_matching_two_rows_changes_nothing_and_says_so(plant):
    plant.table(rows=[{"id": 7, "min_score": 1, "max_px": 1}, {"id": 7, "min_score": 2, "max_px": 2}])
    before = plant.rows()
    with pytest.raises(Invalid, match="matched 2 rows; expected exactly 1"):
        _run()
    assert plant.rows() == before


def test_integer_key_column_accepts_text_key_value(plant):
    plant.table()
    _run(_target(key_val=" 8 "))
    assert plant.rows()[1]["max_px"] == 9


def test_integer_key_column_rejects_a_non_numeric_key_value(plant):
    plant.table()
    with pytest.raises(Invalid, match="not a whole number"):
        _run(_target(key_val="abc"))


@pytest.mark.parametrize("name", ['recipe_cfg"; DROP TABLE recipe_cfg;--', "public.recipe_cfg", "other.users", "pg_catalog.pg_class", "RECIPE_CFG"])
def test_injection_and_qualified_table_names_are_refused(plant, name):
    plant.table()
    with pytest.raises(Invalid, match="Unknown table"):
        _run(_target(table_name=name))
    assert len(plant.rows()) == 2  # still there, still untouched


@pytest.mark.parametrize("name", ["users", "datasources", "cameras", "mimic_layouts", "dashboard_panels"])
def test_sensitive_table_is_refused(plant, name):
    plant.table(name, cols={"id": "integer", "min_score": "numeric", "max_px": "integer"})
    with pytest.raises(Invalid, match="Unknown table"):
        _run(_target(table_name=name))
    with pytest.raises(Invalid, match="Unknown table"):
        plant_write.list_columns(5, name)
    assert name not in plant_write.list_tables(5)


def test_unknown_column_is_refused(plant):
    plant.table()
    with pytest.raises(Invalid, match="Unknown column 'nope'"):
        _run(_target(param_columns={"min_score": "nope"}))
    with pytest.raises(Invalid, match="Unknown column"):
        _run(_target(key_col='id"; --'))


def test_mapping_the_key_column_is_refused(plant):
    plant.table()
    with pytest.raises(Invalid, match="key column"):
        _run(_target(param_columns={"min_score": "id"}))


def test_mapping_a_column_twice_is_refused(plant):
    plant.table()
    with pytest.raises(Invalid, match="more than once"):
        _run(_target(param_columns={"min_score": "min_score", "max_px": "min_score"}))


def test_text_column_for_a_parameter_is_refused(plant):
    plant.table()
    with pytest.raises(Invalid, match="numeric"):
        _run(_target(param_columns={"min_score": "label"}))


def test_numeric_column_for_sku_label_is_refused(plant):
    plant.table()
    with pytest.raises(Invalid, match="text"):
        _run(_target(param_columns={}, sku_col="max_px"), sku="X")


@pytest.mark.parametrize("bad", [None, 0, -1, True, "5"])
def test_datasource_none_zero_negative_refused_before_any_connection(monkeypatch, bad):
    def boom(_id):
        raise AssertionError("a connection was requested")
    monkeypatch.setattr(plant_write, "plant_conn", boom)
    t = _target(datasource_id=bad)
    with pytest.raises(Invalid, match="Data source id is required"):
        plant_write.execute(t, values={"min_score": 1}, sku=None, recipe=None)
    with pytest.raises(Invalid, match="Data source id is required"):
        plant_write.preview(t, values={"min_score": 1}, sku=None, recipe=None)
    with pytest.raises(Invalid, match="Data source id is required"):
        plant_write.list_tables(bad)
    with pytest.raises(Invalid, match="Data source id is required"):
        plant_write.list_columns(bad, "t")


@pytest.mark.parametrize("host", ["localhost", "LOCALHOST", "127.0.0.1", "::1", config.APP_DB_HOST])
def test_app_database_datasource_is_recognised(host):
    ds = {"host": host, "port": config.APP_DB_PORT, "database": config.APP_DB_NAME}
    assert plant_write._is_app_database(ds)
    assert plant_write._is_app_database({**ds, "database": config.APP_DB_NAME.upper()})


@pytest.mark.parametrize("ds", [
    {"host": "10.1.1.5", "port": config.APP_DB_PORT, "database": config.APP_DB_NAME},
    {"host": "localhost", "port": config.APP_DB_PORT + 1, "database": config.APP_DB_NAME},
    {"host": "localhost", "port": config.APP_DB_PORT, "database": "plant_a"},
])
def test_other_databases_are_not_the_app_database(ds):
    assert not plant_write._is_app_database(ds)


def test_app_database_datasource_is_refused_by_plant_conn(monkeypatch):
    monkeypatch.setattr(plant_write, "_datasource", lambda _id: {
        "host": "LOCALHOST", "port": config.APP_DB_PORT, "database": config.APP_DB_NAME})
    with pytest.raises(Invalid, match="portal's own database"):
        with plant_write.plant_conn(5):
            raise AssertionError("must not connect")


def test_unknown_datasource_is_refused_by_plant_conn(monkeypatch):
    monkeypatch.setattr(plant_write, "_datasource", lambda _id: None)
    with pytest.raises(Invalid, match="Unknown data source"):
        with plant_write.plant_conn(5):
            raise AssertionError("must not connect")


def test_preview_never_writes(plant):
    plant.table()
    before = plant.rows()
    out = plant_write.preview(_target(), values={"min_score": 92.5, "max_px": 9}, sku=None, recipe=None)
    assert plant.rows() == before
    assert out["matched"] == 1 and out["table"] == "recipe_cfg" and out["key_val"] == "7"
    assert out["changes"] == [{"column": "min_score", "old": 80.0, "new": 92.5}, {"column": "max_px", "old": 5, "new": 9}]


def test_preview_reports_a_key_that_matches_nothing(plant):
    plant.table()
    out = plant_write.preview(_target(key_val="999"), values={"min_score": 1, "max_px": 1}, sku=None, recipe=None)
    assert out["matched"] == 0 and [c["old"] for c in out["changes"]] == [None, None]


def test_missing_parameter_value_is_skipped_with_warning(plant):
    plant.table()
    _run(values={"min_score": 91})
    row = plant.rows()[0]
    assert float(row["min_score"]) == 91 and row["max_px"] == 5
    out = plant_write.preview(_target(), values={"min_score": 91}, sku=None, recipe=None)
    assert any("max_px" in w and "skipped" in w for w in out["warnings"])


def test_non_integer_value_for_integer_column_warns(plant):
    plant.table()
    out = plant_write.preview(_target(), values={"min_score": 1, "max_px": 4.5}, sku=None, recipe=None)
    assert any("max_px" in w and "whole number" in w for w in out["warnings"])


def test_nothing_to_write_is_refused(plant):
    plant.table()
    with pytest.raises(Invalid, match="Nothing to write"):
        _run(values={})
    with pytest.raises(Invalid, match="Nothing to write"):
        _run(_target(param_columns={}))


def test_read_only_role_gets_writefailed_and_nothing_changed(plant, twin_database):
    plant.table()
    role, pw = "dt_ro_" + twin_database[-6:], "ro-pw-" + twin_database[-6:]
    try:
        plant.admin.execute(f"CREATE ROLE \"{role}\" LOGIN PASSWORD '{pw}'")
    except psycopg.Error as e:
        pytest.skip(f"cannot create a role: {e}")
    try:
        plant.admin.execute(f'GRANT SELECT ON public.recipe_cfg TO "{role}"')
        before = plant.rows()
        plant.use(role, pw)
        with pytest.raises(WriteFailed, match="permission denied"):
            _run()
        assert plant.rows() == before
    finally:
        plant.use()
        plant.admin.execute(f'REVOKE ALL ON public.recipe_cfg FROM "{role}"')
        plant.admin.execute(f'DROP ROLE IF EXISTS "{role}"')


def test_unreachable_plant_is_writefailed(monkeypatch):
    from contextlib import contextmanager

    @contextmanager
    def down(_id):
        raise psycopg.OperationalError("connection refused\nsecond line")
        yield
    monkeypatch.setattr(plant_write, "plant_conn", down)
    with pytest.raises(WriteFailed) as e:
        plant_write.execute(_target(), values={"min_score": 1}, sku=None, recipe=None)
    assert str(e.value) == "connection refused"


def test_unusual_but_real_names_work(plant):
    plant.table("Recipe Cfg (copy)", cols={"id": "integer", "ค่า score": "double precision"}, rows=[{"id": 1, "ค่า score": 1.5}])
    t = _target(table_name="Recipe Cfg (copy)", key_val="1", param_columns={"min_score": "ค่า score"})
    assert "Recipe Cfg (copy)" in plant_write.list_tables(5)
    assert {"name": "ค่า score", "data_type": "double precision", "numeric": True} in plant_write.list_columns(5, "Recipe Cfg (copy)")
    _run(t, values={"min_score": 7.25})
    assert plant.rows("Recipe Cfg (copy)")[0]["ค่า score"] == 7.25


def test_list_tables_and_columns(plant):
    plant.table()
    assert "recipe_cfg" in plant_write.list_tables(5)
    cols = {c["name"]: c for c in plant_write.list_columns(5, "recipe_cfg")}
    assert cols["min_score"]["numeric"] and not cols["label"]["numeric"]
    with pytest.raises(Invalid, match="Unknown table"):
        plant_write.list_columns(5, "nope")


def test_a_database_that_looks_like_the_portals_own_is_refused_under_any_host_name(plant):
    """The host/port/name comparison cannot know every alias of this machine (LAN IP, host name),
    so the schema is checked too: the portal's own tables mean the portal's own database."""
    for name in ("datasources", "dashboard_panels", "mimic_layouts"):
        plant.table(name, cols={"id": "integer"}, rows=[])
    plant.table("recipe_cfg")
    with pytest.raises(Invalid, match="portal's own database"):
        plant_write.list_tables(5)
    with pytest.raises(Invalid, match="portal's own database"):
        plant_write.list_columns(5, "recipe_cfg")
    with pytest.raises(Invalid, match="portal's own database"):
        _run()
    with pytest.raises(Invalid, match="portal's own database"):
        plant_write.preview(_target(), values={"min_score": 1, "max_px": 1}, sku=None, recipe=None)
    assert float({r["id"]: r for r in plant.rows()}[7]["min_score"]) == 80  # untouched


def test_one_or_two_app_like_table_names_do_not_make_a_plant_look_like_the_portal(plant):
    plant.table("users", cols={"id": "integer"}, rows=[])
    plant.table("datasources", cols={"id": "integer"}, rows=[])
    plant.table()
    assert "recipe_cfg" in plant_write.list_tables(5)
    _run()
