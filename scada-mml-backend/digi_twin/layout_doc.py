"""Shape checks for the 3D scene document stored in ``twin_layouts.doc``.

The editor is the only writer, but the document is what every viewer renders, so a
stale or hand-edited save must not be able to store a scene the viewer cannot draw
(NaN positions, a belt "inheriting" speed, 10 000 objects). Checks are structural -
whether a binding's table exists is the binding dialog's business, not stored state.
"""
import math
from typing import Any

from .errors import Invalid

VERSION = 1
MAX_OBJECTS = 500
TYPES = ("conveyor", "machine", "camera", "product")
SPEED_MODES = ("fixed", "binding", "inherit")
MAX_EXPR_CHARS = 200
MAX_FOLDER_CHARS = 128
CAMERA_BINDINGS = ("passBinding", "failBinding", "cycleBinding")
MAX_PARAM_RULES = 4
MAX_PARAM_COLUMNS = 100
# A folder *name*, never a path: any real Windows folder name, so no separators, drive
# colon, control characters, "."/".." or trailing dot/space (same rule as live_images).
_FOLDER_BAD = frozenset('/\\:')


def _folder_name_ok(f: Any) -> bool:
    return (
        isinstance(f, str) and 0 < len(f) <= MAX_FOLDER_CHARS
        and not (_FOLDER_BAD & set(f)) and all(ord(c) >= 32 for c in f)
        and f not in (".", "..") and not f.endswith((".", " "))
    )


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _triple(v: Any) -> bool:
    return isinstance(v, (list, tuple)) and len(v) == 3 and all(_num(x) for x in v)


def _check_speed(where: str, speed: Any, obj_type: str) -> None:
    if not isinstance(speed, dict):
        raise Invalid(f"{where}: speed must be an object")
    mode = speed.get("mode")
    if mode not in SPEED_MODES:
        raise Invalid(f"{where}: speed mode must be one of {', '.join(SPEED_MODES)}")
    if mode == "inherit" and obj_type != "product":
        raise Invalid(f"{where}: only a product can inherit its speed")
    value = speed.get("value", 0)
    if not _num(value) or value < 0:
        raise Invalid(f"{where}: speed value must be a finite number >= 0")
    mx = speed.get("max")
    if mx is not None and (not _num(mx) or mx < 0):
        raise Invalid(f"{where}: speed max must be a finite number >= 0")
    expr = speed.get("expr")
    if expr is not None and (not isinstance(expr, str) or len(expr) > MAX_EXPR_CHARS):
        raise Invalid(f"{where}: speed expr must be text of at most {MAX_EXPR_CHARS} characters")
    if mode == "binding":
        b = speed.get("binding")
        if not isinstance(b, dict):
            raise Invalid(f"{where}: speed mode 'binding' needs a binding")
        for field in ("table", "value_col"):
            if not isinstance(b.get(field), str) or not b[field].strip():
                raise Invalid(f"{where}: binding needs a {field}")


def _check_binding(where: str, field: str, b: Any) -> None:
    if not isinstance(b, dict):
        raise Invalid(f"{where}: {field} must be a binding")
    for part in ("table", "value_col"):
        if not isinstance(b.get(part), str) or not b[part].strip():
            raise Invalid(f"{where}: {field} needs a {part}")


def _db_name_ok(v: Any) -> bool:
    return isinstance(v, str) and bool(v.strip()) and len(v) <= 63


def _check_camera_params(where: str, options: dict, obj_type: str) -> None:
    """The plant row a camera's parameters live in. Shape only: whether the source, table
    and columns still exist is checked on every read, because the structure may change."""
    if "cameraParams" not in options:
        return

    def fail(why: str):
        raise Invalid(f"{where}: camera parameters {why}")

    spec = options["cameraParams"]
    if obj_type != "camera":
        fail("belong to a camera")
    if not isinstance(spec, dict):
        fail("must be an object")
    ds = spec.get("datasource_id")
    if not isinstance(ds, int) or isinstance(ds, bool) or ds <= 0:
        fail("need a data source")
    if not _db_name_ok(spec.get("table")):
        fail("need a table")
    rules = spec.get("rows")
    if not (isinstance(rules, list) and 1 <= len(rules) <= MAX_PARAM_RULES and all(
        isinstance(r, dict) and _db_name_ok(r.get("column"))
        and isinstance(r.get("value"), str) and 0 < len(r["value"]) <= 200
        for r in rules
    )):
        fail(f"need 1 to {MAX_PARAM_RULES} 'column = value' rules")
    columns = spec.get("columns")
    if not (isinstance(columns, list) and 1 <= len(columns) <= MAX_PARAM_COLUMNS
            and all(map(_db_name_ok, columns)) and len(set(columns)) == len(columns)):
        fail(f"need 1 to {MAX_PARAM_COLUMNS} different columns")


