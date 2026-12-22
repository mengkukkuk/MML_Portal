-- vision_data schema, multi-line version. For a FRESH schema only.
-- Design: docs/superpowers/specs/2026-12-15-multi-location-vision-schema-design.md
--
-- Run order:  1. this file
--             2. sch_vision_compare_multiline.sql
--             3. sch_vision_data_view_multiline.sql
--
-- It does NOT upgrade an existing single-line database: the first object that
-- already exists aborts the transaction and nothing changes.
--
-- A line is its `location` text (exact spelling, listed in `locations`).
-- A camera is its `code`, unique across all lines. `name` ('Camera 1') is its
-- position on the line and repeats. A batch is (location, batch_id).
--
-- To use another schema name, change the two lines below (and the same two lines
-- in the other two files). Every function captures that path when it is created,
-- so writers with a different search_path still work.

BEGIN;

CREATE SCHEMA IF NOT EXISTS vision_data;
SET search_path = vision_data, public;


-- ===========================================================================
-- Helper functions
-- ===========================================================================
CREATE FUNCTION array_max(arr anyarray) RETURNS anyelement
    IMMUTABLE LANGUAGE sql AS
$$
SELECT MAX(val) FROM UNNEST(arr) AS val;
$$;

CREATE FUNCTION array_sum(arr int[]) RETURNS int
    IMMUTABLE STRICT LANGUAGE sql AS
$$
SELECT COALESCE(SUM(x)::int, 0) FROM unnest(arr) AS x;
$$;

-- speed in time using the diff method: newest sample minus oldest
CREATE FUNCTION calc_speed_in_time_dif(arr integer[]) RETURNS integer
    IMMUTABLE LANGUAGE sql AS
$$
SELECT CASE
           WHEN arr IS NULL OR
                array_length(arr, 1) IS NULL OR
                array_length(arr, 1) < 2 OR
                arr[array_length(arr, 1)] > arr[1]
               THEN 0
           ELSE arr[1] - arr[array_length(arr, 1)]
           END;
$$;


-- ===========================================================================
-- Lines
-- ===========================================================================
CREATE TABLE locations
(
    location   text PRIMARY KEY CHECK (location = btrim(location) AND location <> ''),
    enabled    boolean     DEFAULT true  NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL
);

-- two spellings of one line ("Line 13" / "LINE 13") are one line too many
CREATE UNIQUE INDEX locations_spelling_key ON locations (lower(location));


-- ===========================================================================
-- Cameras
-- ===========================================================================
CREATE TABLE cameras
(
    id            serial PRIMARY KEY,
    code          text NOT NULL UNIQUE,
    name          text NOT NULL,
    station_code  text,
    station_label text,
    location      text NOT NULL REFERENCES locations (location),
    enabled       boolean     DEFAULT true NOT NULL,
    defect_labels text[]      DEFAULT ARRAY ['defect_1', 'defect_2', 'defect_3', 'defect_4', 'defect_5', 'defect_6']::text[],
    created_at    timestamptz DEFAULT now() NOT NULL,
    updated_at    timestamptz DEFAULT now() NOT NULL
);

-- current state, one row per camera
CREATE TABLE camera_defect
(
    id             serial PRIMARY KEY,
    code           text NOT NULL UNIQUE,
    name           text NOT NULL,
    station_code   text,
    station_label  text,
    location       text NOT NULL REFERENCES locations (location),
    created_at     timestamptz,
    updated_at     timestamptz DEFAULT now() NOT NULL,
    batch_id       integer     DEFAULT 0 NOT NULL,
    defect_array   integer[]   DEFAULT '{0,0,0,0,0,0}'::integer[],
    max_defect     integer GENERATED ALWAYS AS (array_max(defect_array)) STORED,
    image_path_arr text[]
);

CREATE INDEX idx_camera_defect_code_batch ON camera_defect (lower(code) ASC, batch_id DESC);
CREATE INDEX idx_camera_defect_location ON camera_defect (location);

