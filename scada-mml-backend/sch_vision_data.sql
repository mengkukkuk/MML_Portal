--create database mmldata;

CREATE SCHEMA IF NOT EXISTS vision_data;

--array_max
create or replace function vision_data.array_max(arr anyarray) returns anyelement
    immutable
    language sql
as
$$
SELECT MAX(val) FROM UNNEST(arr) AS val;
$$;

alter function vision_data.array_max(anyarray) owner to postgres;

-- 1. Table: cameras
CREATE TABLE IF NOT EXISTS vision_data.cameras
(
    id             serial PRIMARY KEY,
    code           text NOT NULL UNIQUE,
    name           text NOT NULL,
    station_code   text,
    station_label  text,
    location       text,
    enabled        boolean DEFAULT true NOT NULL,
    defect_labels  text[] DEFAULT ARRAY['defect_1', 'defect_2', 'defect_3', 'defect_4', 'defect_5', 'defect_6']::text[],
    created_at     timestamptz DEFAULT now() NOT NULL,
    updated_at     timestamptz DEFAULT now() NOT NULL
);

ALTER TABLE vision_data.cameras OWNER TO postgres;

-- 2. Table: camera_defect (Current State)
CREATE TABLE IF NOT EXISTS vision_data.camera_defect
(
    id            serial PRIMARY KEY,
    code          text NOT NULL UNIQUE,
    name          text NOT NULL,
    station_code  text,
    station_label text,
    location      text,
    created_at    timestamptz ,
    updated_at    timestamptz DEFAULT now() NOT NULL,
    batch_id      integer DEFAULT 0 NOT NULL,
    defect_array  integer[] DEFAULT '{0,0,0,0,0,0}'::integer[],
    max_defect    integer generated always as (array_max(defect_array)) stored,
    image_path_arr    text[]
);

ALTER TABLE vision_data.camera_defect OWNER TO postgres;

CREATE INDEX IF NOT EXISTS idx_camera_defect_code_batch
    ON vision_data.camera_defect (lower(code) ASC, batch_id DESC);

-- 3. Table: camera_defect_logs (Historian Log)
CREATE TABLE IF NOT EXISTS vision_data.camera_defect_logs
(
    id            bigserial PRIMARY KEY,
    camera_id     integer REFERENCES vision_data.camera_defect(id) ON DELETE CASCADE,
    code          text NOT NULL,
    name          text NOT NULL,
    station_code  text,
    station_label text,
    location      text,
    batch_id      integer DEFAULT 0 NOT NULL,
    defect_array  integer[] NOT NULL,
    created_at    timestamptz ,
    updated_at    timestamptz DEFAULT now() NOT NULL
);

ALTER TABLE vision_data.camera_defect_logs OWNER TO postgres;

--4.
create table vision_data.camera_batch_work
(
    batch_id   bigint constraint camera_batch_work_pk primary key,
    status     text,
    created_at timestamp with time zone ,
    updated_at timestamp with time zone default now(),
    camera_1   jsonb,
    camera_2   jsonb,
    camera_3   jsonb,
    camera_4   jsonb,
    camera_5   jsonb,
    camera_6   jsonb
);

alter table vision_data.camera_batch_work
    owner to postgres;

CREATE INDEX IF NOT EXISTS idx_camera_defect_logs_code_batch
    ON vision_data.camera_defect_logs (lower(code) ASC, batch_id DESC);

-- Every report block windows this table on created_at (the Report page's Camera
-- Summary, pareto, defect trend and timeline all scan it); without this index
-- each of those is a sequential scan of the whole historian. The index above
-- cannot serve them: it is on lower(code), and the report filters on code.
CREATE INDEX IF NOT EXISTS idx_camera_defect_logs_created_at
    ON vision_data.camera_defect_logs (created_at);


-- Historian Trigger Function
CREATE OR REPLACE FUNCTION vision_data.fn_log_camera_defect_history()
    RETURNS TRIGGER AS $$
DECLARE
    arr_len integer;
