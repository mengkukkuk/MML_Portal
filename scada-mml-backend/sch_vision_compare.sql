--sku_mastercode
create table vision_data.sku_mastercode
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
create table vision_data.sku_compare
(
    id                        integer generated always as identity (minvalue 0)
        primary key,
    sku                       varchar                                          not null,
    location                  varchar                                          not null,
    updated_at                timestamp,

    confirmmodel_s1_1         varchar(100),
    s1_1_checked              boolean,
    confirmmodel_s1_2         varchar(100),
    s1_2_checked              boolean,
    confirmmodel_s2_3         varchar(100),
    s2_3_checked              boolean,
    confirmmodel_s3           varchar(100),
    s3_checked                boolean,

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

--fn_compare_sku_mastercode
CREATE OR REPLACE FUNCTION vision_data.fn_sync_sku_compare()
    RETURNS TRIGGER
    LANGUAGE plpgsql
AS
$$
DECLARE
    v_master vision_data.sku_mastercode%ROWTYPE;
BEGIN

    -- 1. Retrieve master values
    SELECT *
    INTO v_master
    FROM vision_data.sku_mastercode
    WHERE sku = NEW.sku
      AND location = NEW.location
    ORDER BY updated_at DESC NULLS LAST, id DESC
    LIMIT 1;

    -- 2. Compare and synchronize results
    INSERT INTO vision_data.sku_compare
    (
        sku,
        location,
        updated_at,
        s1_1_checked,
        s1_2_checked,
        s2_3_checked,
        s3_checked
    )
    VALUES
        (
            NEW.sku,
            NEW.location,
            LOCALTIMESTAMP,

            COALESCE(
                    v_master.master_s1_1 = NEW.confirmmodel_s1_1,
                    FALSE
            ),

            COALESCE(
                    v_master.master_s1_2 = NEW.confirmmodel_s1_2,
                    FALSE
            ),

            COALESCE(
                    v_master.master_s2_3 = NEW.confirmmodel_s2_3,
                    FALSE
            ),

            COALESCE(
                    v_master.master_s3 = NEW.confirmmodel_s3,
                    FALSE
            )
        )

    -- 3. Update existing comparison record
    ON CONFLICT (sku, location)
        DO UPDATE SET
                      s1_1_checked = EXCLUDED.s1_1_checked,
                      s1_2_checked = EXCLUDED.s1_2_checked,
                      s2_3_checked = EXCLUDED.s2_3_checked,
                      s3_checked   = EXCLUDED.s3_checked,
                      updated_at   = EXCLUDED.updated_at;

    RETURN NEW;

END;
$$;

--trigger trg_sync_sku_compare
DROP TRIGGER IF EXISTS trg_sync_sku_compare
    ON vision_data.sku_machine;

CREATE TRIGGER trg_sync_sku_compare
    AFTER INSERT OR UPDATE
    ON vision_data.sku_machine
    FOR EACH ROW
EXECUTE FUNCTION vision_data.fn_sync_sku_compare();