-- historian, one row per camera per finished batch.
-- No foreign key on location: history keeps the spelling it was written with.
CREATE TABLE camera_defect_logs
(
    id            bigserial PRIMARY KEY,
    camera_id     integer REFERENCES camera_defect (id) ON DELETE CASCADE,
    code          text NOT NULL,
    name          text NOT NULL,
    station_code  text,
    station_label text,
    location      text,
    batch_id      integer     DEFAULT 0 NOT NULL,
    defect_array  integer[]   NOT NULL,
    created_at    timestamptz,
    updated_at    timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX idx_camera_defect_logs_code_batch ON camera_defect_logs (lower(code) ASC, batch_id DESC);
CREATE INDEX idx_camera_defect_logs_line_batch ON camera_defect_logs (location, batch_id);
-- Every report block windows this table on created_at; without this index each
-- of them is a sequential scan of the whole historian.
CREATE INDEX idx_camera_defect_logs_created_at ON camera_defect_logs (created_at);

-- the historian pivoted: one row per line and batch, one column per camera position.
-- A line with more than six cameras needs a camera_7 ... column here; until then
-- those cameras are kept in camera_defect_logs only, with a warning.
CREATE TABLE camera_batch_work
(
    batch_id   bigint NOT NULL,
    status     text,
    created_at timestamptz,
    updated_at timestamptz DEFAULT now(),
    camera_1   jsonb,
    camera_2   jsonb,
    camera_3   jsonb,
    camera_4   jsonb,
    camera_5   jsonb,
    camera_6   jsonb,
    location   text   NOT NULL,
    CONSTRAINT camera_batch_work_pk PRIMARY KEY (location, batch_id)
);


-- ===========================================================================
-- Speed tables
-- ===========================================================================
CREATE TABLE camera_defect_speed
(
    id            bigserial PRIMARY KEY,
    code          varchar(50) NOT NULL UNIQUE,
    location      text        NOT NULL REFERENCES locations (location),
    created_at    timestamptz,
    updated_at    timestamptz DEFAULT now(),
    batch_id      bigint      DEFAULT 0,
    defect_1      int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(defect_1, 1) = 7),
    defect_2      int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(defect_2, 1) = 7),
    defect_3      int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(defect_3, 1) = 7),
    defect_4      int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(defect_4, 1) = 7),
    defect_5      int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(defect_5, 1) = 7),
    defect_6      int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(defect_6, 1) = 7),
    speed_in_time integer[] GENERATED ALWAYS AS (
        ARRAY [
            calc_speed_in_time_dif(defect_1),
            calc_speed_in_time_dif(defect_2),
            calc_speed_in_time_dif(defect_3),
            calc_speed_in_time_dif(defect_4),
            calc_speed_in_time_dif(defect_5),
            calc_speed_in_time_dif(defect_6)
            ]) STORED
);

CREATE TABLE camera_count_speed
(
    id                bigserial PRIMARY KEY,
    code              varchar(50) NOT NULL UNIQUE,
    location          text        NOT NULL REFERENCES locations (location),
    created_at        timestamptz,
    updated_at        timestamptz DEFAULT now(),
    batch_id          bigint      DEFAULT 0,
    count_spd1        int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(count_spd1, 1) = 7),
    count_total       int GENERATED ALWAYS AS (count_spd1[1]) STORED,
    count_plc         int   DEFAULT 0,
    count_spd_plc     int[] DEFAULT array [0,0,0,0,0,0,0]::int[] CHECK (array_length(count_spd_plc, 1) = 7),
    speed_in_time     integer[] GENERATED ALWAYS AS (ARRAY [calc_speed_in_time_dif(count_spd1)]) STORED,
    speed_in_time_plc integer[] GENERATED ALWAYS AS (ARRAY [calc_speed_in_time_dif(count_spd_plc)]) STORED
);

CREATE INDEX idx_camera_defect_speed_location ON camera_defect_speed (location);
CREATE INDEX idx_camera_count_speed_location ON camera_count_speed (location);

CREATE TABLE camera_defect_ratio
(
    id           serial PRIMARY KEY,
    code         text NOT NULL UNIQUE,
    updated_at   timestamptz      DEFAULT CURRENT_TIMESTAMP,
    defect_1_pct double precision DEFAULT 0.0,
    defect_2_pct double precision DEFAULT 0.0,
    defect_3_pct double precision DEFAULT 0.0,
    defect_4_pct double precision DEFAULT 0.0,
    defect_5_pct double precision DEFAULT 0.0,
    defect_6_pct double precision DEFAULT 0.0,
    max_defect   integer          DEFAULT 0,
    count_total  integer          DEFAULT 0,
    count_plc    integer          DEFAULT 0,
    max_ratio    double precision GENERATED ALWAYS AS (
        COALESCE(((max_defect::numeric * 100::numeric) / NULLIF(count_plc, 0)::numeric), 0::numeric)) STORED
);


