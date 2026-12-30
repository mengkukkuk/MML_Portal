"""Schema-introspection endpoints — back the generic table data source.

Admins can bind a Live panel to any numeric column of any non-sensitive table.
These read-only endpoints expose the table/column catalogue and the live values
so the editor can build its pickers and each tile can poll.

Two kinds of route live here, and they treat `datasource_id` differently:

* **Catalogue** (`/tables`, `/columns`, `/values`) still honours an explicit
  `datasource_id`, because the panel editor legitimately browses a connection
  the operator has not selected. Omitting it now means *the first active source*
  rather than the app database — the config database has no plant tables to
  offer, so the old default could only ever produce an empty picker.
* **Data** (`/latest`, `/series`) honours an explicit `datasource_id` too, the same
  existence-only way the catalogue routes do — a symbol pinned to one plant has to
  keep reading it regardless of what else is in the header. Omitting it keeps the
  original point of the header: a dashboard becomes portable, fanning out over the
  selection so the same layout can be pointed at another plant without editing
  every panel.

Security: table/column names are SQL identifiers validated against an
information_schema allowlist in db.py, per connection, so a plant database's own
catalogue governs what may be read from it (sensitive tables are denylisted
there); filter values are always parameterized.
"""
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

import db
from auth import active_datasources, get_current_user
from licensing import require_valid_license
from sources import SourceReport

router = APIRouter(
    prefix="/api/schema",
    tags=["schema"],
    dependencies=[Depends(require_valid_license)],
)


# How wide one table symbol may be. A mimic table is read across a control
# room, not scrolled, and past about eight columns the figures are too narrow to
# resolve at that distance — so the ceiling is a legibility limit that happens to
# also bound the projection.
MAX_TABLE_COLUMNS = 8

# The widest /series window: a year, plus a day so "same date last year" fits.
MAX_SERIES_DAYS = 366
# Windows longer than this may be thinned per bucket (see get_series). A week is
# the old ceiling, so every window that already worked row for row still does.
SAMPLE_AFTER = timedelta(days=7)
# The most rows one /series answer may carry. A trend asks for its own budget
# under this; the ceiling only stops a hand-written URL from asking for a
# plant's whole history in one response.
MAX_SERIES_POINTS = 200_000


def _detail(e: Exception) -> str:
    """First line of an error — trims psycopg's multi-line connection messages."""
    text = str(e).strip()
    return text.splitlines()[0] if text else "Database error"


class TableOut(BaseModel):
    table: str
    label: str


class ColumnsOut(BaseModel):
    value_columns: list[str]
    # Numeric-array columns — one column carrying several related readings, e.g.
    # a measured value with its setpoint and limits. Defaulted so a client that
    # predates them is unaffected and kept out of `value_columns` because every
    # existing consumer of that list can only draw a scalar.
    array_value_columns: list[str] = []
    # Boolean columns — offerable as a value, reported as 0/1, but kept out of
    # `value_columns` so a consumer can tell a flag from a measurement. A gauge
    # scaled 0-100 and a warn/crit threshold both mean something different
    # against one, and only the editor that knows the kind can say so.
    bool_columns: list[str] = []
    ts_columns: list[str]
    datetime_columns: list[str] = []
    text_columns: list[str] = []
    filter_columns: list[str]
    # Short display token per column ('int8', 'float8', 'bool', 'float8[]'…),
    # for every column including the ones no list above claims. Defaulted, so a
    # picker built against the older shape simply renders no badge.
    column_types: dict[str, str] = {}