BEGIN
    IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
        INSERT INTO vision_data.camera_defect_logs (
            camera_id, code, name, station_code, station_label, location,
            batch_id, defect_array, created_at, updated_at
        )
        VALUES (
                   OLD.id, OLD.code, OLD.name, OLD.station_code, OLD.station_label, OLD.location,
                   OLD.batch_id, OLD.defect_array, OLD.created_at, NOW()
               );

        arr_len := array_length(OLD.defect_array, 1);
        IF arr_len IS NOT NULL AND arr_len > 0 THEN
            NEW.defect_array := array_fill(0, ARRAY[arr_len]);
        ELSE
            NEW.defect_array := '{0,0,0,0,0}'::integer[];
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION vision_data.fn_log_camera_defect_history() OWNER TO postgres;

-- Historian Trigger
DROP TRIGGER IF EXISTS trg_camera_defect_history ON vision_data.camera_defect;
CREATE TRIGGER trg_camera_defect_history
    BEFORE UPDATE ON vision_data.camera_defect
    FOR EACH ROW
EXECUTE FUNCTION vision_data.fn_log_camera_defect_history();

-- VIEW .v_camera_defect_live
CREATE OR REPLACE VIEW vision_data.v_camera_defect_live AS
WITH slot AS (
    SELECT
        d.id                                      AS camera_defect_id,
        COALESCE(c.defect_labels[s.idx], 'defect_' || s.idx) AS label_name,
        COALESCE(d.defect_array[s.idx], 0)        AS defect_count
    FROM vision_data.camera_defect d
             LEFT JOIN vision_data.cameras c ON c.code = d.code
             CROSS JOIN LATERAL generate_series(
            1,
            GREATEST(
                    COALESCE(array_length(c.defect_labels, 1), 0),
                    COALESCE(array_length(d.defect_array, 1), 0)
            )
                       ) AS s(idx)
),
     defects AS (
         SELECT camera_defect_id, jsonb_object_agg(label_name, defect_count) AS defects
         FROM (
                  SELECT camera_defect_id, label_name, SUM(defect_count)::integer AS defect_count
                  FROM slot
                  GROUP BY camera_defect_id, label_name
              ) folded
         GROUP BY camera_defect_id
     )
SELECT
    d.id AS camera_defect_id,
    d.code AS camera_code,
    d.name AS camera_name,
    d.batch_id,
   --mapping defect_labels to defects
    COALESCE(j.defects, '{}'::jsonb) AS defects,

    (SELECT COALESCE(SUM(s), 0) FROM unnest(d.defect_array) s) AS total_defects,
    d.updated_at
FROM vision_data.camera_defect d
         LEFT JOIN defects j ON j.camera_defect_id = d.id;

-- Batch Work Trigger Function
CREATE OR REPLACE FUNCTION vision_data.fn_sync_camera_batch_work()
    RETURNS TRIGGER AS $$
DECLARE
    v_col_name TEXT;
    v_json_data JSONB;
