"""Analysis router: question flow against fake db + fake tobacco-ext-sync client, and the client itself."""
import io
import json
import logging
import urllib.error
import uuid
from datetime import datetime, timedelta, timezone

import psycopg
import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError

import analysis
import config
import db
import tobacco_client
from auth import get_current_user
from licensing import require_valid_license

USER = {"id": 7, "role": "operator"}
OTHER = {"id": 8, "role": "operator"}
ADMIN = {"id": 1, "role": "admin"}
TOKEN = "svc-token-" + "x" * 30
ANSWERED = {"status": "answered", "answer": "  Temp 1 is stable. ", "key_numbers": [{"label": "Temp 1", "value": 498}],
            "recommendations": ["watch it"], "follow_up_questions": ["why?"], "data_used": ["overview"],
            "ai": {"model": "llama3.2"}, "question_uuid": "x"}
FAILED = {"status": "failed", "answer": None, "error": {"code": "ai_unavailable", "message": "timeout"}}
RUNNING = {"status": "running", "poll_url": "/questions/x", "question_uuid": "x"}


class FakeDb:
    """In-memory analysis_question table behind the db.* functions the router uses."""

    def __init__(self):
        self.rows: dict[str, dict] = {}

    def install(self, monkeypatch):
        for name in ("get_analysis_question", "insert_analysis_question", "finish_analysis_question",
                     "count_pending_analysis_questions", "list_analysis_questions"):
            monkeypatch.setattr(db, name, getattr(self, name))

    def get_analysis_question(self, qid):
        return dict(self.rows[qid]) if qid in self.rows else None

    def insert_analysis_question(self, qid, question, audience, wait_seconds, user_id):
        if qid in self.rows:
            return None
        self.rows[qid] = {"question_uuid": qid, "question": question, "answer": None, "audience": audience,
                          "wait_seconds": wait_seconds, "ask_at": datetime.now(timezone.utc), "answer_at": None,
                          "status": "pending", "error": None, "result": None, "asked_by": user_id}
        return dict(self.rows[qid])

    def finish_analysis_question(self, qid, status, answer=None, error=None, result=None):
        row = self.rows[qid]
        if row["status"] == "pending":
            row.update(status=status, answer=answer, error=error, result=result, answer_at=datetime.now(timezone.utc))
        return dict(row)

    def count_pending_analysis_questions(self, user_id, since):
        return sum(r["asked_by"] == user_id and r["status"] == "pending" and r["ask_at"] > since
                   for r in self.rows.values())

    def list_analysis_questions(self, user_id, limit, before):
        rows = [r for r in self.rows.values() if r["asked_by"] == user_id and (before is None or r["ask_at"] < before)]
        return [dict(r) for r in sorted(rows, key=lambda r: r["ask_at"], reverse=True)[:limit]]


class FakeService:
    def __init__(self, ask_reply=(200, ANSWERED), poll_replies=()):
        self.ask_reply, self.poll_replies, self.asked, self.polled = ask_reply, list(poll_replies), [], []

    def install(self, monkeypatch):
        monkeypatch.setattr(tobacco_client, "is_configured", lambda: True)
        monkeypatch.setattr(tobacco_client, "ask", self.ask)
        monkeypatch.setattr(tobacco_client, "poll", self.poll)

    def ask(self, qid, question, audience, wait):
        self.asked.append((qid, question, audience, wait))
        if isinstance(self.ask_reply, Exception):
            raise self.ask_reply
        return self.ask_reply

    def poll(self, qid, wait):
        self.polled.append((qid, wait))
        reply = self.poll_replies.pop(0) if len(self.poll_replies) > 1 else self.poll_replies[0]
        if isinstance(reply, Exception):
            raise reply
        return reply


@pytest.fixture
def fdb(monkeypatch):
    f = FakeDb()
    f.install(monkeypatch)
    return f


def service(monkeypatch, **kw):
    s = FakeService(**kw)
    s.install(monkeypatch)
    return s


def create(body, user=USER):
    response = Response()
    out = analysis.create_question(body, response, user)
    return out, response


def q(text="Temp 1 ผิดปกติไหม", **kw):
    return analysis.QuestionIn(question=text, **kw)


# ---- request validation --------------------------------------------------------------

def test_question_in_defaults_and_strips():
    b = analysis.QuestionIn(question="  hello  ")
    assert (b.question, b.audience, b.wait_seconds, b.question_uuid) == ("hello", "engineer", 5, None)