class LatestOut(BaseModel):
    # A reading is a number, a word, or a numeric-array column's bundle of
    # related readings (value/setpoint/limits — see db.py's
    # _NUMERIC_ARRAY_UDTS). Mimic symbols that print rather than plot — a
    # display box, an annunciator legend — bind to status columns that hold
    # 'RUN'/'FAULT', and typing this as `float` alone did not merely
    # inconvenience them: it made a text column a 500 rather than a rejection.
    # The list arm exists for the same reason: a Live panel bound to an array
    # reading (now offerable — see PanelEditorDialog's VALUE_KINDS) 500'd on
    # `/latest` otherwise, since Postgres hands the whole array back as this
    # row's value the same way it does on `/series`.
    #
    # `float` is listed first so lax coercion still resolves a Decimal to a
    # number. Under smart-union an actual `str` matches exactly and stays a
    # string, so a text column reading "12.5" is *not* quietly turned into a
    # float — the column's type decides, not the row's contents.
    value: float | str | list[float | None] | None = None
    ts: datetime | None = None
    datasource_id: int | None = None
    datasource_name: str | None = None


class LatestListOut(BaseModel):
    readings: list[LatestOut]
    sources: list[SourceReport]


class Point(BaseModel):
    ts: datetime
    # A point is one number, or the several a numeric-array column reports at
    # that instant. `float` stays first for the same reason it does on
    # `LatestOut.value` — lax coercion still resolves a Decimal to a number,
    # while a list matches only the list member. Not optional at the top level:
    # `plottable()` drops a NULL reading before it ever reaches this model.
    value: float | list[float | None]


class SeriesOut(BaseModel):
    points: list[Point]
    # Whether the row cap bit. A clipped week reads exactly like a complete one
    # on a chart, so the caller is told rather than left to infer it — the same
    # reason /api/reports/logs reports it.
    truncated: bool = False
    # Set when a long window was thinned to the lowest and highest reading per
    # this many seconds (see SAMPLE_AFTER below), so the chart can say it isn't
    # every row. Unset when the window's rows all fit.
    sampled_seconds: int | None = None
    datasource_id: int | None = None
    datasource_name: str | None = None


class SeriesListOut(BaseModel):
    series: list[SeriesOut]
    sources: list[SourceReport]


class RowsOut(BaseModel):
    # `columns` rides alongside the rows rather than being inferred from their
    # keys: a projection that hit only NULLs still has to draw its headers, and
    # dict key order is not something a renderer should be asked to trust.
    columns: list[str]
    rows: list[dict[str, Any]]
    datasource_id: int | None = None
    datasource_name: str | None = None


class RowsListOut(BaseModel):
    tables: list[RowsOut]
    sources: list[SourceReport]


def _catalogue_source(explicit: int | None, active: list[int | None]) -> int | None:
    """Which connection a catalogue route browses.

    An explicit id wins — the panel editor's connection dropdown is how an admin
    inspects a source before selecting it. Otherwise the first active source,
    because the app database holds configuration and would list no plant tables.
    """
    return explicit if explicit is not None else active[0]


@router.get("/tables", response_model=list[TableOut])
def list_tables(
    datasource_id: int | None = Query(None),
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
):
    """Base tables an admin may chart (sensitive tables excluded)."""
    try:
        return db.list_schema_tables(_catalogue_source(datasource_id, datasource_ids))
    except (ValueError, psycopg.Error) as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=_detail(e))


@router.get("/columns", response_model=ColumnsOut)
def list_columns(
    table: str = Query(..., min_length=1),
    datasource_id: int | None = Query(None),
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
):
    """Columns of a table, categorized into value / timestamp / filter."""
    try:
        return db.describe_table(table, _catalogue_source(datasource_id, datasource_ids))
    except (ValueError, psycopg.Error) as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=_detail(e))


@router.get("/values", response_model=list[str])
def list_values(
    table: str = Query(..., min_length=1),
    column: str = Query(..., min_length=1),
    limit: int = Query(500, ge=1, le=2000),
    datasource_id: int | None = Query(None),
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
):
    """Distinct values of a filter column — populates the per-series dropdown."""
    try:
        return db.distinct_column_values(
            table, column, limit, _catalogue_source(datasource_id, datasource_ids)
        )
    except (ValueError, psycopg.Error) as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=_detail(e))


