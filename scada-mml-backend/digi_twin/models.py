"""Request bodies for the digital-twin API."""
import ipaddress
import json
import math
import re
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, StrictStr, StringConstraints, field_validator,
)

from . import settings

CODE_PATTERN = r"^[A-Za-z0-9_.-]{1,64}$"
Code = Annotated[str, Field(pattern=CODE_PATTERN)]
DeviceType = Literal[
    "vision_station", "sensor", "conveyor", "loader", "unloader", "reject_bin", "oven", "other"
]
_HOST_RE = re.compile(r"^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FoldersIn(_Strict):
    """Camera image folders to ask for their newest picture."""
    folders: list[Annotated[str, Field(max_length=128)]] = Field(min_length=1, max_length=100)


def _utc(v: datetime | None) -> datetime | None:
    """Naive timestamps from a device are taken as UTC; absurd future ones rejected."""
    if v is None:
        return None
    if v.tzinfo is None:
        v = v.replace(tzinfo=timezone.utc)
    if v > datetime.now(timezone.utc) + timedelta(seconds=settings.MAX_FUTURE_SKEW_S):
        raise ValueError("timestamp is in the future")
    return v


def _host(v: str | None) -> str | None:
    if v is None or v == "":
        return None
    try:
        ipaddress.ip_address(v)
        return v
    except ValueError:
        pass
    if not _HOST_RE.match(v):
        raise ValueError("not an IP address or hostname")
    return v


# --- ingest (devices) -------------------------------------------------------
class FrameIn(_Strict):
    layer: str = Field("Station_Image", pattern=r"^[A-Za-z0-9_.-]{1,48}$")
    data_base64: str = Field(min_length=8)


class InspectionIn(_Strict):
    seq: int = Field(ge=0, le=2**62, description="The device's own running result number (idempotency key)")
    ok: bool
    serial_number: str | None = Field(None, max_length=128)
    defect_class: str | None = Field(None, max_length=128)
    cycle_time_ms: float | None = Field(None, ge=0, le=3_600_000)
    measured_at: datetime | None = None
    outputs: dict[str, Any] = Field(default_factory=dict)
    frames: list[FrameIn] = Field(default_factory=list, max_length=8)

    @field_validator("measured_at")
    @classmethod
    def _measured_at(cls, v: datetime | None) -> datetime | None:
        return _utc(v)

    @field_validator("outputs")
    @classmethod
    def _outputs_small(cls, v: dict[str, Any]) -> dict[str, Any]:
        if len(json.dumps(v, default=str)) > settings.MAX_OUTPUTS_BYTES:
            raise ValueError(f"outputs larger than {settings.MAX_OUTPUTS_BYTES} bytes")
        return v

    @field_validator("frames")
    @classmethod
    def _distinct_layers(cls, v: list[FrameIn]) -> list[FrameIn]:
        if len({f.layer for f in v}) != len(v):
            raise ValueError("duplicate frame layer")
        return v


class ReadingIn(_Strict):
    tag: str = Field(pattern=r"^[A-Za-z0-9_.:/ -]{1,64}$")
    # Strict types: a JSON `true` must stay a boolean and `"1"` must stay text.
    value: StrictBool | StrictInt | StrictFloat | StrictStr
    quality: Literal["good", "bad", "uncertain"] = "good"
    ts: datetime | None = None

    @field_validator("ts")
    @classmethod
    def _ts(cls, v: datetime | None) -> datetime | None:
        return _utc(v)

    @field_validator("value")
    @classmethod
    def _finite(cls, v):
        if isinstance(v, float) and not math.isfinite(v):
            raise ValueError("value must be finite")
        if isinstance(v, str) and len(v) > 256:
            raise ValueError("text value too long")
        return v

    def as_row(self) -> dict[str, Any]:
        v = self.value
        row: dict[str, Any] = {"tag": self.tag, "quality": self.quality, "ts": self.ts}
        if isinstance(v, bool):
            row["value_bool"] = v
        elif isinstance(v, (int, float)):
            row["value_num"] = float(v)
        else:
            row["value_text"] = v
        return row


class ReadingsIn(_Strict):
    readings: list[ReadingIn] = Field(min_length=1, max_length=settings.MAX_READINGS_PER_POST)


# --- configuration (admins) -------------------------------------------------
PlantName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]


class LineIn(_Strict):
    code: Code
    name: str = Field(min_length=1, max_length=128)
    branch_id: int | None = None


class NameIn(_Strict):
    name: PlantName


class PlantGroupIn(NameIn):
    parent_id: int | None = None


class AssignLinesIn(_Strict):
    lines: list[Code] = Field(min_length=1, max_length=500)
    branch_id: int | None


