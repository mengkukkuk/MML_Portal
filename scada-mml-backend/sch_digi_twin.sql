-- Digital Twin module (MML Portal) -- reference + boot DDL.
--
-- Lives in its own schema `digi_twin`, inside whichever database DIGI_TWIN_DB_NAME
-- points at (default: mmldata). It shares nothing with the app DB, the plant
-- `datasources`, or the vision_data schema.
--
-- Idempotent: every statement is CREATE ... IF NOT EXISTS / CREATE OR REPLACE /
-- DROP VIEW IF EXISTS + CREATE VIEW, so it can be re-run on every boot (digi_twin/ddl.py
-- does exactly that) or by an operator:
--     psql -h <host> -U postgres -d mmldata -f sch_digi_twin.sql
--
-- Writers: devices (cameras / sensors / gateways) -> POST /api/digital-twin/ingest/*
--          -> the backend. Nothing else inserts into the "data" tables below.
-- Readers: the portal pages -> GET /api/digital-twin/*

CREATE SCHEMA IF NOT EXISTS digi_twin;
SET search_path = digi_twin;

-- ===========================================================================
-- Configuration (written by portal admins)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS skus (
    id          serial PRIMARY KEY,
    code        text NOT NULL UNIQUE,
    name        text NOT NULL,
    description text,
    active      boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT skus_code_chk CHECK (code ~ '^[A-Za-z0-9_.-]{1,64}$')
);

CREATE TABLE IF NOT EXISTS lines (
    id            serial PRIMARY KEY,
    code          text NOT NULL UNIQUE,
    name          text NOT NULL,
    active_sku_id integer REFERENCES skus(id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT lines_code_chk CHECK (code ~ '^[A-Za-z0-9_.-]{1,64}$')
);

-- Where a line stands: region > factory > branch. Names are unique among siblings, whatever their case.
CREATE TABLE IF NOT EXISTS plant_groups (
    id         serial PRIMARY KEY,
    parent_id  integer REFERENCES plant_groups(id) ON DELETE RESTRICT,
    level      text NOT NULL,
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT plant_groups_level_chk CHECK (level IN ('region', 'factory', 'branch')),
    CONSTRAINT plant_groups_root_chk CHECK ((level = 'region') = (parent_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_plant_groups_name
    ON plant_groups (COALESCE(parent_id, 0), lower(name));
-- NULL = not placed yet ("Ungrouped").
ALTER TABLE lines ADD COLUMN IF NOT EXISTS branch_id integer REFERENCES plant_groups(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_lines_branch ON lines (branch_id);

-- One row per physical thing that reports data. `code` ('ST-01') is the stable
-- identity used in URLs, image folders and 3D-layout bindings -- never the serial id.
CREATE TABLE IF NOT EXISTS devices (
    id             serial PRIMARY KEY,
    line_id        integer NOT NULL REFERENCES lines(id) ON DELETE CASCADE,
    code           text NOT NULL UNIQUE,
    name           text NOT NULL,
    device_type    text NOT NULL DEFAULT 'other',
    enabled        boolean NOT NULL DEFAULT true,
    ip_address     text,
    port           integer,
    api_key_hash   text,               -- sha256 hex of the device key; the key itself is never stored
    config_version integer NOT NULL DEFAULT 1,   -- bumped on "Apply"; devices re-pull config when it changes
    last_seen_at   timestamptz,
    meta           jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT devices_code_chk CHECK (code ~ '^[A-Za-z0-9_.-]{1,64}$'),
    CONSTRAINT devices_type_chk CHECK (device_type IN (
        'vision_station', 'sensor', 'conveyor', 'loader', 'unloader',
        'reject_bin', 'oven', 'other')),
    CONSTRAINT devices_port_chk CHECK (port IS NULL OR port BETWEEN 1 AND 65535)
);
CREATE INDEX IF NOT EXISTS idx_devices_line ON devices (line_id);
-- A device is identified by its key alone, so a hash may belong to one device only.
CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_api_key_hash
    ON devices (api_key_hash) WHERE api_key_hash IS NOT NULL;

-- Which config version the device last pulled (GET /ingest/config): the setup tab compares it
-- with config_version to say Pending / Applied.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS config_pulled_version integer;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS config_pulled_at timestamptz;

-- Which recipe a device runs for a given SKU.
CREATE TABLE IF NOT EXISTS sku_device_settings (
    sku_id       integer NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    device_id    integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    recipe_id    bigint NOT NULL DEFAULT 0,
    recipe_label text,
    PRIMARY KEY (sku_id, device_id)
);

-- Tunable parameters a device exposes (min score, tolerances, ...).
CREATE TABLE IF NOT EXISTS parameter_defs (
    device_id     integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    key           text NOT NULL,
    label         text NOT NULL,
    unit          text,
    min_value     double precision,
    max_value     double precision,
    step_value    double precision,
    default_value double precision NOT NULL,
    PRIMARY KEY (device_id, key),
    CONSTRAINT parameter_defs_key_chk CHECK (key ~ '^[A-Za-z0-9_.-]{1,64}$'),
    CONSTRAINT parameter_defs_range_chk CHECK (
        min_value IS NULL OR max_value IS NULL OR min_value <= max_value)
);

CREATE TABLE IF NOT EXISTS parameter_values (
    sku_id     integer NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    device_id  integer NOT NULL,
    key        text NOT NULL,
    value      double precision NOT NULL,
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (sku_id, device_id, key),
    FOREIGN KEY (device_id, key) REFERENCES parameter_defs(device_id, key) ON DELETE CASCADE
);

-- 3D scene document per line. `doc` holds the objects (type, position, rotation,
-- scale, device_code, bindings). `revision` is optimistic concurrency: a PUT must
-- name the revision it edited or it is rejected (409).
CREATE TABLE IF NOT EXISTS twin_layouts (
    id         serial PRIMARY KEY,
    line_id    integer NOT NULL REFERENCES lines(id) ON DELETE CASCADE,
    name       text NOT NULL,
    doc        jsonb NOT NULL DEFAULT '{}'::jsonb,
    revision   integer NOT NULL DEFAULT 1,
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (line_id, name)
);

-- ===========================================================================
-- Data (written only through the ingest API)
-- ===========================================================================

-- One row per inspected part. (device_id, seq) is the device's own running result
-- number, so a retried POST is a no-op instead of a double count.
CREATE TABLE IF NOT EXISTS inspection_results (
    id            bigserial PRIMARY KEY,
    device_id     integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    seq           bigint NOT NULL,
    serial_number text,
    sku_id        integer REFERENCES skus(id) ON DELETE SET NULL,
    ok            boolean NOT NULL,
    defect_class  text,
    cycle_time_ms double precision,
    outputs       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- any further device outputs
    measured_at   timestamptz NOT NULL,
    received_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (device_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_inspection_results_dev_time
    ON inspection_results (device_id, measured_at DESC);
CREATE INDEX IF NOT EXISTS idx_inspection_results_time
    ON inspection_results (measured_at DESC);

-- Image files live on disk under DIGI_TWIN_IMAGE_ROOT; the DB keeps only the path
-- (relative) and clients address a frame by id, never by filename. `layer` mirrors
-- the "Layer: Station_Image" selector of the inspection panel.
CREATE TABLE IF NOT EXISTS inspection_images (
    id         bigserial PRIMARY KEY,
    result_id  bigint NOT NULL REFERENCES inspection_results(id) ON DELETE CASCADE,
    layer      text NOT NULL DEFAULT 'Station_Image',
    path       text NOT NULL,
    mime       text NOT NULL,
    width      integer,
    height     integer,
    bytes      integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (result_id, layer)
);

-- Generic sensor telemetry (conveyor speed, oven temperature, door open, ...).
CREATE TABLE IF NOT EXISTS device_readings (
    id         bigserial PRIMARY KEY,
    device_id  integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tag        text NOT NULL,
    value_num  double precision,
    value_text text,
    value_bool boolean,
    quality    text NOT NULL DEFAULT 'good',
    ts         timestamptz NOT NULL,
    CONSTRAINT device_readings_one_value_chk
        CHECK (num_nonnulls(value_num, value_text, value_bool) = 1)
);
CREATE INDEX IF NOT EXISTS idx_device_readings_dev_tag_ts
    ON device_readings (device_id, tag, ts DESC);

-- "<device code>.<tag>" - the one-column key the portal's data-source bindings filter on
-- (a binding is table + value column + ONE filter column), so a reading can be bound
-- with the same dialog Monitor uses. Filled by ingest; the backfill covers older rows.
ALTER TABLE device_readings ADD COLUMN IF NOT EXISTS reading_key text;
CREATE INDEX IF NOT EXISTS idx_device_readings_key_ts
    ON device_readings (reading_key, ts DESC);
UPDATE device_readings r SET reading_key = d.code || '.' || r.tag
    FROM devices d WHERE d.id = r.device_id AND r.reading_key IS NULL;

-- Latest snapshot per device, upserted in the same transaction as every ingest, so
-- the live views never scan the history tables.
CREATE TABLE IF NOT EXISTS device_state (
    device_id      integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    state          text NOT NULL DEFAULT 'unknown',
    pass_count     bigint NOT NULL DEFAULT 0,
    fail_count     bigint NOT NULL DEFAULT 0,
    counters_since timestamptz NOT NULL DEFAULT now(),   -- the panel's Reset button moves this
    last_result_id bigint REFERENCES inspection_results(id) ON DELETE SET NULL,
    last_seen_at   timestamptz,
    updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Alerts list. An NG result raises one (see digi_twin/events.py for the rule).
CREATE TABLE IF NOT EXISTS twin_events (
    id        bigserial PRIMARY KEY,
    device_id integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    severity  text NOT NULL,
    kind      text NOT NULL,
    message   text NOT NULL,
    result_id bigint REFERENCES inspection_results(id) ON DELETE SET NULL,
    ts        timestamptz NOT NULL DEFAULT now(),
    acked_by  text,
    acked_at  timestamptz,
    CONSTRAINT twin_events_severity_chk CHECK (severity IN ('info', 'warning', 'critical'))
);
CREATE INDEX IF NOT EXISTS idx_twin_events_ts ON twin_events (ts DESC);
CREATE INDEX IF NOT EXISTS idx_twin_events_open ON twin_events (ts DESC) WHERE acked_at IS NULL;

-- ===========================================================================
-- Views
-- ===========================================================================

DROP VIEW IF EXISTS v_device_live;
CREATE VIEW v_device_live AS
SELECT d.id            AS device_id,
       d.line_id,
       d.code,
       d.name,
       d.device_type,
       d.enabled,
       d.ip_address,
       d.port,
       d.config_version,
       d.config_pulled_version,
       d.config_pulled_at,
       COALESCE(s.state, 'unknown')   AS state,
       COALESCE(s.pass_count, 0)      AS pass_count,
       COALESCE(s.fail_count, 0)      AS fail_count,
       CASE WHEN COALESCE(s.pass_count, 0) + COALESCE(s.fail_count, 0) > 0
            THEN round(100.0 * s.pass_count / (s.pass_count + s.fail_count), 1)::float8
       END                            AS yield_pct,
       s.counters_since,
       d.last_seen_at,
       r.id            AS last_result_id,
       r.seq           AS last_seq,
       r.serial_number AS last_serial_number,
       r.ok            AS last_ok,
       r.defect_class  AS last_defect_class,
       r.cycle_time_ms AS last_cycle_time_ms,
       r.measured_at   AS last_measured_at,
       EXISTS (SELECT 1 FROM inspection_images i WHERE i.result_id = r.id) AS last_has_image
FROM devices d
LEFT JOIN device_state s ON s.device_id = d.id
LEFT JOIN inspection_results r ON r.id = s.last_result_id;

DROP VIEW IF EXISTS v_line_kpi;
CREATE VIEW v_line_kpi AS
SELECT l.id   AS line_id,
       l.code AS line_code,
       l.name AS line_name,
       COALESCE(SUM(s.pass_count), 0)::bigint AS pass_count,
       COALESCE(SUM(s.fail_count), 0)::bigint AS fail_count,
       COALESCE(SUM(s.pass_count + s.fail_count), 0)::bigint AS total_count,
       CASE WHEN COALESCE(SUM(s.pass_count + s.fail_count), 0) > 0
            THEN round(100.0 * SUM(s.pass_count) / SUM(s.pass_count + s.fail_count), 1)::float8
       END AS yield_pct,
       count(d.id) FILTER (WHERE d.enabled) AS enabled_devices
FROM lines l
LEFT JOIN devices d ON d.line_id = l.id AND d.device_type = 'vision_station'
LEFT JOIN device_state s ON s.device_id = d.id
GROUP BY l.id, l.code, l.name;

-- ===========================================================================
-- Change notification (unused in phase 1; the SSE stream will LISTEN on it)
-- ===========================================================================

CREATE OR REPLACE FUNCTION notify_change() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    PERFORM pg_notify(
        'digi_twin_events',
        json_build_object('table', TG_TABLE_NAME, 'id', NEW.id, 'device_id', NEW.device_id)::text
    );
    RETURN NULL;
END;
$$;

-- Created only when missing: DROP/CREATE TRIGGER would take a strong lock on the two
-- hottest tables on every boot, which a writer (or a stray open transaction) can block.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_inspection_results_notify'
                   AND tgrelid = 'digi_twin.inspection_results'::regclass) THEN
        CREATE TRIGGER trg_inspection_results_notify
            AFTER INSERT ON inspection_results
            FOR EACH ROW EXECUTE FUNCTION notify_change();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_twin_events_notify'
                   AND tgrelid = 'digi_twin.twin_events'::regclass) THEN
        CREATE TRIGGER trg_twin_events_notify
            AFTER INSERT ON twin_events
            FOR EACH ROW EXECUTE FUNCTION notify_change();
    END IF;
END;
$$;

-- Engineering Setup: where a camera's parameter values are mirrored in a plant database (one
-- mapped row), and the log of every write made there. The password/credentials of the plant
-- stay in the app's `datasources` table; only its id is kept here.
CREATE TABLE IF NOT EXISTS setup_targets (
    device_id        integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    datasource_id    integer NOT NULL CHECK (datasource_id > 0),
    table_name       text NOT NULL,
    key_col          text NOT NULL,
    key_val          text NOT NULL,
    param_columns    jsonb NOT NULL DEFAULT '{}'::jsonb,
    sku_col          text,
    recipe_id_col    text,
    recipe_label_col text,
    updated_by       text,
    updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS setup_writes (
    id            bigserial PRIMARY KEY,
    device_id     integer NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    username      text NOT NULL,
    datasource_id integer NOT NULL,
    table_name    text NOT NULL,
    key_col       text NOT NULL,
    key_val       text NOT NULL,
    sku           text,
    old_values    jsonb NOT NULL DEFAULT '{}'::jsonb,
    new_values    jsonb NOT NULL DEFAULT '{}'::jsonb,
    ok            boolean NOT NULL,
    message       text NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_setup_writes_device ON setup_writes (device_id, id DESC);

-- Camera parameters: every attempt to change the plant row bound to a camera of a scene
-- (the binding itself lives in twin_layouts.doc). No foreign key: the log outlives the scene.
CREATE TABLE IF NOT EXISTS camera_param_writes (
    id            bigserial PRIMARY KEY,
    layout_id     integer NOT NULL,
    object_id     text NOT NULL,
    username      text NOT NULL,
    datasource_id integer NOT NULL,
    table_name    text NOT NULL,
    row_key       jsonb NOT NULL DEFAULT '{}'::jsonb,
    old_values    jsonb NOT NULL DEFAULT '{}'::jsonb,
    new_values    jsonb NOT NULL DEFAULT '{}'::jsonb,
    ok            boolean NOT NULL,
    message       text NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_camera_param_writes_camera ON camera_param_writes (layout_id, object_id, id DESC);
