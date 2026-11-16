"""Analysis page: tobacco_ext overview + questions answered by the tobacco-ext-sync service.

Reads (``GET /overview``) come from one fixed datasource (ANALYSIS_DATASOURCE_ID). Questions are
stored in ``analysis_question`` and forwarded to the service with the same ``question_uuid``;
the browser polls ``GET /questions/{uuid}`` with short long-polls (the service token and the
service address never reach the browser).
"""
import logging
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, TypeVar

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from psycopg_pool import PoolTimeout
from pydantic import BaseModel, Field, field_validator

import config
import db
import tobacco_client
from auth import get_current_user
from licensing import require_valid_license

logger = logging.getLogger("mml-api.analysis")
_T = TypeVar("_T")

router = APIRouter(
    prefix="/api/analysis",
    tags=["analysis"],
    dependencies=[Depends(require_valid_license)],
)

MAX_QUESTION_CHARS = 2000
MAX_WAIT = 8                       # the browser's request timeout is 10 s
MAX_PENDING_PER_USER = 3
PENDING_WINDOW = timedelta(minutes=15)   # a question pending for longer is treated as abandoned
ANSWER_FIELDS = ("key_numbers", "recommendations", "follow_up_questions", "data_used")


def _detail(e: Exception) -> str:
    text = str(e).strip()
    return text.splitlines()[0] if text else "Database error"


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Question not found")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _source_query(query: Callable[[], _T]) -> _T:
    try:
        return query()
    except (psycopg.OperationalError, PoolTimeout) as e:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=_detail(e)) from e
    except ValueError as e:                      # the configured datasource no longer exists
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="Analysis datasource was not found") from e
    except psycopg.Error as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=_detail(e)) from e


# --- Models ----------------------------------------------------------------------
class QuestionIn(BaseModel):
    question: str = Field(..., min_length=1, max_length=MAX_QUESTION_CHARS)
    audience: Literal["engineer", "executive"] = "engineer"      # the only values the Tobacco API accepts
    wait_seconds: int = Field(5, ge=0, le=MAX_WAIT)
    question_uuid: uuid.UUID | None = None

    @field_validator("question")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("question must not be blank")
        return v


class QuestionOut(BaseModel):
    question_uuid: str
    question: str
    answer: str | None = None
    audience: str
    wait_seconds: int
    ask_at: datetime
    answer_at: datetime | None = None
    status: str                               # pending | answered | failed
    error: dict[str, Any] | None = None
    result: dict[str, Any] | None = None


class QuestionListOut(BaseModel):
    items: list[QuestionOut]
    next_before: datetime | None = None


# --- Service reply -> question state -----------------------------------------------
def _scalar_fields(value: Any) -> dict[str, Any] | None:
    """Keep only short scalar entries of the service's ``ai`` block (model name and the like)."""
    if not isinstance(value, dict):
        return None
    return {str(k)[:64]: (v[:200] if isinstance(v, str) else v) for k, v in value.items()
            if isinstance(v, (str, int, float, bool))}


def normalize_reply(reply: dict) -> dict[str, Any]:
    """Map a service body to ``{status, answer, error, result}`` (status pending|answered|failed)."""
    svc_status = reply.get("status")
    if svc_status in ("answered", "succeeded"):
        answer = reply.get("answer")
        if not isinstance(answer, str) or not answer.strip():
            return {"status": "failed", "answer": None, "result": None,
                    "error": {"code": "empty_answer", "message": "The AI returned no answer."}}
        result = {f: reply.get(f) if isinstance(reply.get(f), list) else [] for f in ANSWER_FIELDS}
        result["ai"] = _scalar_fields(reply.get("ai"))
        return {"status": "answered", "answer": answer.strip(), "error": None, "result": result}
    if svc_status == "failed":
        err = reply.get("error") if isinstance(reply.get("error"), dict) else {}
        return {"status": "failed", "answer": None, "result": None,
                "error": {"code": str(err.get("code") or "failed"),
                          "message": str(err.get("message") or "The AI could not answer.")}}
    return {"status": "pending", "answer": None, "error": None, "result": None}


def _service_error(e: tobacco_client.TobaccoSyncError) -> tuple[int, dict[str, str]]:
    """(portal HTTP status, stored error) for a failed call to the service."""
    if e.http_status in (401, 403):
        return 502, {"code": "service_rejected", "message": "The analysis service rejected this portal's credentials."}
    if e.http_status == 429:
        return 429, {"code": "busy", "message": "The analysis service is busy, try again shortly."}
    return 502, {"code": e.code, "message": e.message}


