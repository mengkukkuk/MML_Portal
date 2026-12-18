from fastapi import APIRouter, Depends

from .. import ddl
from . import admin, ingest, read

# One guard for the whole module: 503 until the digi_twin schema exists.
router = APIRouter(dependencies=[Depends(ddl.require_schema)])
router.include_router(ingest.router)
router.include_router(read.router)
router.include_router(admin.router)