-- ===========================================================================
-- Hourly production log
-- ===========================================================================
CREATE TABLE production_hourly_log
(
    id           bigserial PRIMARY KEY,
    location     text,
    code         text,
    period_start timestamp   NOT NULL,
    period_end   timestamp GENERATED ALWAYS AS (period_start + interval '1 hour') STORED,
    batch_id     bigint      DEFAULT 0,
    count_total  integer     NOT NULL DEFAULT 0 CHECK (count_total >= 0),
    defect_total integer     NOT NULL DEFAULT 0 CHECK (defect_total >= 0),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT production_hourly_log_hour_start CHECK (date_trunc('hour', period_start) = period_start),
    CONSTRAINT production_hourly_log_line_hour UNIQUE (code, period_start, batch_id)
);

CREATE INDEX production_hourly_log_period_idx ON production_hourly_log (period_start);
CREATE INDEX production_hourly_log_batch_idx ON production_hourly_log (batch_id);


-- ===========================================================================
-- PLC speed log, read by v_batch_production_summary.
-- INFERRED: no original script defines this table; the columns are the ones the
-- view reads, plus `location`. Compare with the live table before relying on it.
-- Its writer has to send `location`.
-- ===========================================================================
CREATE TABLE camera_speed_logs
(
    id           bigserial PRIMARY KEY,
    batch_id     integer     NOT NULL DEFAULT 0,
    station_code text        NOT NULL,
    location     text        NOT NULL REFERENCES locations (location),
    count_plc    integer     NOT NULL DEFAULT 0,
    updated_at   timestamptz          DEFAULT now()
);

CREATE INDEX idx_camera_speed_logs_line_batch ON camera_speed_logs (location, batch_id, station_code);


-- ===========================================================================
-- SKU tables
-- ===========================================================================
CREATE TABLE sku_camerasetting
(
    id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku                 varchar                             NOT NULL,
    location            varchar                             NOT NULL,
    version             integer   DEFAULT 1                 NOT NULL,
    created_at          timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
    event_time          timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
    threshold1          integer,
    threshold2          integer,
    filter_s1           integer,
    filter_s2           integer,
    stick_mm            double precision,
    filter_mm           double precision,
    tolerance_stick_mm  double precision,
    edge1               varchar(100),
    edge2               varchar(100),
    edge3               varchar(100),
    edge4               varchar(100),
    tolerance_filter_mm double precision,
    CONSTRAINT sku_camerasetting_profile_key UNIQUE (sku, location, version)
);

-- one row per SKU per line; at most one of a line's rows is 'on process'
CREATE TABLE sku_machine
(
    id                        integer GENERATED ALWAYS AS IDENTITY (MINVALUE 0) PRIMARY KEY,
    sku                       varchar                                          NOT NULL,
    datecode                  varchar,
    location                  varchar                                          NOT NULL REFERENCES locations (location),
    status_code               varchar(20) DEFAULT 'pending'::character varying NOT NULL
        CONSTRAINT status_code_check
            CHECK ((status_code)::text = ANY
                   (ARRAY [('pending'::character varying)::text, ('on process'::character varying)::text])),
    start_at                  timestamp,
    stop_at                   timestamp,
    batch_id                  integer,
    threshold1                integer,
    threshold2                integer,
    filter_s1                 integer,
    filter_s2                 integer,
    stick_mm                  double precision,
    filter_mm                 double precision,
    tolerance_stick_mm        double precision,
    edge1                     varchar(100),
    edge2                     varchar(100),
    calibration_data          json,
    edge3                     varchar(100),
    edge4                     varchar(100),
    model_current             text,
    tolerance_filter_mm       double precision,
    roll_change               boolean DEFAULT false,
    roll_distance             integer,
    status_image              text,
    filter_width_mm           double precision,
    stick_width_mm            double precision,
    tolerance_filter_width_mm double precision,
    tolerance_stick_width_mm  double precision,
    edge5                     varchar(100),
    edge6                     varchar(100),
    edge7                     varchar(100),
    edge8                     varchar(100),
    threshold3                integer,
    threshold4                integer,
    filter_s3                 integer,
    filter_s4                 integer,
    confirmmodel_s1_1         varchar(100),
    confirmmodel_s1_2         varchar(100),
    confirmmodel_s2_3         varchar(100),
    confirmmodel_s3           varchar(100),
    confirmmodel              boolean,
    UNIQUE (sku, location)
);

CREATE INDEX sku_machine_sku_location_batch_idx ON sku_machine (sku, location, batch_id);
CREATE UNIQUE INDEX sku_machine_one_active_per_location_idx
    ON sku_machine (lower(btrim(location::text)))
    WHERE ((status_code)::text = 'on process'::text);