BEGIN
    v_col_name := LOWER(REPLACE(NEW.name, ' ', '_'));
    v_json_data := to_jsonb(NEW.defect_array);

    EXECUTE format('
        INSERT INTO vision_data.camera_batch_work (batch_id, %I, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (batch_id) DO UPDATE
        SET %I = EXCLUDED.%I,
            updated_at = NOW();
    ', v_col_name, v_col_name, v_col_name)
        USING NEW.batch_id, v_json_data;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sync_camera_batch_work
    AFTER INSERT ON camera_defect_logs
    FOR EACH ROW
EXECUTE FUNCTION fn_sync_camera_batch_work();

-- insert to cameras
INSERT INTO vision_data.cameras (code, name, station_code, station_label, location, enabled)
VALUES ('CAM001-13', 'Camera 1', 'STATION001', 'Station 1', 'Line 13', true),
       ('CAM002-13', 'Camera 2', 'STATION002', 'Station 2', 'Line 13', true),
       ('CAM003-13', 'Camera 3', 'STATION003', 'Station 3', 'Line 13', true),
       ('CAM004-13', 'Camera 4', 'STATION004', 'Station 4', 'Line 13', true),
        ('CAM005-13', 'Camera 5', 'STATION005', 'Station 5', 'Line 13', true),
        ('CAM006-13', 'Camera 6', 'STATION006', 'Station 6', 'Line 13', true)
ON CONFLICT (code) DO NOTHING;

-- insert to camera_defect
insert into vision_data.camera_defect (code, name, station_code, station_label, location)
VALUES ('CAM001-13', 'Camera 1', 'STATION001', 'Station 1', 'Line 13'),
       ('CAM002-13', 'Camera 2', 'STATION002', 'Station 2', 'Line 13'),
       ('CAM003-13', 'Camera 3', 'STATION003', 'Station 3', 'Line 13'),
       ('CAM004-13', 'Camera 4', 'STATION004', 'Station 4', 'Line 13'),
        ('CAM005-13', 'Camera 5', 'STATION005', 'Station 5', 'Line 13'),
        ('CAM006-13', 'Camera 6', 'STATION006', 'Station 6', 'Line 13')
ON CONFLICT (code) DO NOTHING;

-- defect speed and count speed table
CREATE TABLE camera_defect_speed (
     id BIGSERIAL PRIMARY KEY,
     code VARCHAR(50) NOT NULL unique,
     location text NOT NULL,
     created_at TIMESTAMPTZ ,
     updated_at TIMESTAMPTZ DEFAULT NOW(),
     batch_id BIGINT default 0,
     defect_1 INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(defect_1, 1) = 7 ),
     defect_2 INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(defect_2, 1) = 7 ),
     defect_3 INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(defect_3, 1) = 7 ),
     defect_4 INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(defect_4, 1) = 7 ),
     defect_5 INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(defect_5, 1) = 7 ),
     defect_6 INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(defect_6, 1) = 7 )

);

CREATE TABLE camera_count_speed (
    id BIGSERIAL PRIMARY KEY,
    code VARCHAR(50) NOT NULL unique,
    location text NOT NULL,
    created_at TIMESTAMPTZ ,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    batch_id BIGINT default 0,
    count_spd1 INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(count_spd1, 1) = 7 ),
    count_total int generated always as ( count_spd1[1] ),
    count_plc int default 0,
    count_spd_plc INT[] default array[0, 0, 0, 0, 0, 0, 0]::INT[] check ( array_length(count_spd1, 1) = 7 )

);

--INSERT into defect & count speed
INSERT INTO camera_defect_speed (code,location)
VALUES  ('CAM001-13','Line 13'),
        ('CAM002-13','Line 13'),
        ('CAM003-13','Line 13'),
        ('CAM004-13','Line 13'),
        ('CAM005-13','Line 13'),
        ('CAM006-13','Line 13')
ON CONFLICT (code) DO NOTHING;

INSERT INTO camera_count_speed (code,location)
VALUES  ('CAM001-13','Line 13'),
        ('CAM002-13','Line 13'),
        ('CAM003-13','Line 13'),
        ('CAM004-13','Line 13'),
        ('CAM005-13','Line 13'),
        ('CAM006-13','Line 13')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION array_sum(arr int[])
    RETURNS int AS $$
SELECT COALESCE(SUM(x)::int, 0) FROM unnest(arr) AS x;
$$ LANGUAGE sql IMMUTABLE STRICT;

-- speed in time using diff method
CREATE OR REPLACE FUNCTION calc_speed_in_time_dif(arr integer[])
    RETURNS integer AS $$
SELECT CASE
           WHEN arr IS NULL OR
                array_length(arr, 1) IS NULL OR
                array_length(arr, 1) < 2 OR
                arr[array_length(arr, 1)] > arr[1]
                THEN 0
           ELSE arr[1] - arr[array_length(arr, 1)]
           END;
$$ LANGUAGE sql IMMUTABLE;

ALTER TABLE camera_defect_speed
    ADD COLUMN speed_in_time INTEGER[]
        GENERATED ALWAYS AS (
            ARRAY[
                calc_speed_in_time_dif(defect_1),
                calc_speed_in_time_dif(defect_2),
                calc_speed_in_time_dif(defect_3),
                calc_speed_in_time_dif(defect_4),
                calc_speed_in_time_dif(defect_5),
                calc_speed_in_time_dif(defect_6)

                ]
            ) STORED;