@pytest.mark.parametrize("kw", [{"question": ""}, {"question": "   "}, {"question": "x" * 2001},
                                {"question": "x", "audience": "Bad Audience"}, {"question": "x", "audience": "manager"}, {"question": "x", "wait_seconds": 9},
                                {"question": "x", "wait_seconds": -1}, {"question": "x", "question_uuid": "nope"}])
def test_invalid_question_bodies_are_rejected(kw):
    with pytest.raises(ValidationError):
        analysis.QuestionIn(**kw)


def test_question_at_the_limit_is_accepted():
    assert len(analysis.QuestionIn(question="ก" * 2000).question) == 2000


# ---- normalize_reply -----------------------------------------------------------------

def test_normalize_answered_and_succeeded():
    for status in ("answered", "succeeded"):
        n = analysis.normalize_reply({**ANSWERED, "status": status})
        assert n["status"] == "answered" and n["answer"] == "Temp 1 is stable." and n["error"] is None
        assert n["result"]["key_numbers"][0]["value"] == 498 and n["result"]["ai"] == {"model": "llama3.2"}


def test_normalize_failed_pending_and_odd_shapes():
    n = analysis.normalize_reply(FAILED)
    assert n["status"] == "failed" and n["error"] == {"code": "ai_unavailable", "message": "timeout"}
    assert analysis.normalize_reply(RUNNING)["status"] == "pending"
    assert analysis.normalize_reply({})["status"] == "pending"
    assert analysis.normalize_reply({"status": "failed"})["error"]["code"] == "failed"
    empty = analysis.normalize_reply({"status": "succeeded", "answer": "  "})
    assert empty["status"] == "failed" and empty["error"]["code"] == "empty_answer"
    odd = analysis.normalize_reply({"status": "answered", "answer": "a", "key_numbers": None, "ai": "x"})
    assert odd["result"]["key_numbers"] == [] and odd["result"]["ai"] is None


# ---- POST /questions -----------------------------------------------------------------

def test_answered_immediately_is_stored_and_returns_201_with_location(fdb, monkeypatch):
    svc = service(monkeypatch)
    qid = str(uuid.uuid4())
    out, response = create(q(question_uuid=uuid.UUID(qid), audience="executive", wait_seconds=3))
    assert out["status"] == "answered" and out["answer"] == "Temp 1 is stable." and out["question_uuid"] == qid
    assert out["answer_at"] is not None and "asked_by" not in out
    assert response.headers["Location"] == f"/api/analysis/questions/{qid}"
    assert svc.asked == [(qid, "Temp 1 ผิดปกติไหม", "executive", 3)]      # the same uuid goes to the service
    assert fdb.rows[qid]["asked_by"] == USER["id"] and fdb.rows[qid]["result"]["recommendations"] == ["watch it"]


def test_uuid_is_generated_when_missing(fdb, monkeypatch):
    service(monkeypatch)
    out, _ = create(q())
    assert str(uuid.UUID(out["question_uuid"])) == out["question_uuid"] and out["question_uuid"] in fdb.rows


def test_slow_question_stays_pending(fdb, monkeypatch):
    service(monkeypatch, ask_reply=(202, RUNNING))
    out, _ = create(q())
    assert out["status"] == "pending" and out["answer"] is None and out["answer_at"] is None


def test_immediate_failure_is_stored_as_failed(fdb, monkeypatch):
    service(monkeypatch, ask_reply=(200, FAILED))
    out, _ = create(q())
    assert out["status"] == "failed" and out["error"]["code"] == "ai_unavailable"


def test_retry_with_the_same_uuid_returns_the_row_without_asking_again(fdb, monkeypatch):
    svc = service(monkeypatch)
    qid = uuid.uuid4()
    first, _ = create(q(question_uuid=qid))
    again, response = create(q(question_uuid=qid))
    assert again["question_uuid"] == first["question_uuid"] and response.status_code == 200
    assert len(svc.asked) == 1


def test_retry_of_a_pending_question_asks_the_service_again(fdb, monkeypatch):
    svc = service(monkeypatch, ask_reply=(202, RUNNING))
    qid = uuid.uuid4()
    create(q(question_uuid=qid))
    svc.ask_reply = (200, ANSWERED)                              # the retry finds the answer ready
    again, response = create(q(question_uuid=qid))
    assert response.status_code == 200 and again["status"] == "answered"
    assert [a[0] for a in svc.asked] == [str(qid)] * 2