CREATE TABLE sku_setting
(
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku          varchar                             NOT NULL,
    tag_name     varchar                             NOT NULL,
    location     varchar                             NOT NULL,
    version      integer   DEFAULT 1                 NOT NULL
        CONSTRAINT sku_setting_version_check CHECK (version > 0),
    zone_no      smallint                            NOT NULL
        CONSTRAINT sku_setting_zone_check CHECK (zone_no = ANY (ARRAY [1, 2])),
    set_setpoint integer                             NOT NULL,
    set_high     integer                             NOT NULL,
    set_low      integer                             NOT NULL,
    created_at   timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
    event_time   timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
    active       boolean   DEFAULT true              NOT NULL,
    CONSTRAINT sku_setting_profile_tag_key UNIQUE (location, sku, version, tag_name),
    CONSTRAINT sku_setting_names_check
        CHECK ((btrim((sku)::text) <> ''::text) AND (btrim((tag_name)::text) <> ''::text) AND
               (btrim((location)::text) <> ''::text)),
    CONSTRAINT sku_setting_values_check CHECK ((set_low <= set_setpoint) AND (set_setpoint <= set_high))
);


-- ===========================================================================
-- Trigger functions
--
-- Triggers of the same timing fire in name order, so the names are unchanged
-- from the single-line version.
-- ===========================================================================

-- A finished batch goes to the historian; the live array restarts at zero.
CREATE FUNCTION fn_log_camera_defect_history() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
DECLARE
    arr_len integer;
BEGIN
    IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
        INSERT INTO camera_defect_logs (camera_id, code, name, station_code, station_label, location,
                                        batch_id, defect_array, created_at, updated_at)
        VALUES (OLD.id, OLD.code, OLD.name, OLD.station_code, OLD.station_label, OLD.location,
                OLD.batch_id, OLD.defect_array, OLD.created_at, NOW());

        arr_len := array_length(OLD.defect_array, 1);
        IF arr_len IS NOT NULL AND arr_len > 0 THEN
            NEW.defect_array := array_fill(0, ARRAY [arr_len]);
        ELSE
            NEW.defect_array := '{0,0,0,0,0,0}'::integer[];
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- Pivot the historian row into camera_batch_work, keyed by line and batch.
-- The column comes from the camera's position name: 'Camera 1' -> camera_1.
CREATE FUNCTION fn_sync_camera_batch_work() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
DECLARE
    v_col text := lower(replace(NEW.name, ' ', '_'));