@router.get("/latest", response_model=LatestListOut)
def get_latest(
    table: str = Query(..., min_length=1),
    value_col: str = Query(..., min_length=1),
    filter_col: str | None = Query(None),
    filter_val: str | None = Query(None),
    ts_col: str | None = Query(None),
    datasource_id: int | None = Query(None),
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
):
    """Newest matching row per selected source — polled by each tile.

    A bad table/column name is a 400 from every source at once, so it is
    reported as one: `fan_out` would otherwise reduce a genuine
    misconfiguration to N identical per-source warnings and a 200 with no rows.

    An explicit `datasource_id` bypasses the header selection entirely — a
    symbol pinned to one plant, same as `_catalogue_source` above.
    """
    targets = [datasource_id] if datasource_id is not None else datasource_ids
    readings, reports = db.fan_out_rows(
        targets,
        lambda ds: (
            [row] if (row := db.table_latest(
                table, value_col, filter_col, filter_val, ts_col, ds)) else []
        ),
        label="table latest",
    )
    if not readings:
        _raise_if_all_failed(reports)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error": "No matching row", "sources": reports},
        )
    return {"readings": readings, "sources": reports}


# --- /latest, batched --------------------------------------------------------
# The poll path. A Live tile reads one value per series and a Monitor drawing one
# per bound symbol, so each tick used to be N requests -- and the browser runs
# ~6 at a time, so a large drawing queued behind itself. One batch is one
# request, one fan-out, and one connection per source for every binding on it.

MAX_LATEST_BATCH = 200


class LatestSpecIn(BaseModel):
    table: str = Field(..., min_length=1)
    value_col: str = Field(..., min_length=1)
    filter_col: str | None = None
    # A filter value arrives as text on the GET route; JSON may carry a number.
    filter_val: str | int | float | None = None
    ts_col: str | None = None
    datasource_id: int | None = None


class LatestBatchIn(BaseModel):
    items: list[LatestSpecIn] = Field(..., max_length=MAX_LATEST_BATCH)


class LatestBatchItemOut(BaseModel):
    """One binding's answer, shaped like the GET route's response or error.

    `status` is what GET /latest would have returned for this binding alone:
    200 with `readings`, 404 when no source had a row, 400 when every source
    failed -- with `detail` carrying the same body that route raises, so the
    client can surface the identical per-source report.
    """
    status: int
    readings: list[LatestOut] = []
    sources: list[SourceReport] = []
    detail: Any = None


def _read_batched(specs, targets, read_many, label) -> list[list[tuple[dict[str, Any], Any]]]:
    """Read every spec from its own `targets`, each source once and all of them at the same time.

    `read_many(specs, datasource_id)` answers `(ok, result, error)` per spec. Returns, per spec,
    one `(source report, result)` for each of its sources; a source that failed has no result.
    """
    by_source: dict[int | None, list[int]] = {}
    for i, ids in enumerate(targets):
        for ds in ids:
            by_source.setdefault(ds, []).append(i)

    def read(ds: int | None) -> dict[int, tuple[bool, Any, str | None]]:
        idxs = by_source[ds]
        return dict(zip(idxs, read_many([specs[i] for i in idxs], ds)))

    reports = {
        r["datasource_id"]: r for r in db.fan_out(list(by_source), read, label=label)
    } if by_source else {}

    def answer(i: int, ds: int | None) -> tuple[dict[str, Any], Any]:
        report = reports[ds]
        ok, result, error = report["ok"], None, report["error"]
        if ok:
            # fan_out reduces a source-wide schema miss to an empty list.
            ok, result, error = (report["result"] or {}).get(i, (True, None, None))
        return {"datasource_id": ds, "datasource_name": report["datasource_name"],
                "ok": ok, "error": error}, result

    return [[answer(i, ds) for ds in ids] for i, ids in enumerate(targets)]


class LatestBatchOut(BaseModel):
    results: list[LatestBatchItemOut]