def _check_animations(where: str, options: dict, obj_type: str) -> None:
    if "animations" not in options:
        return
    rules = options["animations"]
    if not isinstance(rules, list) or not str(options.get("variant", "")).startswith("glb:"):
        raise Invalid(f"{where}: animations require a GLB and a list of rules")
    for index, rule in enumerate(rules):
        label = f"{where} animation {index + 1}"
        if not isinstance(rule, dict) or not _text(rule.get("target")):
            raise Invalid(f"{label}: missing component")
        kind = rule.get("type")
        if kind not in ("move", "rotate", "spin", "scale", "color", "glow", "visible", "scroll", "play", "scrub"):
            raise Invalid(f"{label}: unknown animation type")
        if rule.get("axis") not in ("x", "y", "z") or (kind == "scroll" and rule["axis"] == "z"):
            raise Invalid(f"{label}: invalid axis")
        if not _triple(rule.get("pivot")) or not all(_num(rule.get(k)) for k in ("min", "max", "from", "to", "value")):
            raise Invalid(f"{label}: invalid pivot or mapping")
        if not _num(rule.get("timeout", 0)) or rule.get("timeout", 0) < 0:
            raise Invalid(f"{label}: invalid timeout")
        if type(rule.get("clip")) is not int or rule["clip"] < 0:
            raise Invalid(f"{label}: invalid clip")
        color = rule.get("color")
        if not _colour(color):
            raise Invalid(f"{label}: invalid color")
        if any(not isinstance(rule.get(k, False), bool) for k in ("flash", "once", "invert", "smooth", "workflow")):
            raise Invalid(f"{label}: invalid animation switch")
        if rule.get("workflow") and (obj_type != "machine" or kind == "scrub" or rule.get("once")):
            raise Invalid(f"{label}: workflow playback requires a machine animation with a single trigger")
        for key, minimum in (("delay", 0), ("travel", 0.05), ("hold", 0)):
            if key in rule and (not _num(rule[key]) or rule[key] < minimum):
                raise Invalid(f"{label}: invalid cycle {key}")
        if "binding" in rule:
            _check_binding(label, "binding", rule["binding"])


def _check_camera_options(where: str, options: dict, obj_type: str) -> None:
    """The camera's live image folder and the data columns behind its station panel."""
    present = [k for k in ("imageFolder", *CAMERA_BINDINGS) if k in options]
    if present and obj_type != "camera":
        raise Invalid(f"{where}: {present[0]} belongs to a camera")
    if "imageFolder" in options:
        if not _folder_name_ok(options["imageFolder"]):
            raise Invalid(f"{where}: imageFolder must be a folder name (no slashes or colons, at most {MAX_FOLDER_CHARS} characters)")
    for field in CAMERA_BINDINGS:
        if field in options:
            _check_binding(where, field, options[field])


_LIGHTS = ("Green", "Amber", "Red", "Flash green", "Flash amber", "Flash red")
_UTILITY_STATES = {
    "tower": ("Off", *_LIGHTS), "alarm": ("Off", *_LIGHTS),
    "warning": ("Hidden", *_LIGHTS), "gate": ("Closed", "Open", "Half open"),
}


def _check_signal(where: str, opts: dict) -> None:
    key = opts.get("variant")
    if not isinstance(key, str) or (key not in _UTILITY_STATES and key not in ("message", "counter")):
        return
    if "liveBinding" in opts:
        _check_binding(where, "liveBinding", opts["liveBinding"])
    timeout = opts.get("timeoutSeconds", 0)
    if not _num(timeout) or timeout < 0:
        raise Invalid(f"{where}: timeoutSeconds must be a non-negative number")
    if key in _UTILITY_STATES:
        states = _UTILITY_STATES[key]
        if opts.get("fallback", "Gray") not in ("Gray", *states):
            raise Invalid(f"{where}: unknown fallback state")
        rules = opts.get("rules", [])
        if not isinstance(rules, list) or len(rules) > 64:
            raise Invalid(f"{where}: expected up to 64 rules")
        for rule in rules:
            if (not isinstance(rule, dict) or rule.get("state") not in states
                    or not _num(rule.get("min")) or not _num(rule.get("max")) or rule["min"] > rule["max"]):
                raise Invalid(f"{where}: invalid status mapping rule")
        return
    if opts.get("orientation", "fixed") not in ("fixed", "viewer"):
        raise Invalid(f"{where}: invalid display orientation")
    for field in ("ink", "messages", "unit"):
        if field in opts and not isinstance(opts[field], str):
            raise Invalid(f"{where}: {field} must be text")
    decimals = opts.get("decimals", 0)
    if type(decimals) is not int or not 0 <= decimals <= 6:
        raise Invalid(f"{where}: decimals must be an integer from 0 to 6")
    if (opts.get("motion", "static") not in ("static", "left", "right", "blink", "alternate")
            or opts.get("rate", "medium") not in ("slow", "medium", "fast")):
        raise Invalid(f"{where}: invalid motion or rate")


