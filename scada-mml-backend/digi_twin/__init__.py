"""Digital twin module: devices POST to the ingest API, results land in the ``digi_twin``
schema, the portal pages GET them back. See ``sch_digi_twin.sql`` and docs/CLAUDE.md.

``main.py`` touches this package in exactly two places: ``register(app)`` mounts the
routers and error handlers, and ``init()`` (a startup handler) applies the schema.
"""
import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from . import ddl, pool
from .errors import Conflict, Invalid, NotFound, WriteFailed
from .images import ImageError

logger = logging.getLogger("mml-api.digi_twin")


def register(app: FastAPI) -> None:
    from .routers import router  # imported here: it pulls in auth/licensing

    app.include_router(router)

    def _handler(status: int):
        async def handle(_request: Request, exc: Exception) -> JSONResponse:
            return JSONResponse(status_code=getattr(exc, "status", status), content={"detail": str(exc)})
        return handle

    app.add_exception_handler(NotFound, _handler(404))
    app.add_exception_handler(Conflict, _handler(409))
    app.add_exception_handler(Invalid, _handler(422))
    app.add_exception_handler(WriteFailed, _handler(502))
    app.add_exception_handler(ImageError, _handler(422))  # carries its own status


def init() -> bool:
    """Apply the schema. Never raises (see ddl.init_schema)."""
    return ddl.init_schema()


def shutdown() -> None:
    pool.close()