def _apply(question_uuid: str, reply: dict) -> dict[str, Any] | None:
    """Store a final reply; None while the question is still pending."""
    state = normalize_reply(reply)
    if state["status"] == "pending":
        return None
    return db.finish_analysis_question(question_uuid, state["status"], state["answer"],
                                       state["error"], state["result"])


def _out(row: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in row.items() if k != "asked_by"}


def _parse_uuid(value: str) -> str:
    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise _not_found() from None


def _visible(row: dict[str, Any] | None, user: dict) -> bool:
    return row is not None and (row["asked_by"] == user["id"] or user.get("role") == "admin")


# --- Overview ----------------------------------------------------------------------
@router.get("/overview")
def overview(_user: dict = Depends(get_current_user)):
    ds_id = config.ANALYSIS_DATASOURCE_ID
    if ds_id is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="Analysis datasource is not configured")
    data = _source_query(lambda: db.read_tobacco_overview(ds_id))
    return {"datasource_id": ds_id, **data}


# --- Questions ---------------------------------------------------------------------
@router.post("/questions", response_model=QuestionOut, status_code=status.HTTP_201_CREATED)
def create_question(body: QuestionIn, response: Response, user: dict = Depends(get_current_user)):
    qid = str(body.question_uuid or uuid.uuid4())
    existing = db.get_analysis_question(qid)
    if existing is not None:                                   # idempotent retry
        if not _visible(existing, user) or existing["question"] != body.question:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                                detail="question_uuid is already used for another question")
        response.status_code = status.HTTP_200_OK
        if existing["status"] == "pending" and tobacco_client.is_configured():
            # The first relay may never have happened (crash between insert and ask); the
            # service is idempotent by question_uuid, so asking again is safe. A failed
            # attempt leaves the question pending instead of failing it.
            try:
                _, reply = tobacco_client.ask(qid, existing["question"], existing["audience"],
                                              body.wait_seconds)
            except tobacco_client.TobaccoSyncError as e:
                http_status, error = _service_error(e)
                raise HTTPException(status_code=http_status, detail=error["message"]) from e
            existing = _apply(qid, reply) or existing
        return _out(existing)
    if not tobacco_client.is_configured():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="Analysis service is not configured")
    if db.count_pending_analysis_questions(user["id"], _now() - PENDING_WINDOW) >= MAX_PENDING_PER_USER:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail="Too many questions are waiting for an answer, please wait for one to finish")
    row = db.insert_analysis_question(qid, body.question, body.audience, body.wait_seconds, user["id"])
    if row is None:                                            # lost a race with a duplicate request
        response.status_code = status.HTTP_200_OK
        return _out(db.get_analysis_question(qid))
    try:
        _, reply = tobacco_client.ask(qid, body.question, body.audience, body.wait_seconds)
    except tobacco_client.TobaccoSyncError as e:
        http_status, error = _service_error(e)
        db.finish_analysis_question(qid, "failed", error=error)
        raise HTTPException(status_code=http_status, detail=error["message"]) from e
    row = _apply(qid, reply) or row
    response.headers["Location"] = f"/api/analysis/questions/{qid}"
    return _out(row)


@router.get("/questions/{question_uuid}", response_model=QuestionOut)
def get_question(question_uuid: str,
                 wait_seconds: int = Query(MAX_WAIT, ge=0, le=MAX_WAIT),
                 user: dict = Depends(get_current_user)):
    qid = _parse_uuid(question_uuid)
    row = db.get_analysis_question(qid)
    if not _visible(row, user):
        raise _not_found()
    if row["status"] != "pending":
        return _out(row)
    if row["ask_at"] < _now() - PENDING_WINDOW:
        return _out(db.finish_analysis_question(
            qid, "failed", error={"code": "expired", "message": "No answer arrived in time."}))
    try:
        _, reply = tobacco_client.poll(qid, wait_seconds)
    except tobacco_client.TobaccoSyncError as e:
        if e.code == "unknown_question":                       # the service lost it (reinstalled?)
            return _out(db.finish_analysis_question(
                qid, "failed", error={"code": "service_lost", "message": "The analysis service no longer has this question."}))
        http_status, error = _service_error(e)
        raise HTTPException(status_code=http_status, detail=error["message"]) from e
    except tobacco_client.NotConfigured as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="Analysis service is not configured") from e
    return _out(_apply(qid, reply) or row)


@router.get("/questions", response_model=QuestionListOut)
def list_questions(limit: int = Query(20, ge=1, le=100),
                   before: datetime | None = None,
                   user: dict = Depends(get_current_user)):
    rows = db.list_analysis_questions(user["id"], limit, before)
    return {"items": [_out(r) for r in rows],
            "next_before": rows[-1]["ask_at"] if len(rows) == limit else None}