ALTER TABLE camera_count_speed
    ADD COLUMN speed_in_time INTEGER[]
        GENERATED ALWAYS AS (
            ARRAY[
                calc_speed_in_time_dif(count_spd1)
                ]
            )STORED;

ALTER TABLE camera_count_speed
    ADD COLUMN speed_in_time_plc INTEGER[]
        GENERATED ALWAYS AS (
            ARRAY[
                calc_speed_in_time_dif(count_spd_plc)
                ]
            )STORED;

-- sync count_plc
CREATE OR REPLACE FUNCTION vision_data.fn_sync_count_plc()
    RETURNS TRIGGER
    LANGUAGE plpgsql
AS $$
BEGIN
    NEW.count_spd_plc[1] := NEW.count_plc;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sync_count_plc
    BEFORE INSERT OR UPDATE OF count_plc, count_spd_plc
    ON vision_data.camera_count_speed
    FOR EACH ROW
EXECUTE FUNCTION vision_data.fn_sync_count_plc();

-- Reset defects speed when batch_id changes
CREATE OR REPLACE FUNCTION reset_defect_counts_on_batch_change()
    RETURNS TRIGGER AS $$
BEGIN
    -- Check if batch_id_str or batch_id_int has changed (handles NULL-safe comparison)
    IF  (NEW.batch_id IS DISTINCT FROM OLD.batch_id) THEN

        NEW.defect_1 := '{0,0,0,0,0,0,0}';
        NEW.defect_2 := '{0,0,0,0,0,0,0}';
        NEW.defect_3 := '{0,0,0,0,0,0,0}';
        NEW.defect_4 := '{0,0,0,0,0,0,0}';
        NEW.defect_5 := '{0,0,0,0,0,0,0}';
        NEW.defect_6 := '{0,0,0,0,0,0,0}';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Reset counts speed when batch_id changes
CREATE TRIGGER trigger_reset_defects
    BEFORE UPDATE ON camera_defect_speed
    FOR EACH ROW
EXECUTE FUNCTION reset_defect_counts_on_batch_change();

CREATE OR REPLACE FUNCTION reset_total_counts_on_batch_change()
    RETURNS TRIGGER AS $$
BEGIN
    IF (NEW.batch_id IS DISTINCT FROM OLD.batch_id) THEN

        NEW.count_spd1 := '{0,0,0,0,0,0,0}';
        NEW.count_plc := 0 ;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_reset_defects
    BEFORE UPDATE ON camera_count_speed
    FOR EACH ROW
EXECUTE FUNCTION reset_total_counts_on_batch_change();

-- Ratio table
create table vision_data.camera_defect_ratio
(
    id           serial
        primary key,
    code         text not null
        unique,
    updated_at   timestamp with time zone default CURRENT_TIMESTAMP,
    defect_1_pct double precision         default 0.0,
    defect_2_pct double precision         default 0.0,
    defect_3_pct double precision         default 0.0,
    defect_4_pct double precision         default 0.0,
    defect_5_pct double precision         default 0.0,
    defect_6_pct double precision         default 0.0,
    max_defect   integer                  default 0,
    count_total  integer                  default 0,
    count_plc    integer                  default 0,
    max_ratio    double precision generated always as (COALESCE(
            (((max_defect)::numeric * (100)::numeric) / (NULLIF(count_plc, 0))::numeric), (0)::numeric)) stored
);

alter table vision_data.camera_defect_ratio
    owner to postgres;

-- Create a ratio function
create or replace function vision_data.sync_camera_defect_ratio()
    returns trigger as $$