def test_failed_retry_of_a_pending_question_keeps_it_pending(fdb, monkeypatch):
    svc = service(monkeypatch, ask_reply=(202, RUNNING))
    qid = uuid.uuid4()
    create(q(question_uuid=qid))
    svc.ask_reply = tobacco_client.TobaccoSyncError(None, "unreachable", "the analysis service cannot be reached")
    with pytest.raises(HTTPException) as e:
        create(q(question_uuid=qid))
    assert e.value.status_code == 502 and fdb.rows[str(qid)]["status"] == "pending"


def test_ai_block_keeps_only_scalar_values():
    n = analysis.normalize_reply({**ANSWERED, "ai": {"model": "llama3.2", "tokens": 12, "raw": {"x": 1}, "t": [1]}})
    assert n["result"]["ai"] == {"model": "llama3.2", "tokens": 12}


def test_same_uuid_with_another_question_or_another_user_is_409(fdb, monkeypatch):
    service(monkeypatch)
    qid = uuid.uuid4()
    create(q(question_uuid=qid))
    for body, user in ((q("another question", question_uuid=qid), USER), (q(question_uuid=qid), OTHER)):
        with pytest.raises(HTTPException) as e:
            create(body, user)
        assert e.value.status_code == 409


def test_too_many_pending_questions_is_429(fdb, monkeypatch):
    svc = service(monkeypatch, ask_reply=(202, RUNNING))
    for _ in range(analysis.MAX_PENDING_PER_USER):
        create(q())
    with pytest.raises(HTTPException) as e:
        create(q())
    assert e.value.status_code == 429 and len(svc.asked) == analysis.MAX_PENDING_PER_USER
    create(q(), OTHER)                                           # the cap is per user


def test_abandoned_pending_questions_do_not_count(fdb, monkeypatch):
    service(monkeypatch, ask_reply=(202, RUNNING))
    for _ in range(analysis.MAX_PENDING_PER_USER):
        create(q())
    for row in fdb.rows.values():
        row["ask_at"] -= analysis.PENDING_WINDOW + timedelta(minutes=1)
    create(q())


def test_not_configured_is_409_and_nothing_is_stored(fdb, monkeypatch):
    monkeypatch.setattr(tobacco_client, "is_configured", lambda: False)
    with pytest.raises(HTTPException) as e:
        create(q())
    assert e.value.status_code == 409 and fdb.rows == {}


@pytest.mark.parametrize("err,http,code", [
    (tobacco_client.TobaccoSyncError(None, "unreachable", "the analysis service cannot be reached"), 502, "unreachable"),
    (tobacco_client.TobaccoSyncError(401, "unauthorized", "missing or invalid token"), 502, "service_rejected"),
    (tobacco_client.TobaccoSyncError(403, "forbidden_ip", "this address is not allowed"), 502, "service_rejected"),
    (tobacco_client.TobaccoSyncError(429, "busy", "busy"), 429, "busy"),
    (tobacco_client.TobaccoSyncError(502, "upstream_error", "Tobacco API down"), 502, "upstream_error")])
def test_service_errors_mark_the_question_failed(fdb, monkeypatch, err, http, code):
    service(monkeypatch, ask_reply=err)
    with pytest.raises(HTTPException) as e:
        create(q())
    assert e.value.status_code == http
    (row,) = fdb.rows.values()
    assert row["status"] == "failed" and row["error"]["code"] == code


# ---- GET /questions/{uuid} -----------------------------------------------------------

def pending(fdb, monkeypatch, polls, user=USER):
    svc = service(monkeypatch, ask_reply=(202, RUNNING), poll_replies=polls)
    out, _ = create(q(), user)
    return out["question_uuid"], svc


def test_poll_pending_then_answered(fdb, monkeypatch):
    qid, svc = pending(fdb, monkeypatch, [(202, RUNNING), (200, ANSWERED)])
    assert analysis.get_question(qid, 8, USER)["status"] == "pending"
    out = analysis.get_question(qid, 8, USER)
    assert out["status"] == "answered" and out["answer"] == "Temp 1 is stable." and out["answer_at"]
    assert svc.polled == [(qid, 8), (qid, 8)]
    again = analysis.get_question(qid, 8, USER)                  # final rows are served without the service
    assert again["answer"] == "Temp 1 is stable." and len(svc.polled) == 2


