"""Analysis page: questions sent to tobacco-ext-sync, and the tobacco_ext tables they are about.

analysis_question lives in the app database; the tobacco_ext tables are read from one saved
datasource. (This code was db.py before db/ was split by domain.)
"""

from datetime import datetime
from typing import Any

from psycopg import sql
from psycopg.types.json import Json

from . import pool as _pool
from . import tables as _tables

__all__ = [
    "init_analysis_question_table",
    "insert_analysis_question",
    "get_analysis_question",
    "finish_analysis_question",
    "list_analysis_questions",
    "count_pending_analysis_questions",
    "read_tobacco_overview",
]

# --- Analysis page (questions to tobacco-ext-sync + tobacco_ext reads) --------
# analysis_question lives in the app DB (one row per question_uuid; the service keeps its own
# copy of the same columns). The tobacco_ext tables are read from one datasource through
# _table_source_conn like every other plant read.
_ANALYSIS_Q_COLS = (
    "question_uuid::text AS question_uuid, question, answer, audience, wait_seconds, "
    "ask_at, answer_at, status, error, result, asked_by"
)


def init_analysis_question_table() -> None:
    """Create analysis_question. Must run after init_users_table (FK)."""
    with _pool.get_connection() as conn:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS analysis_question (
                question_uuid UUID PRIMARY KEY,
                question      TEXT NOT NULL,
                answer        TEXT,
                audience      TEXT NOT NULL DEFAULT 'engineer',
                wait_seconds  INTEGER NOT NULL DEFAULT 5,
                ask_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
                answer_at     TIMESTAMPTZ,
                status        TEXT NOT NULL DEFAULT 'pending',
                error         JSONB,
                result        JSONB,
                asked_by      INTEGER REFERENCES users(id) ON DELETE SET NULL
            )"""
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS analysis_question_user_idx "
            "ON analysis_question (asked_by, ask_at DESC)"
        )
        conn.commit()


def insert_analysis_question(
    question_uuid: str, question: str, audience: str, wait_seconds: int, user_id: int | None
) -> dict[str, Any] | None:
    """Create a pending question. None when the uuid already exists (a retry / race)."""
    with _pool.get_connection() as conn:
        row = conn.execute(
            f"""INSERT INTO analysis_question
                    (question_uuid, question, audience, wait_seconds, asked_by)
                VALUES (%s::uuid, %s, %s, %s, %s)
                ON CONFLICT (question_uuid) DO NOTHING
                RETURNING {_ANALYSIS_Q_COLS}""",
            (question_uuid, question, audience, wait_seconds, user_id),
        ).fetchone()
        conn.commit()
    return row


def get_analysis_question(question_uuid: str) -> dict[str, Any] | None:
    with _pool.get_connection() as conn:
        return conn.execute(
            f"SELECT {_ANALYSIS_Q_COLS} FROM analysis_question WHERE question_uuid = %s::uuid",
            (question_uuid,),
        ).fetchone()


def finish_analysis_question(
    question_uuid: str,
    status: str,
    answer: str | None = None,
    error: dict | None = None,
    result: dict | None = None,
) -> dict[str, Any] | None:
    """Record the final state (answered / failed). A question that is already final is left alone."""
    with _pool.get_connection() as conn:
        row = conn.execute(
            f"""UPDATE analysis_question
                   SET status = %s, answer = %s, error = %s, result = %s, answer_at = now()
                 WHERE question_uuid = %s::uuid AND status = 'pending'
             RETURNING {_ANALYSIS_Q_COLS}""",
            (status, answer, Json(error) if error is not None else None,
             Json(result) if result is not None else None, question_uuid),
        ).fetchone()
        conn.commit()
    return row if row is not None else get_analysis_question(question_uuid)


def list_analysis_questions(
    user_id: int, limit: int, before: datetime | None = None
) -> list[dict[str, Any]]:
    """The user's questions, newest first; ``before`` is the ask_at cursor of the previous page."""
    with _pool.get_connection() as conn:
        return conn.execute(
            f"""SELECT {_ANALYSIS_Q_COLS} FROM analysis_question
                 WHERE asked_by = %s AND (%s::timestamptz IS NULL OR ask_at < %s::timestamptz)
                 ORDER BY ask_at DESC LIMIT %s""",
            (user_id, before, before, limit),
        ).fetchall()


def count_pending_analysis_questions(user_id: int, since: datetime) -> int:
    """Questions of this user still waiting for an answer (older ones are treated as abandoned)."""
    with _pool.get_connection() as conn:
        row = conn.execute(
            """SELECT count(*) AS n FROM analysis_question
                WHERE asked_by = %s AND status = 'pending' AND ask_at > %s""",
            (user_id, since),
        ).fetchone()
    return int(row["n"])


# tobacco_ext table -> (columns, ORDER BY, row limit, DISTINCT ON columns)
_TOBACCO_BLOCKS: dict[str, tuple[str, str, str, int, str | None]] = {
    "brief": ("tobacco_exec_brief",
              "line, range_from, range_to, headline, summary, source, content, generated_at",
              "line, generated_at DESC", 5, "line"),
    "triage": ("tobacco_triage",
               "line, range_from, range_to, headline, source, content, generated_at",
               "line, generated_at DESC", 5, "line"),
    "root_causes": ("tobacco_root_cause",
                    "alarm_group_id, line, content, generated_at",
                    "generated_at DESC", 10, None),
    "kpis": ("tobacco_kpi",
             "line, metric, value, unit, range_from, range_to, ts, generated_at",
             "line, metric, ts DESC", 60, "line, metric"),
    "alarm_groups": ("tobacco_alarm_group",
                     "alarm_group_id, line, severity, message, devices, first_at, last_at, occurrences, "
                     "acknowledged, acknowledged_by, ai_analysis, generated_at",
                     "last_at DESC NULLS LAST", 20, None),
}


def read_tobacco_overview(datasource_id: int) -> dict[str, Any]:
    """Latest brief / triage per line, recent root causes, latest KPI per metric and alarm groups.

    Tables that do not exist in the datasource's schema are reported in ``missing`` and returned
    empty instead of failing the whole page. Raises like any plant read (ValueError for an
    unknown datasource, psycopg errors / PoolTimeout when it cannot be reached).
    """
    out: dict[str, Any] = {"missing": []}
    with _tables._table_source_conn(datasource_id) as (conn, schema):
        present = _tables._allowed_tables(conn, schema)
        for key, (table, cols, order, limit, distinct) in _TOBACCO_BLOCKS.items():
            if table not in present:
                out["missing"].append(table)
                out[key] = []
                continue
            query = sql.SQL("SELECT {distinct}{cols} FROM {tbl} ORDER BY {order} LIMIT {limit}").format(
                distinct=sql.SQL(f"DISTINCT ON ({distinct}) ") if distinct else sql.SQL(""),
                cols=sql.SQL(cols), tbl=sql.Identifier(schema, table),
                order=sql.SQL(order), limit=sql.Literal(limit))
            out[key] = conn.execute(query).fetchall()
    return out