begin
    insert into vision_data.camera_defect_ratio (
        code,
        updated_at,
        defect_1_pct,
        defect_2_pct,
        defect_3_pct,
        defect_4_pct,
        defect_5_pct,
        defect_6_pct

    )
    select
        c.code::text as code,
        now() as updated_at,
        case
            when c.speed_in_time[1] = 0 or c.speed_in_time[1] is null then 0
            else (coalesce(d.speed_in_time[1], 0)::double precision / c.speed_in_time[1]::double precision) * 100
            end as defect_1_pct,
        case
            when c.speed_in_time[2] = 0 or c.speed_in_time[2] is null then 0
            else (coalesce(d.speed_in_time[2], 0)::double precision / c.speed_in_time[2]::double precision) * 100
            end as defect_2_pct,
        case
            when c.speed_in_time[3] = 0 or c.speed_in_time[3] is null then 0
            else (coalesce(d.speed_in_time[3], 0)::double precision / c.speed_in_time[3]::double precision) * 100
            end as defect_3_pct,
        case
            when c.speed_in_time[4] = 0 or c.speed_in_time[4] is null then 0
            else (coalesce(d.speed_in_time[4], 0)::double precision / c.speed_in_time[4]::double precision) * 100
            end as defect_4_pct,
        case
            when c.speed_in_time[5] = 0 or c.speed_in_time[5] is null then 0
            else (coalesce(d.speed_in_time[5], 0)::double precision / c.speed_in_time[5]::double precision) * 100
            end as defect_5_pct,
        case
            when c.speed_in_time[6] = 0 or c.speed_in_time[6] is null then 0
            else (coalesce(d.speed_in_time[6], 0)::double precision / c.speed_in_time[6]::double precision) * 100
            end as defect_6_pct
    from vision_data.camera_count_speed c
             left join vision_data.camera_defect_speed d on c.id = d.id
    where c.id = NEW.id
    on conflict (code) do update set
                                 updated_at = excluded.updated_at,
                                 defect_1_pct = excluded.defect_1_pct,
                                 defect_2_pct = excluded.defect_2_pct,
                                 defect_3_pct = excluded.defect_3_pct,
                                 defect_4_pct = excluded.defect_4_pct,
                                 defect_5_pct = excluded.defect_5_pct,
                                 defect_6_pct = excluded.defect_6_pct;
    return NEW;
end;
$$ language plpgsql;

-- 2. Attach Trigger to camera_count_speed
drop trigger if exists trg_sync_defect_ratio_count on camera_count_speed;
create trigger trg_sync_defect_ratio_count
    after insert or update on camera_count_speed
    for each row
execute function sync_camera_defect_ratio();

-- 3. Attach Trigger to camera_defect_speed
drop trigger if exists trg_sync_defect_ratio_defect on camera_defect_speed;
create trigger trg_sync_defect_ratio_defect
    after insert or update on camera_defect_speed
    for each row
execute function sync_camera_defect_ratio();

-- Max ratio
create function sync_camera_defect_max_ratio() returns trigger
    language plpgsql
as
$$
DECLARE
    v_code VARCHAR(50);
    v_count_total INT;
    v_count_plc INT;
    v_max_defect INT;
BEGIN
    -- Determine affected code (NEW for INSERT/UPDATE, OLD for DELETE)
    v_code := COALESCE(NEW.code, OLD.code);

    -- Fetch latest values from both tables
    SELECT count_total INTO v_count_total FROM vision_data.camera_count_speed WHERE code = v_code;
    SELECT count_plc INTO v_count_plc FROM vision_data.camera_count_speed WHERE code = v_code;
    SELECT max_defect INTO v_max_defect FROM vision_data.camera_defect WHERE code = v_code;

    -- Upsert into target table
    IF v_count_total IS NOT NULL OR v_max_defect IS NOT NULL THEN
        INSERT INTO vision_data.camera_defect_ratio (code, count_total, count_plc, max_defect)
        VALUES (v_code, COALESCE(v_count_total, 0), COALESCE(v_count_plc, 0), COALESCE(v_max_defect, 0))
        ON CONFLICT (code) DO UPDATE
            SET
                count_total = EXCLUDED.count_total,
                count_plc = EXCLUDED.count_plc,
                max_defect = EXCLUDED.max_defect;

        RETURN NEW;
    end if;
END;
$$;

alter function sync_camera_defect_max_ratio() owner to postgres;


CREATE TRIGGER trg_sync_camera_defect_max_ratio
    AFTER INSERT OR UPDATE OR DELETE ON camera_count_speed
    FOR EACH ROW
EXECUTE FUNCTION sync_camera_defect_max_ratio();

CREATE TRIGGER trg_sync_camera_defect_max_ratio
    AFTER INSERT OR UPDATE OR DELETE ON camera_defect
    FOR EACH ROW
EXECUTE FUNCTION sync_camera_defect_max_ratio();