class DeviceIn(_Strict):
    line: Code
    code: Code
    name: str = Field(min_length=1, max_length=128)
    device_type: DeviceType = "other"
    ip_address: str | None = None
    port: int | None = Field(None, ge=1, le=65535)
    meta: dict[str, Any] = Field(default_factory=dict)

    @field_validator("ip_address")
    @classmethod
    def _ip(cls, v: str | None) -> str | None:
        return _host(v)


class DevicePatch(_Strict):
    name: str | None = Field(None, min_length=1, max_length=128)
    device_type: DeviceType | None = None
    enabled: bool | None = None
    ip_address: str | None = None
    port: int | None = Field(None, ge=1, le=65535)
    meta: dict[str, Any] | None = None

    @field_validator("ip_address")
    @classmethod
    def _ip(cls, v: str | None) -> str | None:
        return _host(v)


class SkuIn(_Strict):
    code: Code
    name: str = Field(min_length=1, max_length=128)
    description: str | None = Field(None, max_length=500)


class SkuPatch(_Strict):
    name: str | None = Field(None, min_length=1, max_length=128)
    description: str | None = Field(None, max_length=500)
    active: bool | None = None


class ActiveSkuIn(_Strict):
    sku: Code | None = None


class RecipeIn(_Strict):
    recipe_id: int = Field(ge=0, le=2**63 - 1)
    recipe_label: str | None = Field(None, max_length=200)


class ParamDefIn(_Strict):
    key: Code
    label: str = Field(min_length=1, max_length=128)
    unit: str | None = Field(None, max_length=16)
    min_value: float | None = None
    max_value: float | None = None
    step_value: float | None = Field(None, gt=0)
    default_value: float


class ParamDefsIn(_Strict):
    defs: list[ParamDefIn] = Field(max_length=100)


class ParamValuesIn(_Strict):
    sku: Code
    # The config_version the page loaded; a different one now means someone else applied first (409).
    expected_version: int | None = Field(None, ge=1)
    values: dict[Code, float] = Field(min_length=1, max_length=100)


def _db_name(v: str) -> str:
    """A table or column name as the plant database spells it. Whether it exists is checked
    against the live schema listing, so this only refuses what can never be a name."""
    if not v or len(v) > 63 or any(ord(c) < 32 for c in v):
        raise ValueError("must be 1-63 characters with no control characters")
    return v


class SetupTargetIn(_Strict):
    """Which row of which plant table mirrors a camera's parameter values."""
    datasource_id: int = Field(gt=0)
    table_name: str
    key_col: str
    key_val: str = Field(min_length=1, max_length=200)
    param_columns: dict[Code, str] = Field(default_factory=dict, max_length=100)
    sku_col: str | None = None
    recipe_id_col: str | None = None
    recipe_label_col: str | None = None

    @field_validator("table_name", "key_col", "sku_col", "recipe_id_col", "recipe_label_col")
    @classmethod
    def _names(cls, v):
        return None if v is None else _db_name(v)

    @field_validator("param_columns")
    @classmethod
    def _column_names(cls, v: dict[str, str]) -> dict[str, str]:
        for col in v.values():
            _db_name(col)
        return v


class WriteRequest(_Strict):
    """Preview / write a camera's values to its data source. Only the SKU comes from the client:
    values, recipe and target are read from the twin's own tables."""
    sku: Code


# A column value as the browser sends it back: what it was shown, or what was typed.
Scalar = StrictBool | StrictInt | StrictFloat | StrictStr | None


class RowRuleIn(_Strict):
    column: str
    value: str = Field(min_length=1, max_length=200)

    @field_validator("column")
    @classmethod
    def _names(cls, v):
        return _db_name(v)


class CameraParamsProbeIn(_Strict):
    """The admin's picker: which table, and which rule picks the row to show."""
    datasource_id: int = Field(gt=0)
    table: str
    rows: list[RowRuleIn] = Field(min_length=1, max_length=4)

    @field_validator("table")
    @classmethod
    def _names(cls, v):
        return _db_name(v)


class CameraChangeIn(_Strict):
    column: str
    old: Scalar
    new: Scalar


class CameraParamsWriteIn(_Strict):
    """Only the edits and what the person was looking at: the target comes from the stored scene."""
    row_key: dict[str, Scalar] = Field(min_length=1, max_length=64)
    changes: list[CameraChangeIn] = Field(min_length=1, max_length=100)


class _Doc(_Strict):
    doc: dict[str, Any]

    @field_validator("doc")
    @classmethod
    def _doc_size(cls, v: dict[str, Any]) -> dict[str, Any]:
        if len(json.dumps(v)) > 1_000_000:
            raise ValueError("layout document larger than 1 MB")
        return v


class LayoutCreate(_Doc):
    name: str = Field(min_length=1, max_length=128)


class LayoutSave(_Doc):
    revision: int = Field(ge=1)
    name: str | None = Field(None, min_length=1, max_length=128)