def test_poll_failed_reply_keeps_the_error(fdb, monkeypatch):
    qid, _ = pending(fdb, monkeypatch, [(200, FAILED)])
    out = analysis.get_question(qid, 0, USER)
    assert out["status"] == "failed" and out["error"]["code"] == "ai_unavailable"


def test_only_the_owner_or_an_admin_can_read_a_question(fdb, monkeypatch):
    qid, _ = pending(fdb, monkeypatch, [(200, ANSWERED)])
    with pytest.raises(HTTPException) as e:
        analysis.get_question(qid, 0, OTHER)
    assert e.value.status_code == 404
    assert analysis.get_question(qid, 0, ADMIN)["question_uuid"] == qid
    for bad in ("not-a-uuid", str(uuid.uuid4())):
        with pytest.raises(HTTPException) as e:
            analysis.get_question(bad, 0, USER)
        assert e.value.status_code == 404


def test_poll_when_the_service_lost_the_question(fdb, monkeypatch):
    err = tobacco_client.TobaccoSyncError(404, "unknown_question", "unknown question")
    qid, _ = pending(fdb, monkeypatch, [err])
    out = analysis.get_question(qid, 0, USER)
    assert out["status"] == "failed" and out["error"]["code"] == "service_lost"


def test_poll_outage_is_502_and_the_question_stays_pending(fdb, monkeypatch):
    err = tobacco_client.TobaccoSyncError(None, "unreachable", "the analysis service cannot be reached")
    qid, _ = pending(fdb, monkeypatch, [err])
    with pytest.raises(HTTPException) as e:
        analysis.get_question(qid, 0, USER)
    assert e.value.status_code == 502 and fdb.rows[qid]["status"] == "pending"


def test_a_question_pending_too_long_expires_without_calling_the_service(fdb, monkeypatch):
    qid, svc = pending(fdb, monkeypatch, [(202, RUNNING)])
    fdb.rows[qid]["ask_at"] -= analysis.PENDING_WINDOW + timedelta(minutes=1)
    out = analysis.get_question(qid, 8, USER)
    assert out["status"] == "failed" and out["error"]["code"] == "expired" and svc.polled == []


# ---- GET /questions ------------------------------------------------------------------

def test_history_is_own_newest_first_with_a_cursor(fdb, monkeypatch):
    service(monkeypatch)
    ids = [create(q(f"question {i}"))[0]["question_uuid"] for i in range(3)]
    create(q("someone else's"), OTHER)
    for i, qid in enumerate(ids):                                 # distinct, increasing ask_at
        fdb.rows[qid]["ask_at"] = datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(minutes=i)
    page = analysis.list_questions(2, None, USER)
    assert [i["question"] for i in page["items"]] == ["question 2", "question 1"]
    assert page["next_before"] == fdb.rows[ids[1]]["ask_at"]
    rest = analysis.list_questions(2, page["next_before"], USER)
    assert [i["question"] for i in rest["items"]] == ["question 0"] and rest["next_before"] is None


# ---- GET /overview -------------------------------------------------------------------

def test_overview_needs_a_configured_datasource(monkeypatch):
    monkeypatch.setattr(config, "ANALYSIS_DATASOURCE_ID", None)
    with pytest.raises(HTTPException) as e:
        analysis.overview(USER)
    assert e.value.status_code == 409


def test_overview_reads_the_configured_datasource(monkeypatch):
    monkeypatch.setattr(config, "ANALYSIS_DATASOURCE_ID", 4)
    monkeypatch.setattr(db, "read_tobacco_overview", lambda ds: {"brief": [{"line": "L1"}], "missing": [], "ds": ds})
    out = analysis.overview(USER)
    assert out["datasource_id"] == 4 and out["brief"] == [{"line": "L1"}] and out["ds"] == 4


@pytest.mark.parametrize("exc,http", [(psycopg.OperationalError("db down\nmore"), 503), (ValueError("unknown"), 409),
                                      (psycopg.errors.UndefinedColumn("no such column"), 400)])
def test_overview_error_mapping(monkeypatch, exc, http):
    monkeypatch.setattr(config, "ANALYSIS_DATASOURCE_ID", 4)

    def boom(ds):
        raise exc
    monkeypatch.setattr(db, "read_tobacco_overview", boom)
    with pytest.raises(HTTPException) as e:
        analysis.overview(USER)
    assert e.value.status_code == http