-- Production_hourly_log
CREATE TABLE IF NOT EXISTS vision_data.production_hourly_log (
    id            bigserial   PRIMARY KEY,
    location      text,
    code   text,
    period_start  timestamp   NOT NULL,
    period_end    timestamp   GENERATED ALWAYS AS (period_start + interval '1 hour') STORED,
    batch_id      bigint      DEFAULT 0,
    count_total   integer     NOT NULL DEFAULT 0 CHECK (count_total  >= 0),
    defect_total  integer     NOT NULL DEFAULT 0 CHECK (defect_total >= 0),
    updated_at    timestamptz NOT NULL DEFAULT now()

    CONSTRAINT production_hourly_log_hour_start CHECK (date_trunc('hour', period_start) = period_start),
    CONSTRAINT production_hourly_log_line_hour UNIQUE (code, period_start, batch_id)
);

CREATE INDEX IF NOT EXISTS production_hourly_log_period_idx
    ON vision_data.production_hourly_log (period_start);

CREATE INDEX IF NOT EXISTS production_hourly_log_batch_idx
    ON vision_data.production_hourly_log (batch_id);

-- fn_sync_production_hourly_log
CREATE OR REPLACE FUNCTION vision_data.fn_sync_production_hourly_log()
    RETURNS TRIGGER AS $$
DECLARE
    v_period_start TIMESTAMP;
    v_location     TEXT;
    v_code         TEXT;
    v_batch_id     BIGINT;
    v_count_total  INTEGER;
    v_defect_total INTEGER;
BEGIN
    v_code := NEW.code;
    v_batch_id := NEW.batch_id;

    -- Truncate updated_at timestamp to the top of the hour
    v_period_start := date_trunc('hour', NEW.updated_at);

    -- Fetch current counts from camera_count_speed
    SELECT COALESCE(cs.count_total, 0), cs.location
    INTO v_count_total, v_location
    FROM vision_data.camera_count_speed cs
    WHERE cs.code = v_code;

    -- Fetch current counts from camera_defect
    SELECT COALESCE(cd.max_defect, 0)
    INTO v_defect_total
    FROM vision_data.camera_defect cd
    WHERE cd.code = v_code;

    -- Fallback for location if missing from camera_count_speed
    IF v_location IS NULL AND TG_TABLE_NAME = 'camera_defect' THEN
        v_location := NEW.location;
    END IF;

    -- Upsert targeted at composite key (code, period_start, batch_id)
    INSERT INTO vision_data.production_hourly_log (
        location, code, period_start, batch_id, count_total, defect_total, updated_at
    )
    VALUES (
               v_location, v_code, v_period_start, v_batch_id,
               COALESCE(v_count_total, 0), COALESCE(v_defect_total, 0), clock_timestamp()
           )
    ON CONFLICT (code, period_start, batch_id)
        DO UPDATE SET
                      location     = EXCLUDED.location,
                      count_total  = EXCLUDED.count_total,
                      defect_total = EXCLUDED.defect_total,
                      updated_at   = EXCLUDED.updated_at;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger for count_speed table
DROP TRIGGER IF EXISTS trg_sync_production_count_speed ON vision_data.camera_count_speed;
CREATE TRIGGER trg_sync_production_count_speed
    AFTER INSERT OR UPDATE ON vision_data.camera_count_speed
    FOR EACH ROW
EXECUTE FUNCTION vision_data.fn_sync_production_hourly_log();

-- Trigger for defect table
DROP TRIGGER IF EXISTS trg_sync_production_defect ON vision_data.camera_defect;
CREATE TRIGGER trg_sync_production_defect
    AFTER INSERT OR UPDATE ON vision_data.camera_defect
    FOR EACH ROW
EXECUTE FUNCTION vision_data.fn_sync_production_hourly_log();

--SKU tables
create table vision_data.sku_camerasetting
(
    id                  integer generated always as identity
        primary key,
    sku                 varchar                             not null,
    location            varchar                             not null,
    version             integer   default 1                 not null,
    created_at          timestamp default CURRENT_TIMESTAMP not null,
    event_time          timestamp default CURRENT_TIMESTAMP not null,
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
    constraint sku_camerasetting_profile_key
        unique (sku, location, version)
);

