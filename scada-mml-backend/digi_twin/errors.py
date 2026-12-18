"""Domain errors raised by the data layer; routers translate them to HTTP."""


class NotFound(LookupError):
    """The named line / device / sku / layout / result does not exist (404)."""


class Conflict(Exception):
    """Duplicate code, or a stale layout revision (409)."""


class Invalid(ValueError):
    """The request is well-formed but not acceptable (422)."""
