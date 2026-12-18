"""Domain errors raised by the data layer; routers translate them to HTTP."""


class NotFound(LookupError):
    """The named line / device / sku / layout / result does not exist (404)."""


class Conflict(Exception):
    """Duplicate code, or a stale layout revision (409)."""


class Invalid(ValueError):
    """The request is well-formed but not acceptable (422)."""


class WriteFailed(Exception):
    """The plant database refused or could not complete a setup write (502). Nothing was changed."""

    status = 502
