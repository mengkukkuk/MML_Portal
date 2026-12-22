--sku_mastercode
create table if not exists vision_data.sku_mastercode
(
    id                        integer generated always as identity (minvalue 0)
        primary key,
    sku                       varchar                                          not null,
    location                  varchar                                          not null,
    updated_at                timestamp,

    master_s1_1         varchar(100),
    master_s1_2         varchar(100),
    master_s2_3         varchar(100),
    master_s3           varchar(100)
);

alter table vision_data.sku_mastercode
    owner to postgres;

--sku_compare
create table if not exists vision_data.sku_compare
(
    id                        integer generated always as identity (minvalue 0)
        primary key,
    sku                       varchar                                          not null,
    location                  varchar                                          not null,
    updated_at                timestamp,

    confirmmodel_s1_1         varchar(100),
    s1_1_checked              boolean default false,
    confirmmodel_s1_2         varchar(100),
    s1_2_checked              boolean default false,
    confirmmodel_s2_3         varchar(100),
    s2_3_checked              boolean default false,
    confirmmodel_s3           varchar(100),
    s3_checked                boolean default false,

    unique (sku, location)
);

ALTER TABLE vision_data.sku_compare
    ADD COLUMN all_checked BOOLEAN
        GENERATED ALWAYS AS
            (
            COALESCE(s1_1_checked, FALSE)
                AND COALESCE(s1_2_checked, FALSE)
                AND COALESCE(s2_3_checked, FALSE)
                AND COALESCE(s3_checked, FALSE)
            ) STORED;

alter table vision_data.sku_compare
    owner to postgres;

--set updated_at on mastercode
DROP TRIGGER IF EXISTS trg_set_updated_at ON vision_data.sku_mastercode;

CREATE OR REPLACE TRIGGER trg_set_updated_at
    BEFORE INSERT OR UPDATE ON vision_data.sku_mastercode
    FOR EACH ROW
EXECUTE FUNCTION vision_data.set_updated_at();

--fn_compare_sku_mastercode
CREATE OR REPLACE FUNCTION vision_data.fn_sync_sku_compare()
    RETURNS TRIGGER
    LANGUAGE plpgsql
AS
$$
DECLARE
    v_master vision_data.sku_mastercode%ROWTYPE;
BEGIN
    -- Retrieve corresponding master record
    SELECT *
    INTO v_master
    FROM vision_data.sku_mastercode
    WHERE sku = NEW.sku
      AND location = NEW.location;

    -- Master record not found
    IF NOT FOUND THEN
        NEW.s1_1_checked := FALSE;
        NEW.s1_2_checked := FALSE;
        NEW.s2_3_checked := FALSE;
        NEW.s3_checked   := FALSE;

        NEW.updated_at := LOCALTIMESTAMP;

        RETURN NEW;
    END IF;

    -- Station 1.1
    NEW.s1_1_checked := COALESCE(
            v_master.master_s1_1 = NEW.confirmmodel_s1_1,
            FALSE
                        );

    -- Station 1.2
    NEW.s1_2_checked := COALESCE(
            v_master.master_s1_2 = NEW.confirmmodel_s1_2,
            FALSE
                        );

    -- Station 2.3
    NEW.s2_3_checked := COALESCE(
            v_master.master_s2_3 = NEW.confirmmodel_s2_3,
            FALSE
                        );

    -- Station 3
    NEW.s3_checked := COALESCE(
            v_master.master_s3 = NEW.confirmmodel_s3,
            FALSE
                      );

    NEW.updated_at := LOCALTIMESTAMP;

    RETURN NEW;
END;
$$;

--trigger trg_sync_sku_compare
DROP TRIGGER IF EXISTS trg_sync_sku_compare
    ON vision_data.sku_compare;

-- auto-generated definition
create trigger trg_sync_sku_compare
    before insert or update
    on sku_compare
    for each row
execute procedure fn_sync_sku_compare();