alter table vision_data.sku_camerasetting
    owner to postgres;

--sku machine
create table if not exists vision_data.sku_machine
(
    id                        integer generated always as identity (minvalue 0)
        primary key,
    sku                       varchar                                          not null,
    datecode                  varchar,
    location                  varchar                                          not null,
    status_code               varchar(20) default 'pending'::character varying not null
        constraint status_code_check
            check ((status_code)::text = ANY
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
    roll_change               boolean     default false,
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
    unique (sku, location)
);

alter table vision_data.sku_machine
    owner to postgres;

create index sku_machine_sku_location_batch_idx
    on vision_data.sku_machine (sku, location, batch_id);

create unique index sku_machine_one_active_per_location_idx
    on vision_data.sku_machine (lower(btrim(location::text)))
    where ((status_code)::text = 'on process'::text);

--sku settings
create table vision_data.sku_setting
(
    id           integer generated always as identity
        primary key,
    sku          varchar                             not null,
    tag_name     varchar                             not null,
    location     varchar                             not null,
    version      integer   default 1                 not null
        constraint sku_setting_version_check
            check (version > 0),
    zone_no      smallint                            not null
        constraint sku_setting_zone_check
            check (zone_no = ANY (ARRAY [1, 2])),
    set_setpoint integer                             not null,
    set_high     integer                             not null,
    set_low      integer                             not null,
    created_at   timestamp default CURRENT_TIMESTAMP not null,
    event_time   timestamp default CURRENT_TIMESTAMP not null,
    active       boolean   default true              not null,
    constraint sku_setting_profile_tag_key
        unique (location, sku, version, tag_name),
    constraint sku_setting_names_check
        check ((btrim((sku)::text) <> ''::text) AND (btrim((tag_name)::text) <> ''::text) AND
               (btrim((location)::text) <> ''::text)),
    constraint sku_setting_values_check
        check ((set_low <= set_setpoint) AND (set_setpoint <= set_high))
);

alter table vision_data.sku_setting
    owner to postgres;

-- Set created_at function
CREATE OR REPLACE FUNCTION set_created_at()
    RETURNS TRIGGER AS $$
BEGIN
    -- Check if batch_id was actually modified to a different value
    IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
        NEW.created_at = NOW();
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger BEFORE UPDATE batch_id on tables
CREATE or replace TRIGGER trigger_set_created_at
    BEFORE UPDATE OF batch_id ON vision_data.camera_defect
    FOR EACH ROW
EXECUTE FUNCTION set_created_at();

CREATE or replace TRIGGER trigger_set_created_at
    BEFORE UPDATE OF batch_id ON vision_data.camera_defect_speed
    FOR EACH ROW
EXECUTE FUNCTION set_created_at();

CREATE or replace TRIGGER trigger_set_created_at
    BEFORE UPDATE OF batch_id ON vision_data.camera_count_speed
    FOR EACH ROW
EXECUTE FUNCTION set_created_at();

--Sync batch_id from sku_machine
CREATE OR REPLACE FUNCTION vision_data.sync_batch_id()
    RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE vision_data.camera_count_speed
    SET batch_id = NEW.batch_id
    WHERE location = NEW.location;

    UPDATE vision_data.camera_defect_speed
    SET batch_id = NEW.batch_id
    WHERE location = NEW.location;

    UPDATE vision_data.camera_defect
    SET batch_id = NEW.batch_id
    WHERE location = NEW.location;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sync_batch_id
    AFTER UPDATE OF location, batch_id
    ON vision_data.sku_machine
    FOR EACH ROW
    WHEN (
        OLD.location IS DISTINCT FROM NEW.location
            OR OLD.batch_id IS DISTINCT FROM NEW.batch_id
        )
EXECUTE FUNCTION vision_data.sync_batch_id();

--  enforce_pending_defect_array, Enforce values = 0 on writes when pending.
CREATE OR REPLACE FUNCTION vision_data.enforce_pending_values()
    RETURNS trigger
    LANGUAGE plpgsql
AS $$
DECLARE
    v_pending boolean;
    v_reset   jsonb;
BEGIN
    SELECT t.status_code = 'pending'
    INTO v_pending
    FROM vision_data.sku_machine AS t
    WHERE t.location = NEW.location
        FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'No status row exists for location %', NEW.location;
    END IF;

    IF v_pending THEN
        v_reset := TG_ARGV[0]::jsonb;
        NEW := jsonb_populate_record(NEW, v_reset);
    END IF;

    RETURN NEW;
END;
$$;

-- trigger_enforce_pending_values, enforce_pending_values trigger.
CREATE OR REPLACE TRIGGER trg_enforce_pending_values
    BEFORE INSERT OR UPDATE
    ON vision_data.camera_defect
    FOR EACH ROW
EXECUTE FUNCTION vision_data.enforce_pending_values(
        '{
            "defect_array": [0,0,0,0,0,0]
        }'
                 );