WORKFLOW_RULES = ("count", "row", "trigger")
MAX_WORKFLOW_TAGS = 4
MAX_WORKFLOW_KEY_COLS = 2
MAX_WORKFLOW_COLS = 8  # one /schema/rows read
MAX_TAG_LABEL_CHARS = 24
MAX_WORKFLOW_TYPES = 500  # product types one machine maps to models
MAX_TYPE_CHARS = 200
_SIGNAL_VARIANTS = (*_UTILITY_STATES, "message", "counter")
JUNCTION_RULES = ("turns", "result", "exit")
MAX_BELT_POINTS = 100
MAX_BELT_LINKS = 4  # a 4-way junction has four ends
SPLIT_OPS = ("=", "!=", ">", ">=", "<", "<=")
MAX_SPLIT_RATIO = 99
MAX_SPLIT_VALUE_CHARS = 64


def _text(v: Any) -> bool:
    return isinstance(v, str) and bool(v.strip())


def _colour(v: Any) -> bool:
    return isinstance(v, str) and len(v) == 7 and v[0] == "#" and all(c in "0123456789abcdefABCDEF" for c in v[1:])


def _check_workflow(where: str, options: dict, obj_type: str) -> None:
    """The machine -> product -> belt settings. Incomplete ones are fine (the scene
    is saved while being set up); what is present must have a drawable shape."""
    if "workflow" not in options:
        return

    def fail(why: str):
        raise Invalid(f"{where}: workflow {why}")

    wf = options["workflow"]
    if obj_type not in ("machine", "product"):
        fail("belongs to a machine or a product")
    if not isinstance(wf, dict) or not isinstance(wf.get("enabled", False), bool):
        fail("must be an object with a true/false 'enabled'")
    if obj_type == "product":
        return
    if wf.get("enabled") and options.get("variant") in _SIGNAL_VARIANTS:
        fail("is not available for signals and displays")
    if wf.get("rule", "count") not in WORKFLOW_RULES:
        fail(f"rule must be one of {', '.join(WORKFLOW_RULES)}")
    for field in ("productId", "conveyorId", "valueCol", "resultCol"):
        if wf.get(field) is not None and not _text(wf[field]):
            fail(f"{field} must be text")
    stale = wf.get("staleSeconds", 30)
    if not _num(stale) or stale < 1:
        fail("staleSeconds must be at least 1")

    def check_source(value, what):
        if not isinstance(value, dict) or not _text(value.get("table")) or not _text(value.get("ts_col")):
            fail(f"{what} needs a table and a ts_col")
        ds = value.get("datasource_id")
        if ds is not None and type(ds) is not int:
            fail("datasource_id must be a whole number")
        for field in ("filter_col", "filter_val"):
            if value.get(field) is not None and not isinstance(value[field], str):
                fail(f"{field} must be text")

    source = wf.get("source")
    if source is not None:
        check_source(source, "source")

    keys = wf.get("keyCols", [])
    if not isinstance(keys, list) or len(keys) > MAX_WORKFLOW_KEY_COLS or not all(map(_text, keys)):
        fail(f"keyCols takes up to {MAX_WORKFLOW_KEY_COLS} column names")
    tags = wf.get("tags", [])
    if not isinstance(tags, list) or len(tags) > MAX_WORKFLOW_TAGS:
        fail(f"takes up to {MAX_WORKFLOW_TAGS} tag lines")
    for tag in tags:
        if (not isinstance(tag, dict) or not _text(tag.get("col")) or not isinstance(tag.get("label"), str)
                or len(tag["label"]) > MAX_TAG_LABEL_CHARS):
            fail(f"tag lines need a column and a label of at most {MAX_TAG_LABEL_CHARS} characters")

    if "multi" in wf and not isinstance(wf["multi"], bool):
        fail("multi must be true or false")
    for field in ("typeCol", "otherModel"):
        if wf.get(field) is not None and not _text(wf[field]):
            fail(f"{field} must be text")
    types = wf.get("types", [])
    if not isinstance(types, list) or len(types) > MAX_WORKFLOW_TYPES:
        fail(f"types takes up to {MAX_WORKFLOW_TYPES} values")
    for item in types:
        if not isinstance(item, dict) or not all(
                _text(item.get(k)) and len(item[k]) <= MAX_TYPE_CHARS for k in ("value", "model")):
            fail(f"each type needs a value and a model of at most {MAX_TYPE_CHARS} characters")
    if any(c is not None and not _colour(c) for c in (wf.get("otherColor"), *(item.get("color") for item in types))):
        fail("a colour must look like #1a2b3c")
    if len({item["value"] for item in types}) != len(types):
        fail("types lists a value twice")

    # Where the running product's name is read: the newest row of this table.
    if wf.get("typeSource") is not None:
        check_source(wf["typeSource"], "typeSource")

    rule = wf.get("rule", "count")
    columns = {
        (source or {}).get("ts_col"),
        wf.get("valueCol") if rule != "row" else None,
        *(keys if rule == "count" else ()),
        *(tag["col"] for tag in tags),
        wf.get("resultCol"),
    }
    if len(columns - {None, ""}) > MAX_WORKFLOW_COLS:
        fail(f"reads at most {MAX_WORKFLOW_COLS} different columns")