BEGIN
    EXECUTE format('
        INSERT INTO camera_batch_work AS w (location, batch_id, %1$I, created_at, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (location, batch_id) DO UPDATE
        SET %1$I = EXCLUDED.%1$I,
            created_at = LEAST(w.created_at, EXCLUDED.created_at),
            updated_at = NOW()', v_col)
        USING NEW.location, NEW.batch_id, to_jsonb(NEW.defect_array),
            COALESCE(NEW.created_at, NEW.updated_at);

    RETURN NEW;
EXCEPTION
    -- a camera without a column must not roll back the whole line's batch change
    WHEN undefined_column THEN
        RAISE WARNING 'camera_batch_work has no column "%" (camera %): not pivoted', v_col, NEW.code;
        RETURN NEW;
END;
$$;

-- keep count_spd_plc[1] equal to count_plc
CREATE FUNCTION fn_sync_count_plc() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    NEW.count_spd_plc[1] := NEW.count_plc;
    RETURN NEW;
END;
$$;

CREATE FUNCTION reset_defect_counts_on_batch_change() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
        NEW.defect_1 := '{0,0,0,0,0,0,0}';
        NEW.defect_2 := '{0,0,0,0,0,0,0}';
        NEW.defect_3 := '{0,0,0,0,0,0,0}';
        NEW.defect_4 := '{0,0,0,0,0,0,0}';
        NEW.defect_5 := '{0,0,0,0,0,0,0}';
        NEW.defect_6 := '{0,0,0,0,0,0,0}';
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION reset_total_counts_on_batch_change() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
        NEW.count_spd1 := '{0,0,0,0,0,0,0}';
        NEW.count_plc := 0;
    END IF;

    RETURN NEW;
END;
$$;

-- defect speed / count speed, paired by camera code
CREATE FUNCTION sync_camera_defect_ratio() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    INSERT INTO camera_defect_ratio (code, updated_at, defect_1_pct, defect_2_pct, defect_3_pct,
                                     defect_4_pct, defect_5_pct, defect_6_pct)
    SELECT c.code,
           now(),
           COALESCE(d.speed_in_time[1]::double precision / NULLIF(c.speed_in_time[1], 0) * 100, 0),
           COALESCE(d.speed_in_time[2]::double precision / NULLIF(c.speed_in_time[2], 0) * 100, 0),
           COALESCE(d.speed_in_time[3]::double precision / NULLIF(c.speed_in_time[3], 0) * 100, 0),
           COALESCE(d.speed_in_time[4]::double precision / NULLIF(c.speed_in_time[4], 0) * 100, 0),
           COALESCE(d.speed_in_time[5]::double precision / NULLIF(c.speed_in_time[5], 0) * 100, 0),
           COALESCE(d.speed_in_time[6]::double precision / NULLIF(c.speed_in_time[6], 0) * 100, 0)
    FROM camera_count_speed c
             LEFT JOIN camera_defect_speed d ON d.code = c.code
    WHERE c.code = NEW.code
    ON CONFLICT (code) DO UPDATE SET updated_at   = excluded.updated_at,
                                     defect_1_pct = excluded.defect_1_pct,
                                     defect_2_pct = excluded.defect_2_pct,
                                     defect_3_pct = excluded.defect_3_pct,
                                     defect_4_pct = excluded.defect_4_pct,
                                     defect_5_pct = excluded.defect_5_pct,
                                     defect_6_pct = excluded.defect_6_pct;
    RETURN NEW;
END;
$$;

CREATE FUNCTION sync_camera_defect_max_ratio() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
DECLARE
    v_code        text;
    v_count_total int;
    v_count_plc   int;
    v_max_defect  int;
BEGIN
    -- NEW is null on DELETE
    v_code := COALESCE(NEW.code, OLD.code);

    SELECT count_total, count_plc INTO v_count_total, v_count_plc FROM camera_count_speed WHERE code = v_code;
    SELECT max_defect INTO v_max_defect FROM camera_defect WHERE code = v_code;

    IF v_count_total IS NOT NULL OR v_max_defect IS NOT NULL THEN
        INSERT INTO camera_defect_ratio (code, count_total, count_plc, max_defect)
        VALUES (v_code, COALESCE(v_count_total, 0), COALESCE(v_count_plc, 0), COALESCE(v_max_defect, 0))
        ON CONFLICT (code) DO UPDATE
            SET count_total = EXCLUDED.count_total,
                count_plc   = EXCLUDED.count_plc,
                max_defect  = EXCLUDED.max_defect;
    END IF;

    -- AFTER trigger: the return value is ignored, but there must always be one
    RETURN NULL;
END;
$$;

CREATE FUNCTION fn_sync_production_hourly_log() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
DECLARE
    v_period_start timestamp;
    v_location     text;
    v_count_total  integer;
    v_defect_total integer;
BEGIN
    v_period_start := date_trunc('hour', NEW.updated_at);

    SELECT COALESCE(cs.count_total, 0), cs.location
    INTO v_count_total, v_location
    FROM camera_count_speed cs
    WHERE cs.code = NEW.code;

    SELECT COALESCE(cd.max_defect, 0)
    INTO v_defect_total
    FROM camera_defect cd
    WHERE cd.code = NEW.code;

    IF v_location IS NULL AND TG_TABLE_NAME = 'camera_defect' THEN
        v_location := NEW.location;
    END IF;

    INSERT INTO production_hourly_log (location, code, period_start, batch_id, count_total, defect_total, updated_at)
    VALUES (v_location, NEW.code, v_period_start, NEW.batch_id,
            COALESCE(v_count_total, 0), COALESCE(v_defect_total, 0), clock_timestamp())
    ON CONFLICT (code, period_start, batch_id)
        DO UPDATE SET location     = EXCLUDED.location,
                      count_total  = EXCLUDED.count_total,
                      defect_total = EXCLUDED.defect_total,
                      updated_at   = EXCLUDED.updated_at;

    RETURN NEW;
END;
$$;

CREATE FUNCTION set_created_at() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
        NEW.created_at = NOW();
    END IF;

    RETURN NEW;
END;
$$;

-- Push a line's batch number to its cameras. A queued (not running) SKU row is
-- ignored while another SKU on the line is running.
CREATE FUNCTION sync_batch_id() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    IF NEW.status_code <> 'on process' AND EXISTS (SELECT 1
                                                   FROM sku_machine
                                                   WHERE location = NEW.location
                                                     AND status_code = 'on process') THEN
        RETURN NEW;
    END IF;

    UPDATE camera_count_speed SET batch_id = NEW.batch_id WHERE location = NEW.location;
    UPDATE camera_defect_speed SET batch_id = NEW.batch_id WHERE location = NEW.location;
    UPDATE camera_defect SET batch_id = NEW.batch_id WHERE location = NEW.location;

    RETURN NEW;
END;
$$;

-- A line is pending when it has no 'on process' SKU row (none at all included):
-- whatever is written to its cameras is replaced with zeroes.
CREATE FUNCTION enforce_pending_values() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    -- FOR SHARE: the line cannot be stopped under a write that is in flight
    PERFORM 1
    FROM sku_machine t
    WHERE t.location = NEW.location
      AND t.status_code = 'on process'
        FOR SHARE;

    IF NOT FOUND THEN
        NEW := jsonb_populate_record(NEW, TG_ARGV[0]::jsonb);
    END IF;

    RETURN NEW;
END;
$$;

-- Zero a line's live values when it stops. Queuing another SKU is not stopping.
CREATE FUNCTION reset_pending_defect_arrays() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
DECLARE
    i     integer;
    zeros integer[] := array_fill(0, ARRAY [7]);
BEGIN
    IF EXISTS (SELECT 1 FROM sku_machine WHERE location = NEW.location AND status_code = 'on process') THEN
        RETURN NEW;
    END IF;

    UPDATE camera_defect
    SET defect_array = array [0,0,0,0,0,0]
    WHERE location = NEW.location
      AND defect_array IS DISTINCT FROM array [0,0,0,0,0,0];

    FOR i IN 1..6
        LOOP
            EXECUTE format('UPDATE camera_defect_speed SET %I = $1 WHERE location = $2', 'defect_' || i)
                USING zeros, NEW.location;
        END LOOP;

    UPDATE camera_count_speed
    SET count_spd1 = array [0,0,0,0,0,0,0]
    WHERE location = NEW.location;

    RETURN NEW;
END;
$$;

CREATE FUNCTION set_updated_at() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


-- ===========================================================================
-- Triggers
-- ===========================================================================
CREATE TRIGGER trg_camera_defect_history
    BEFORE UPDATE ON camera_defect
    FOR EACH ROW EXECUTE FUNCTION fn_log_camera_defect_history();

CREATE TRIGGER trg_sync_camera_batch_work
    AFTER INSERT ON camera_defect_logs
    FOR EACH ROW EXECUTE FUNCTION fn_sync_camera_batch_work();

CREATE TRIGGER trg_sync_count_plc
    BEFORE INSERT OR UPDATE OF count_plc, count_spd_plc ON camera_count_speed
    FOR EACH ROW EXECUTE FUNCTION fn_sync_count_plc();

CREATE TRIGGER trigger_reset_defects
    BEFORE UPDATE ON camera_defect_speed
    FOR EACH ROW EXECUTE FUNCTION reset_defect_counts_on_batch_change();

CREATE TRIGGER trigger_reset_defects
    BEFORE UPDATE ON camera_count_speed
    FOR EACH ROW EXECUTE FUNCTION reset_total_counts_on_batch_change();

CREATE TRIGGER trg_sync_defect_ratio_count
    AFTER INSERT OR UPDATE ON camera_count_speed
    FOR EACH ROW EXECUTE FUNCTION sync_camera_defect_ratio();

CREATE TRIGGER trg_sync_defect_ratio_defect
    AFTER INSERT OR UPDATE ON camera_defect_speed
    FOR EACH ROW EXECUTE FUNCTION sync_camera_defect_ratio();

CREATE TRIGGER trg_sync_camera_defect_max_ratio
    AFTER INSERT OR UPDATE OR DELETE ON camera_count_speed
    FOR EACH ROW EXECUTE FUNCTION sync_camera_defect_max_ratio();

CREATE TRIGGER trg_sync_camera_defect_max_ratio
    AFTER INSERT OR UPDATE OR DELETE ON camera_defect
    FOR EACH ROW EXECUTE FUNCTION sync_camera_defect_max_ratio();

CREATE TRIGGER trg_sync_production_count_speed
    AFTER INSERT OR UPDATE ON camera_count_speed
    FOR EACH ROW EXECUTE FUNCTION fn_sync_production_hourly_log();

CREATE TRIGGER trg_sync_production_defect
    AFTER INSERT OR UPDATE ON camera_defect
    FOR EACH ROW EXECUTE FUNCTION fn_sync_production_hourly_log();

CREATE TRIGGER trigger_set_created_at
    BEFORE UPDATE OF batch_id ON camera_defect
    FOR EACH ROW EXECUTE FUNCTION set_created_at();

CREATE TRIGGER trigger_set_created_at
    BEFORE UPDATE OF batch_id ON camera_defect_speed
    FOR EACH ROW EXECUTE FUNCTION set_created_at();

CREATE TRIGGER trigger_set_created_at
    BEFORE UPDATE OF batch_id ON camera_count_speed
    FOR EACH ROW EXECUTE FUNCTION set_created_at();

CREATE TRIGGER trg_sync_batch_id
    AFTER UPDATE OF location, batch_id ON sku_machine
    FOR EACH ROW
    WHEN (OLD.location IS DISTINCT FROM NEW.location OR OLD.batch_id IS DISTINCT FROM NEW.batch_id)
EXECUTE FUNCTION sync_batch_id();

CREATE TRIGGER trg_enforce_pending_values
    BEFORE INSERT OR UPDATE ON camera_defect
    FOR EACH ROW EXECUTE FUNCTION enforce_pending_values('{"defect_array": [0,0,0,0,0,0]}');

CREATE TRIGGER trg_enforce_pending_values
    BEFORE INSERT OR UPDATE ON camera_defect_speed
    FOR EACH ROW EXECUTE FUNCTION enforce_pending_values(
        '{
            "defect_1": [0,0,0,0,0,0,0],
            "defect_2": [0,0,0,0,0,0,0],
            "defect_3": [0,0,0,0,0,0,0],
            "defect_4": [0,0,0,0,0,0,0],
            "defect_5": [0,0,0,0,0,0,0],
            "defect_6": [0,0,0,0,0,0,0]
        }');

CREATE TRIGGER trg_enforce_pending_values
    BEFORE INSERT OR UPDATE ON camera_count_speed
    FOR EACH ROW EXECUTE FUNCTION enforce_pending_values('{"count_spd1": [0,0,0,0,0,0,0]}');

CREATE TRIGGER trg_reset_pending_defect_arrays
    AFTER INSERT OR UPDATE ON sku_machine
    FOR EACH ROW
    WHEN (NEW.status_code = 'pending')
EXECUTE FUNCTION reset_pending_defect_arrays();

-- updated_at on every table that has had it maintained
DO
$$
    DECLARE
        t text;
    BEGIN
        FOREACH t IN ARRAY ARRAY ['cameras', 'camera_defect', 'camera_defect_logs', 'camera_batch_work',
            'camera_count_speed', 'camera_defect_speed', 'camera_defect_ratio','sku_compare','sku_mastercode']
            LOOP
                EXECUTE format('CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON %I
                                FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t);
            END LOOP;
    END;
$$;


-- ===========================================================================
-- Live view
-- ===========================================================================
CREATE VIEW v_camera_defect_live AS
WITH slot AS (SELECT d.id                                                 AS camera_defect_id,
                     COALESCE(c.defect_labels[s.idx], 'defect_' || s.idx) AS label_name,
                     COALESCE(d.defect_array[s.idx], 0)                   AS defect_count
              FROM camera_defect d
                       LEFT JOIN cameras c ON c.code = d.code
                       CROSS JOIN LATERAL generate_series(
                      1,
                      GREATEST(COALESCE(array_length(c.defect_labels, 1), 0),
                               COALESCE(array_length(d.defect_array, 1), 0))) AS s(idx)),
     defects AS (SELECT camera_defect_id, jsonb_object_agg(label_name, defect_count) AS defects
                 FROM (SELECT camera_defect_id, label_name, SUM(defect_count)::integer AS defect_count
                       FROM slot
                       GROUP BY camera_defect_id, label_name) folded
                 GROUP BY camera_defect_id)
SELECT d.id                                                      AS camera_defect_id,
       d.code                                                    AS camera_code,
       d.name                                                    AS camera_name,
       d.batch_id,
       COALESCE(j.defects, '{}'::jsonb)                          AS defects,
       (SELECT COALESCE(SUM(s), 0) FROM unnest(d.defect_array) s) AS total_defects,
       d.updated_at,
       d.location
FROM camera_defect d
         LEFT JOIN defects j ON j.camera_defect_id = d.id;


-- ===========================================================================
-- Adding a line
--
--   SELECT vision_data.add_location('Line 14', '14');
--
-- Creates the line, six cameras (CAM001-14 ... CAM006-14, stations 001-006) and
-- their current-state rows. Safe to run again. Then add the line's sku_machine
-- rows: until one is 'on process' its counts stay zero.
-- ===========================================================================
CREATE FUNCTION add_location(p_location text, p_suffix text) RETURNS void
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
DECLARE
    v_codes text[];
    v_taken text;
BEGIN
    SELECT array_agg('CAM00' || n || '-' || p_suffix ORDER BY n) INTO v_codes FROM generate_series(1, 6) n;

    SELECT string_agg(code, ', ' ORDER BY code)
    INTO v_taken
    FROM cameras
    WHERE code = ANY (v_codes)
      AND location <> p_location;
    IF v_taken IS NOT NULL THEN
        RAISE EXCEPTION 'camera codes already used by another line: %', v_taken;
    END IF;

    INSERT INTO locations (location) VALUES (p_location) ON CONFLICT (location) DO NOTHING;

    INSERT INTO cameras (code, name, station_code, station_label, location)
    SELECT v_codes[n], 'Camera ' || n, 'STATION00' || n, 'Station ' || n, p_location
    FROM generate_series(1, 6) n
    ON CONFLICT (code) DO NOTHING;

    INSERT INTO camera_defect (code, name, station_code, station_label, location)
    SELECT v_codes[n], 'Camera ' || n, 'STATION00' || n, 'Station ' || n, p_location
    FROM generate_series(1, 6) n
    ON CONFLICT (code) DO NOTHING;

    INSERT INTO camera_defect_speed (code, location)
    SELECT unnest(v_codes), p_location
    ON CONFLICT (code) DO NOTHING;

    INSERT INTO camera_count_speed (code, location)
    SELECT unnest(v_codes), p_location
    ON CONFLICT (code) DO NOTHING;

    -- inserting the rows above logs an empty hour; a new camera has not reported yet
    DELETE FROM production_hourly_log
    WHERE code = ANY (v_codes)
      AND updated_at >= now()
      AND count_total = 0
      AND defect_total = 0;
END;
$$;

SELECT add_location('Line 13', '13');


-- ===========================================================================
-- Ownership
-- ===========================================================================
ALTER FUNCTION array_max(anyarray) OWNER TO postgres;
ALTER FUNCTION fn_log_camera_defect_history() OWNER TO postgres;
ALTER FUNCTION sync_camera_defect_max_ratio() OWNER TO postgres;
ALTER FUNCTION set_updated_at() OWNER TO postgres;
ALTER TABLE locations OWNER TO postgres;
ALTER TABLE cameras OWNER TO postgres;
ALTER TABLE camera_defect OWNER TO postgres;
ALTER TABLE camera_defect_logs OWNER TO postgres;
ALTER TABLE camera_batch_work OWNER TO postgres;
ALTER TABLE camera_defect_ratio OWNER TO postgres;
ALTER TABLE camera_speed_logs OWNER TO postgres;
ALTER TABLE sku_camerasetting OWNER TO postgres;
ALTER TABLE sku_machine OWNER TO postgres;
ALTER TABLE sku_setting OWNER TO postgres;

COMMIT;


-- ===========================================================================
-- Alert messages (disabled, as in the single-line script)
-- ===========================================================================
-- CREATE TABLE IF NOT EXISTS vision_data.alert_messages
-- (
--     id          bigserial PRIMARY KEY,
--     location    text,
--     created_at  timestamptz DEFAULT now() NOT NULL,
--     code        text,
--     message     text        NOT NULL,
--     severity    text        DEFAULT 'info' NOT NULL,
--     batch_id    integer     DEFAULT 0 NOT NULL,
--     source      text        DEFAULT 'analysis' NOT NULL,
--     role_id     integer
-- );
--
-- ALTER TABLE vision_data.alert_messages OWNER TO postgres;
--
-- -- The trend reads a time window, all lines or the filtered ones.
-- CREATE INDEX IF NOT EXISTS idx_alert_messages_created_at
--     ON vision_data.alert_messages (created_at);
-- CREATE INDEX IF NOT EXISTS idx_alert_messages_location_created_at
--     ON vision_data.alert_messages (location, created_at);
-- CREATE OR REPLACE FUNCTION vision_data.fn_alert_messages_guard()
--     RETURNS trigger AS $$
-- BEGIN
--     NEW.message  := btrim(NEW.message);
--     IF NEW.message = '' THEN
--         RAISE EXCEPTION 'alert_messages.message is empty';
--     END IF;
--     NEW.severity := btrim(NEW.severity);
--     NEW.location := nullif(btrim(NEW.location), '');
--     NEW.code     := nullif(btrim(NEW.code), '');
--     IF NEW.created_at > now() + interval '10 minutes' THEN
--         RAISE EXCEPTION 'alert_messages.created_at % is in the future', NEW.created_at
--             USING HINT = 'Was a local time sent without its time zone? Send an offset '
--                          '(e.g. 2026-10-18 14:00:00+07) or SET TIME ZONE ''Asia/Bangkok'' first.';
--     END IF;
--     RETURN NEW;
-- END;
-- $$ LANGUAGE plpgsql;
--
-- DROP TRIGGER IF EXISTS trg_alert_messages_guard ON vision_data.alert_messages;
-- CREATE TRIGGER trg_alert_messages_guard
--     BEFORE INSERT OR UPDATE ON vision_data.alert_messages
--     FOR EACH ROW
-- EXECUTE FUNCTION vision_data.fn_alert_messages_guard();