@router.post("/latest/batch", response_model=LatestBatchOut)
def get_latest_batch(
    body: LatestBatchIn,
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
):
    """GET /latest for many bindings at once, with per-binding results.

    Each item targets its own `datasource_id` when given (a pinned symbol), else
    the header selection -- exactly as the GET route decides. Items are grouped
    by source and every source is read once, concurrently, on one connection.
    """
    specs = [
        {
            "table": it.table, "value_col": it.value_col, "filter_col": it.filter_col,
            "filter_val": None if it.filter_val is None else str(it.filter_val),
            "ts_col": it.ts_col,
        }
        for it in body.items
    ]
    targets = [
        [it.datasource_id] if it.datasource_id is not None else list(datasource_ids)
        for it in body.items
    ]
    results: list[dict[str, Any]] = []
    for answers in _read_batched(specs, targets, db.table_latest_many, "table latest batch"):
        sources = [source for source, _row in answers]
        readings = [
            {**row, "datasource_id": source["datasource_id"], "datasource_name": source["datasource_name"]}
            for source, row in answers if row
        ]
        if readings:
            results.append({"status": 200, "readings": readings, "sources": sources})
        elif sources and all(not s["ok"] for s in sources):
            results.append({"status": 400, "sources": sources,
                            "detail": {"error": sources[0]["error"], "sources": sources}})
        else:
            results.append({"status": 404, "sources": sources,
                            "detail": {"error": "No matching row", "sources": sources}})
    return {"results": results}