CREATE OR REPLACE TRIGGER trg_enforce_pending_values
    BEFORE INSERT OR UPDATE
    ON vision_data.camera_defect_speed
    FOR EACH ROW
EXECUTE FUNCTION vision_data.enforce_pending_values(
        '{
             "defect_1": [0,0,0,0,0,0,0],
             "defect_2": [0,0,0,0,0,0,0],
             "defect_3": [0,0,0,0,0,0,0],
             "defect_4": [0,0,0,0,0,0,0],
             "defect_5": [0,0,0,0,0,0,0],
             "defect_6": [0,0,0,0,0,0,0]
        }'
                 );

CREATE OR REPLACE TRIGGER trg_enforce_pending_values
    BEFORE INSERT OR UPDATE
    ON vision_data.camera_count_speed
    FOR EACH ROW
EXECUTE FUNCTION vision_data.enforce_pending_values(
        '{
            "count_spd1": [0,0,0,0,0,0,0]
        }'
                 );

-- Reset existing values when sku_machine is pending.
CREATE OR REPLACE FUNCTION vision_data.reset_pending_defect_arrays()
    RETURNS trigger
    LANGUAGE plpgsql
AS $$
DECLARE
    i integer;
    zeros integer[] := array_fill(0, ARRAY[7]);
BEGIN
    UPDATE vision_data.camera_defect
    SET defect_array = array[0,0,0,0,0,0]
    WHERE location = NEW.location
      AND defect_array IS DISTINCT FROM array[0,0,0,0,0,0];

    FOR i IN 1..6 LOOP
            EXECUTE format(
                    'UPDATE vision_data.camera_defect_speed
                     SET %I = $1
                     WHERE location = $2',
                    'defect_' || i
                    )
                USING zeros, NEW.location;
        END LOOP;

    UPDATE vision_data.camera_count_speed
    SET count_spd1 = array[0,0,0,0,0,0,0]
    WHERE location = NEW.location;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE  TRIGGER trg_reset_pending_defect_arrays
    AFTER INSERT OR UPDATE ON vision_data.sku_machine
    FOR EACH ROW
    WHEN (NEW.status_code = 'pending')
EXECUTE FUNCTION vision_data.reset_pending_defect_arrays();



-- Shared Trigger Function: set_updated_at
CREATE OR REPLACE FUNCTION vision_data.set_updated_at()
    RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION vision_data.set_updated_at() OWNER TO postgres;

-- Dynamic Trigger Binding updated_at
DO $$
    DECLARE
        t text;
    BEGIN
        FOR t IN
            SELECT table_name
            FROM information_schema.columns
            WHERE table_schema = 'vision_data'
              AND column_name = 'updated_at'
              AND table_name IN ('cameras', 'camera_defect', 'camera_defect_logs'
                ,'camera_batch_work', 'camera_count_speed', 'camera_defect_speed','camera_defect_ratio')
            LOOP
                EXECUTE format('
                DROP TRIGGER IF EXISTS trg_set_updated_at ON vision_data.%I;
                CREATE TRIGGER trg_set_updated_at
                    BEFORE UPDATE ON vision_data.%I
                    FOR EACH ROW
                    EXECUTE FUNCTION vision_data.set_updated_at();
            ', t, t);
            END LOOP;
    END;
$$;

--Alert messages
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
-- --     ON vision_data.alert_messages (location, created_at);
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