# ---- security wiring -----------------------------------------------------------------

def test_every_route_needs_a_signed_in_user_and_a_valid_license():
    assert any(d.dependency is require_valid_license for d in analysis.router.dependencies)
    assert analysis.router.routes
    for route in analysis.router.routes:
        calls = {d.call for d in route.dependant.dependencies}
        assert get_current_user in calls, route.path


# ---- tobacco_client ------------------------------------------------------------------

class FakeHttpResp:
    def __init__(self, status, body):
        self.status, self._raw = status, json.dumps(body).encode()

    def read(self, n=-1):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setattr(config, "TOBACCO_SYNC_URL", "http://svc.example:8099")
    monkeypatch.setattr(config, "TOBACCO_SYNC_TOKEN", TOKEN)
    monkeypatch.setattr(config, "TOBACCO_SYNC_TIMEOUT", 10)


def http_error(code, body):
    return urllib.error.HTTPError("http://x", code, "err", {}, io.BytesIO(json.dumps(body).encode()))


def test_client_sends_the_token_and_the_uuid(monkeypatch, configured):
    seen = {}

    def fake_urlopen(req, timeout=None):
        seen.update(url=req.full_url, method=req.get_method(), auth=req.get_header("Authorization"),
                    body=json.loads(req.data) if req.data else None, timeout=timeout)
        return FakeHttpResp(202, {"status": "queued"})
    monkeypatch.setattr(tobacco_client.urllib.request, "urlopen", fake_urlopen)
    qid = str(uuid.uuid4())
    assert tobacco_client.ask(qid, "hello", "engineer", 5) == (202, {"status": "queued"})
    assert seen["url"] == "http://svc.example:8099/ask" and seen["auth"] == f"Bearer {TOKEN}"
    assert seen["body"] == {"question": "hello", "audience": "engineer", "wait_seconds": 5, "question_uuid": qid}
    assert seen["timeout"] == 15                                  # base timeout + the wait
    tobacco_client.poll(qid, 8)
    assert seen["url"] == f"http://svc.example:8099/questions/{qid}?wait_seconds=8" and seen["method"] == "GET"


def test_client_maps_service_errors(monkeypatch, configured):
    def fake_urlopen(req, timeout=None):
        raise http_error(409, {"error": {"code": "uuid_conflict", "message": "already used"}})
    monkeypatch.setattr(tobacco_client.urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(tobacco_client.TobaccoSyncError) as e:
        tobacco_client.ask("u", "q", "engineer", 0)
    assert (e.value.http_status, e.value.code, e.value.message) == (409, "uuid_conflict", "already used")


def test_client_unreachable_and_garbage_replies(monkeypatch, configured, caplog):
    def refuse(req, timeout=None):
        raise urllib.error.URLError(f"refused for {TOKEN}")
    monkeypatch.setattr(tobacco_client.urllib.request, "urlopen", refuse)
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(tobacco_client.TobaccoSyncError) as e:
            tobacco_client.poll("u", 0)
    assert e.value.code == "unreachable" and TOKEN not in e.value.message

    class Garbage(FakeHttpResp):
        def __init__(self):
            self.status, self._raw = 200, b"<html>"
    monkeypatch.setattr(tobacco_client.urllib.request, "urlopen", lambda req, timeout=None: Garbage())
    with pytest.raises(tobacco_client.TobaccoSyncError) as e:
        tobacco_client.poll("u", 0)
    assert e.value.code == "bad_reply"
    monkeypatch.setattr(tobacco_client.urllib.request, "urlopen", lambda req, timeout=None: FakeHttpResp(200, [1]))
    with pytest.raises(tobacco_client.TobaccoSyncError):
        tobacco_client.poll("u", 0)


def test_client_requires_url_and_token(monkeypatch):
    monkeypatch.setattr(config, "TOBACCO_SYNC_URL", "")
    monkeypatch.setattr(config, "TOBACCO_SYNC_TOKEN", TOKEN)
    assert not tobacco_client.is_configured()
    with pytest.raises(tobacco_client.NotConfigured):
        tobacco_client.ask("u", "q", "engineer", 0)
    monkeypatch.setattr(config, "TOBACCO_SYNC_URL", "http://x")
    monkeypatch.setattr(config, "TOBACCO_SYNC_TOKEN", "")
    assert not tobacco_client.is_configured()