@router.get("/series", response_model=SeriesListOut)
def get_series(
    table: str = Query(..., min_length=1),
    value_col: str = Query(..., min_length=1),
    ts_col: str = Query(..., min_length=1),
    filter_col: str | None = Query(None),
    filter_val: str | None = Query(None),
    minutes: int = Query(15, ge=1, le=MAX_SERIES_DAYS * 1440),
    limit: int = Query(5000, ge=1, le=MAX_SERIES_POINTS),
    whole: bool = False,
    step: int | None = None,
    datasource_id: int | None = Query(None),
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
    start: datetime | None = None,
    end: datetime | None = None,
):
    """One time-series window per source — seeds real history on load.

    Paired timezone-aware start/end bounds override minutes (at most a year).

    Non-numeric readings are dropped rather than 400ing the request. A text
    column has no trend to draw, but it is a legitimate binding for a symbol
    that prints words, and those symbols share this seed path with the ones that
    plot. Answering "no points" lets the caller fall through to its existing
    empty-window fallback and read the latest row, where a rejection here would
    have to be special-cased by every caller instead.

    An explicit `datasource_id` bypasses the header selection entirely, same as
    `/latest` above.

    `limit` bounds the newest N rows per source. The window is selectable up to
    a year and this query has no natural ceiling, so an unlucky binding could
    otherwise stream a plant's entire history into a chart.

    Past SAMPLE_AFTER, a window holding more than `limit` rows is thinned to the
    lowest and highest reading per bucket, the bucket sized to the span the data
    actually occupies (db.series_step) — a year then draws a year, spikes
    included, rather than the newest `limit` rows of it. A window whose rows
    already fit, and every short window, is returned row for row.

    `whole` asks for the whole window at any length: a window of any span whose
    rows exceed `limit` is thinned the same way instead of clipped to its newest
    rows, so the answer always covers the period asked for and is never
    `truncated`. The report trend reads this way — the window it is shown is the
    window it plots — and zooms in by asking again for the slice on screen, which
    then fits row for row.

    `step` asks for a bucket size in seconds — the chart's resolution tier, from
    its pixel width. Buckets sit on the epoch, so one step over one stretch of
    time always gives the same points, whichever range they were asked inside:
    a zoom that crosses no tier changes nothing on screen. The step is raised
    only if the rows would not fit under `limit`, and dropped when the rows are
    no denser than one per bucket (`sampled_seconds` is then null).
    """
    if step is not None and step < 1:
        raise HTTPException(422, "step must be at least one second")
    if (start is None) != (end is None):
        raise HTTPException(422, "Provide both start and end")
    if start is not None:
        if start.utcoffset() is None or end.utcoffset() is None:
            raise HTTPException(422, "Start and end must include a timezone offset")
        if not timedelta(0) < end - start <= timedelta(days=MAX_SERIES_DAYS):
            raise HTTPException(
                422, f"Range must be greater than zero and at most {MAX_SERIES_DAYS} days")

    window = (end - start) if start is not None else timedelta(minutes=minutes)
    thin = whole or step is not None or window > SAMPLE_AFTER

    def number(v):
        return isinstance(v, (int, float, Decimal)) and not isinstance(v, bool)

    def scalar(v):
        # A boolean is a reading here, drawn as a 0/1 step line. `/latest`
        # already reports one as 1.0 (pydantic resolves bool against the float
        # member of LatestOut.value), so excluding it here made the two
        # endpoints disagree about the same column: a live number beside a
        # permanently empty chart.
        return number(v) or isinstance(v, bool)

    def plottable(v):
        # A numeric array is plottable too: it is several readings taken at one
        # instant, and the caller decides what each slot means. NULL slots ride
        # through as gaps — a missing limit should break that one band, not
        # discard the measured value recorded beside it.
        #
        # Elements are held to `number`, not the widened `scalar`: a boolean[]
        # is not a numeric array (no _bool in _NUMERIC_ARRAY_UDTS, so no picker
        # offers one), and admitting bool at the top level must not sweep it in
        # by accident.
        if isinstance(v, list):
            return bool(v) and all(e is None or number(e) for e in v)
        return scalar(v)

    def point_value(v):
        # Booleans become 0/1 at the edge rather than in SQL or db.py.
        # `table_latest` short-circuits to the in-memory tag buffer and never
        # reaches SQL, so a `::int` cast there would reintroduce the very
        # disagreement above; and db.table_series is shared with /rows, which
        # renders true/false in the mimic table symbol on purpose.
        return int(v) if isinstance(v, bool) else v

    def one(ds):
        # One row beyond the cap, then trimmed: asking for exactly `limit` makes
        # "clipped" and "happened to return a full page" the same answer, and a
        # complete window would then tell the reader to shorten it.
        bounds = {"start": start, "end": end} if start is not None else {}
        # Sized per source: each plant's table holds a different span of data.
        sample_seconds = db.series_step(
            table, value_col, filter_col, filter_val, ts_col, minutes, ds,
            limit=limit, step=step, **bounds) if thin else None
        rows = db.table_series(table, value_col, filter_col, filter_val, ts_col,
                               minutes, ds, limit=limit + 1, sample_seconds=sample_seconds,
                               **bounds)
        truncated = len(rows) > limit
        if truncated:
            rows = rows[-limit:]
        return [{
            "points": [{"ts": r["ts"], "value": point_value(r["value"])}
                       for r in rows if plottable(r["value"])],
            "truncated": truncated,
            "sampled_seconds": sample_seconds,
        }]

    targets = [datasource_id] if datasource_id is not None else datasource_ids
    series, reports = db.fan_out_rows(targets, one, label="table series")
    if not series:
        _raise_if_all_failed(reports)
    return {"series": series, "sources": reports}


