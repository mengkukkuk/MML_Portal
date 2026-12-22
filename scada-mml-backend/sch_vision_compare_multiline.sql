-- SKU master code / compare tables, multi-line version.
-- Run after sch_vision_data_multiline.sql (it needs set_updated_at()).
-- Everything here is keyed by (sku, location), so each line has its own master.
-- To use another schema name, change the two lines below.

BEGIN;

CREATE SCHEMA IF NOT EXISTS vision_data;
SET search_path = vision_data, public;

--sku_mastercode
CREATE TABLE sku_mastercode
(
    id          integer GENERATED ALWAYS AS IDENTITY (MINVALUE 0) PRIMARY KEY,
    sku         varchar NOT NULL,
    location    varchar NOT NULL,
    updated_at  timestamp,

    master_s1_1 varchar(100),
    master_s1_2 varchar(100),
    master_s2_3 varchar(100),
    master_s3   varchar(100)

);

ALTER TABLE sku_mastercode OWNER TO postgres;

--sku_compare
CREATE TABLE sku_compare
(
    id                integer GENERATED ALWAYS AS IDENTITY (MINVALUE 0) PRIMARY KEY,
    sku               varchar NOT NULL,
    location          varchar NOT NULL,
    updated_at        timestamp,

    confirmmodel_s1_1 varchar(100),
    s1_1_checked      boolean DEFAULT false,
    confirmmodel_s1_2 varchar(100),
    s1_2_checked      boolean DEFAULT false,
    confirmmodel_s2_3 varchar(100),
    s2_3_checked      boolean DEFAULT false,
    confirmmodel_s3   varchar(100),
    s3_checked        boolean DEFAULT false,

    all_checked       boolean GENERATED ALWAYS AS (
        COALESCE(s1_1_checked, FALSE)
            AND COALESCE(s1_2_checked, FALSE)
            AND COALESCE(s2_3_checked, FALSE)
            AND COALESCE(s3_checked, FALSE)
        ) STORED,

    UNIQUE (sku, location)
);

ALTER TABLE sku_compare OWNER TO postgres;

--set updated_at on mastercode
CREATE TRIGGER trg_set_updated_at
    BEFORE INSERT OR UPDATE ON sku_mastercode
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

--fn_compare_sku_mastercode
CREATE FUNCTION fn_sync_sku_compare() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS
$$
DECLARE
    v_master sku_mastercode%ROWTYPE;
BEGIN
    SELECT *
    INTO v_master
    FROM sku_mastercode
    WHERE sku = NEW.sku
      AND location = NEW.location;

    -- no master record: nothing can be confirmed
    IF NOT FOUND THEN
        NEW.s1_1_checked := FALSE;
        NEW.s1_2_checked := FALSE;
        NEW.s2_3_checked := FALSE;
        NEW.s3_checked := FALSE;

        NEW.updated_at := LOCALTIMESTAMP;

        RETURN NEW;
    END IF;

    NEW.s1_1_checked := COALESCE(v_master.master_s1_1 = NEW.confirmmodel_s1_1, FALSE); -- Station 1.1
    NEW.s1_2_checked := COALESCE(v_master.master_s1_2 = NEW.confirmmodel_s1_2, FALSE); -- Station 1.2
    NEW.s2_3_checked := COALESCE(v_master.master_s2_3 = NEW.confirmmodel_s2_3, FALSE); -- Station 2.3
    NEW.s3_checked := COALESCE(v_master.master_s3 = NEW.confirmmodel_s3, FALSE); -- Station 3

    NEW.updated_at := LOCALTIMESTAMP;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sync_sku_compare
    BEFORE INSERT OR UPDATE ON sku_compare
    FOR EACH ROW EXECUTE FUNCTION fn_sync_sku_compare();

COMMIT;
