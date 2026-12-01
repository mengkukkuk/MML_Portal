"""Background check of whether any tag is in alarm, behind the sidebar's "!".

Every POLL_SECONDS a worker thread runs `db.alarm_no_sum` against each source
somebody could be looking at and caches the answer. GET /api/alarms/status reads
that cache, so the plant sees one query per source per tick however many
browsers are open.
"""
import asyncio
import logging
import threading
from collections.abc import Sequence
from time import monotonic

import db

logger = logging.getLogger("mml-api.alarms")

POLL_SECONDS = 5
#: A source that did not answer. `fan_out` warns on every failed call, so this is
#: also how often a powered-off plant reaches the service log.
RETRY_SECONDS = 60
#: A source with no variables_tag.alarm_no. That only changes with a migration.
NO_COLUMN_RETRY_SECONDS = 300

_lock = threading.Lock()
_sums: dict[int | None, int] = {}
_errors: dict[int | None, str] = {}
_retry_at: dict[int | None, float] = {}


def reset() -> None:
    """Forget everything checked so far."""
    with _lock:
        _sums.clear()
        _errors.clear()
        _retry_at.clear()


def _targets() -> list[int | None]:
    """Every explicitly selected source, plus the default one: that is what a
    user with no selection of their own reads (auth.resolve_active_datasources).
    """
    fallback = db.default_datasource()
    default_id = fallback["id"] if fallback else None
    return list(dict.fromkeys([*db.sampled_datasource_ids(), default_id]))


def refresh() -> None:
    """One check of every due source. Blocking; run it off the event loop."""
    wanted = _targets()
    now = monotonic()
    due = [i for i in wanted if _retry_at.get(i, 0.0) <= now]
    reports = db.fan_out(
        due, lambda ds: db.alarm_no_sum(datasource_id=ds), label="alarm status"
    ) if due else []

    with _lock:
        for cache in (_sums, _errors, _retry_at):
            for gone in set(cache) - set(wanted):
                del cache[gone]
        for report in reports:
            ds = report["datasource_id"]
            if not report["ok"]:
                # The last sum stays: a plant we cannot see has not cleared
                # its alarm.
                _errors[ds] = report["error"]
                _retry_at[ds] = monotonic() + RETRY_SECONDS
                continue
            _errors.pop(ds, None)
            if report["result"] is None:
                _sums.pop(ds, None)
                _retry_at[ds] = monotonic() + NO_COLUMN_RETRY_SECONDS
            else:
                _sums[ds] = report["result"]
                _retry_at.pop(ds, None)


def status_for(datasource_ids: Sequence[int | None]) -> dict:
    """The cached answer for these sources. One not yet checked reads as clear."""
    names = db.datasource_names(datasource_ids)
    with _lock:
        return {
            "active": any(_sums.get(i, 0) > 0 for i in datasource_ids),
            "sources": [
                {
                    "datasource_id": i,
                    "datasource_name": names.get(i),
                    "ok": i not in _errors,
                    "error": _errors.get(i),
                }
                for i in datasource_ids
            ],
        }


async def run_loop() -> None:
    """Call `refresh` on a worker thread every POLL_SECONDS, for the life of the app."""
    failing = False
    while True:
        try:
            await asyncio.to_thread(refresh)
            failing = False
        except Exception:
            # Usually the config database being away. Log the transition only.
            if not failing:
                logger.exception("Alarm status check failed - will keep retrying")
            failing = True
        await asyncio.sleep(POLL_SECONDS)