@router.get("/rows", response_model=RowsListOut)
def get_rows(
    table: str = Query(..., min_length=1),
    cols: str = Query(..., min_length=1, description="Comma-separated column names"),
    filter_col: str | None = Query(None),
    filter_val: str | None = Query(None),
    ts_col: str | None = Query(None),
    limit: int = Query(10, ge=1, le=200),
    datasource_id: int | None = Query(None),
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
):
    """The newest `limit` rows, projected onto `cols` — backs the table symbol.

    `cols` is a comma-separated list rather than a repeated query parameter so a
    binding is one readable URL, and it is de-duplicated before it reaches SQL:
    the same column twice would collapse into one dict key anyway, and silently
    returning fewer columns than were asked for is the sort of thing an admin
    discovers in production.

    An explicit `datasource_id` bypasses the header selection entirely, same as
    `/latest` and `/series` above.
    """
    wanted = list(dict.fromkeys(c.strip() for c in cols.split(",") if c.strip()))
    if not wanted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="No columns requested"
        )
    if len(wanted) > MAX_TABLE_COLUMNS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"At most {MAX_TABLE_COLUMNS} columns",
        )

    def one(ds):
        rows = db.table_rows(table, wanted, filter_col, filter_val, ts_col, limit, ds)
        return [{"columns": wanted, "rows": rows}]

    targets = [datasource_id] if datasource_id is not None else datasource_ids
    tables, reports = db.fan_out_rows(targets, one, label="table rows")
    if not tables:
        _raise_if_all_failed(reports)
    return {"tables": tables, "sources": reports}


# --- /rows, batched ----------------------------------------------------------
# The twin's Live stations page shows a machine card per machine of every plant.
# Same bargain as /latest/batch: one request, one connection per source.

MAX_ROWS_BATCH = 100


class RowsSpecIn(BaseModel):
    table: str = Field(..., min_length=1)
    cols: list[str] = Field(..., min_length=1, max_length=MAX_TABLE_COLUMNS)
    filter_col: str | None = None
    filter_val: str | int | float | None = None
    ts_col: str | None = None
    limit: int = Field(1, ge=1, le=200)
    datasource_id: int | None = None


class RowsBatchIn(BaseModel):
    items: list[RowsSpecIn] = Field(..., max_length=MAX_ROWS_BATCH)


class RowsBatchItemOut(BaseModel):
    """`status` is what GET /rows would have returned for this item alone."""
    status: int
    tables: list[RowsOut] = []
    sources: list[SourceReport] = []
    detail: Any = None


class RowsBatchOut(BaseModel):
    results: list[RowsBatchItemOut]


@router.post("/rows/batch", response_model=RowsBatchOut)
def get_rows_batch(
    body: RowsBatchIn,
    _user: dict = Depends(get_current_user),
    datasource_ids: list[int | None] = Depends(active_datasources),
):
    """GET /rows for many tables at once, with per-item results."""
    specs = [
        {
            "table": it.table, "columns": list(dict.fromkeys(it.cols)), "filter_col": it.filter_col,
            "filter_val": None if it.filter_val is None else str(it.filter_val),
            "ts_col": it.ts_col, "limit": it.limit,
        }
        for it in body.items
    ]
    targets = [
        [it.datasource_id] if it.datasource_id is not None else list(datasource_ids)
        for it in body.items
    ]
    results: list[dict[str, Any]] = []
    for spec, answers in zip(specs, _read_batched(specs, targets, db.table_rows_many, "table rows batch")):
        sources = [source for source, _rows in answers]
        if sources and all(not s["ok"] for s in sources):
            results.append({"status": 400, "sources": sources,
                            "detail": {"error": sources[0]["error"], "sources": sources}})
            continue
        tables = [
            {"columns": spec["columns"], "rows": rows or [],
             "datasource_id": source["datasource_id"], "datasource_name": source["datasource_name"]}
            for source, rows in answers if source["ok"]
        ]
        results.append({"status": 200, "tables": tables, "sources": sources})
    return {"results": results}


def _raise_if_all_failed(reports: list[dict]) -> None:
    """Surface a misconfigured panel as a 400 instead of a silent empty chart.

    Only when *every* source failed: one plant missing the table while another
    has it is a partial result the tile should render, not an error.

    The per-source `reports` ride along in `detail` rather than being reduced
    to `reports[0]["error"]` alone: "every source failed" is indistinguishable
    from "one source is down" only if the caller can still see *which* source
    and why, and this is the one path where that would otherwise be lost —
    every other response shape carries `sources` alongside its data.
    """
    if reports and all(not r["ok"] for r in reports):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": reports[0]["error"], "sources": reports},
        )
