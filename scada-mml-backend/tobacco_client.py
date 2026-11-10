"""Client for the tobacco-ext-sync question service (POST /ask, GET /questions/{uuid}).

The service token is read from config and only ever put in the Authorization header: it is
never logged, never returned, and never part of an error message. Stdlib urllib only (the
backend has no HTTP client dependency).
"""
import json
import logging
import urllib.error
import urllib.request

import config

logger = logging.getLogger("mml-api.tobacco")

MAX_REPLY_BYTES = 1_000_000


class NotConfigured(Exception):
    """TOBACCO_SYNC_URL / TOBACCO_SYNC_TOKEN are not set."""


class TobaccoSyncError(Exception):
    """The service could not be reached, or answered with an error.

    ``code`` is the service's error code (``unreachable`` / ``bad_reply`` when there was none);
    ``http_status`` is the status it answered with, or None.
    """

    def __init__(self, http_status: int | None, code: str, message: str):
        super().__init__(message)
        self.http_status, self.code, self.message = http_status, code, message


def is_configured() -> bool:
    return bool(config.TOBACCO_SYNC_URL and config.TOBACCO_SYNC_TOKEN)


def _call(method: str, path: str, body: dict | None, wait_seconds: int) -> tuple[int, dict]:
    if not is_configured():
        raise NotConfigured
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        config.TOBACCO_SYNC_URL + path, data=data, method=method,
        headers={"Authorization": f"Bearer {config.TOBACCO_SYNC_TOKEN}",
                 "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=config.TOBACCO_SYNC_TIMEOUT + wait_seconds) as resp:
            status, raw = resp.status, resp.read(MAX_REPLY_BYTES)
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read(MAX_REPLY_BYTES)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        reason = getattr(e, "reason", e)
        logger.warning("tobacco-ext-sync %s %s unreachable: %s", method, path.split("?")[0], reason)
        raise TobaccoSyncError(None, "unreachable", "the analysis service cannot be reached") from e
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise TobaccoSyncError(status, "bad_reply", "the analysis service sent an unreadable reply") from e
    if not isinstance(parsed, dict):
        raise TobaccoSyncError(status, "bad_reply", "the analysis service sent an unexpected reply")
    if status >= 400:
        err = parsed.get("error") if isinstance(parsed.get("error"), dict) else {}
        raise TobaccoSyncError(status, str(err.get("code") or "service_error"),
                               str(err.get("message") or f"the analysis service answered HTTP {status}"))
    return status, parsed


def ask(question_uuid: str, question: str, audience: str, wait_seconds: int) -> tuple[int, dict]:
    """Send a question. 200 = answered already, 202 = poll with :func:`poll`."""
    return _call("POST", "/ask", {"question": question, "audience": audience,
                                  "wait_seconds": wait_seconds, "question_uuid": question_uuid},
                 wait_seconds)


def poll(question_uuid: str, wait_seconds: int) -> tuple[int, dict]:
    """Long-poll a question. 202 = still running, 200 = final (answered or failed)."""
    return _call("GET", f"/questions/{question_uuid}?wait_seconds={int(wait_seconds)}", None, wait_seconds)