CARD_COLUMNS = ("product", "size", "container", "batch", "counter")
CARD_HISTORY_COLUMNS = ("product", "batch", "counter")


def _check_machine_card(where: str, options: dict, obj_type: str) -> None:
    """The table and image folder behind a machine's live card. Half set up is fine
    (the scene is saved while being set up); what is present must be usable."""
    if "machineCard" not in options:
        return

    def fail(why: str):
        raise Invalid(f"{where}: machine card {why}")

    card = options["machineCard"]
    if not isinstance(card, dict) or not isinstance(card.get("enabled", False), bool):
        fail("must be an object with a true/false 'enabled'")
    if obj_type != "machine":
        fail("belongs to a machine")
    if card.get("enabled") and options.get("variant") in _SIGNAL_VARIANTS:
        fail("is not available for signals and displays")
    if "imageFolder" in card and not _folder_name_ok(card["imageFolder"]):
        fail("imageFolder must be a folder name (no slashes or colons)")

    def check_source(source, what):
        if not isinstance(source, dict) or not _text(source.get("table")) or not _text(source.get("ts_col")):
            fail(f"{what} needs a table and a ts_col")
        ds = source.get("datasource_id")
        if ds is not None and type(ds) is not int:
            fail("datasource_id must be a whole number")
        for field in ("filter_col", "filter_val"):
            if source.get(field) is not None and not isinstance(source[field], str):
                fail(f"{field} must be text")

    if card.get("source") is not None:
        check_source(card["source"], "source")
    counter = card.get("counter")
    if counter is not None:
        if not isinstance(counter, dict) or not _text(counter.get("col")):
            fail("counter needs a source and a col")
        check_source(counter.get("source"), "counter source")

    def check_cols(cols, allowed, what):
        if not isinstance(cols, dict) or not set(cols) <= set(allowed) or not all(map(_text, cols.values())):
            fail(f"{what} maps {', '.join(allowed)} to column names")

    check_cols(card.get("cols", {}), CARD_COLUMNS, "cols")
    history = card.get("history")
    if history is not None:
        if not isinstance(history, dict):
            fail("history must be an object")
        # Its own source, or (older cards) a table that borrows the card's connection and filter.
        if "source" in history:
            check_source(history["source"], "history source")
        elif not _text(history.get("table")) or not _text(history.get("ts_col")):
            fail("history needs a table and a ts_col")
        check_cols(history.get("cols", {}), CARD_HISTORY_COLUMNS, "history cols")


def _check_split(where: str, split: Any) -> None:
    """A splitter's lane rule: a left:right ratio, or a main lane left while a condition holds."""
    def fail(why: str):
        raise Invalid(f"{where}: split {why}")

    if not isinstance(split, dict) or split.get("mode", "ratio") not in ("ratio", "condition"):
        fail("must be a 'ratio' or a 'condition'")
    ratio = [split.get(side, 1) for side in ("left", "right")]
    if not all(type(n) is int and 0 <= n <= MAX_SPLIT_RATIO for n in ratio) or sum(ratio) == 0:
        fail(f"ratio takes whole numbers 0 to {MAX_SPLIT_RATIO}, not both 0")
    for field, allowed in (("main", ("left", "right")), ("when", ("data", "result")),
                           ("op", SPLIT_OPS), ("result", ("pass", "fail"))):
        if split.get(field, allowed[0]) not in allowed:
            fail(f"{field} must be one of {', '.join(allowed)}")
    value = split.get("value", "1")
    if not isinstance(value, str) or len(value) > MAX_SPLIT_VALUE_CHARS:
        fail(f"value must be text of at most {MAX_SPLIT_VALUE_CHARS} characters")
    if split.get("binding") is not None:
        _check_binding(where, "split binding", split["binding"])


def _check_belt(where: str, options: dict, obj_type: str) -> None:
    """A conveyor's shape and what its ends are joined to. A join naming a piece that is
    gone is harmless (the viewer ignores it), so only the form is checked."""
    present = [key for key in ("points", "links", "junction", "mirror", "split") if key in options]
    if not present:
        return
    if obj_type != "conveyor":
        raise Invalid(f"{where}: {present[0]} belongs to a conveyor")

    if "split" in options:
        _check_split(where, options["split"])

    if "mirror" in options and not isinstance(options["mirror"], bool):
        raise Invalid(f"{where}: mirror must be true or false")

    points = options.get("points")
    if "points" in options and not (
        isinstance(points, list) and 2 <= len(points) <= MAX_BELT_POINTS
        and all(isinstance(p, list) and len(p) == 2 and all(map(_num, p)) for p in points)
    ):
        raise Invalid(f"{where}: points must be 2 to {MAX_BELT_POINTS} pairs of finite numbers")

    links = options.get("links")
    if "links" in options and not (
        isinstance(links, dict) and len(links) <= MAX_BELT_LINKS
        and all(isinstance(to, dict) and _text(to.get("id")) and _text(to.get("port")) for to in links.values())
    ):
        raise Invalid(f"{where}: links must name a piece and an end for each joined end")

    junction = options.get("junction")
    if "junction" in options and not (
        isinstance(junction, dict) and junction.get("rule", "turns") in JUNCTION_RULES
        and all(junction.get(k) is None or _text(junction[k]) for k in ("exit", "passExit", "failExit"))
    ):
        raise Invalid(f"{where}: junction needs a rule of {', '.join(JUNCTION_RULES)} and named exits")


def validate(doc: Any) -> None:
    """Raise ``Invalid`` naming the offending object, or return None."""
    if not isinstance(doc, dict) or doc.get("version") != VERSION:
        raise Invalid(f"scene version must be {VERSION}")
    objects = doc.get("objects")
    if not isinstance(objects, list):
        raise Invalid("scene objects must be a list")
    if len(objects) > MAX_OBJECTS:
        raise Invalid(f"a scene holds at most {MAX_OBJECTS} objects")
    seen: set[str] = set()
    for i, o in enumerate(objects):
        if not isinstance(o, dict):
            raise Invalid(f"object #{i}: must be an object")
        oid = o.get("id")
        where = f"object '{oid}'" if isinstance(oid, str) and oid else f"object #{i}"
        if not isinstance(oid, str) or not oid:
            raise Invalid(f"{where}: id must be text")
        if oid in seen:
            raise Invalid(f"{where}: duplicate id")
        seen.add(oid)
        if o.get("type") not in TYPES:
            raise Invalid(f"{where}: type must be one of {', '.join(TYPES)}")
        if not _triple(o.get("position")):
            raise Invalid(f"{where}: position must be three finite numbers")
        for axis in ("rotX", "rotY", "rotZ"):
            if not _num(o.get(axis, 0)):
                raise Invalid(f"{where}: {axis} must be a finite number")
        size = o.get("size")
        if not _triple(size) or any(x <= 0 for x in size):
            raise Invalid(f"{where}: size must be three finite numbers > 0")
        options = o.get("options") or {}
        if not isinstance(options, dict):
            raise Invalid(f"{where}: options must be an object")
        if "speed" in options:
            _check_speed(where, options["speed"], o["type"])
        _check_animations(where, options, o["type"])
        _check_camera_options(where, options, o["type"])
        _check_camera_params(where, options, o["type"])
        _check_workflow(where, options, o["type"])
        _check_machine_card(where, options, o["type"])
        _check_belt(where, options, o["type"])
        if o["type"] == "machine":
            _check_signal(where, options)
