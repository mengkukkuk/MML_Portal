-- Batch production summary, one row per line per batch.
-- Run after sch_vision_data_multiline.sql.
-- Station roles are the same on every line:
--   STATION001 + 006 = Stick, 002 + 003 = Pack, 004 + 005 = Carton.
-- To use another schema name, change the SET line below.

BEGIN;

SET search_path = vision_data, public;

DROP VIEW IF EXISTS v_batch_production_summary;

CREATE VIEW v_batch_production_summary AS

WITH speed_data AS (
    SELECT DISTINCT ON (location, batch_id, station_code)
        location,
        batch_id,
        station_code,
        count_plc
    FROM camera_speed_logs
    ORDER BY location,
             batch_id,
             station_code,
             updated_at DESC NULLS LAST,
             id DESC
),

     -- The line is the camera's registered one: an old log row may still carry an
     -- earlier spelling, which would split one line's batch in two.
     defect_logs AS (
         SELECT COALESCE(c.location, l.location) AS location,
                l.batch_id,
                l.station_code,
                l.defect_array,
                l.created_at,
                l.updated_at,
                l.id
         FROM camera_defect_logs l
                  LEFT JOIN cameras c ON c.code = l.code
     ),

     defect_data AS (
         SELECT DISTINCT ON (location, batch_id, station_code)
             location,
             batch_id,
             station_code,
             (SELECT COALESCE(MAX(value), 0) FROM unnest(defect_array) AS value) AS total_loss
         FROM defect_logs
         ORDER BY location,
                  batch_id,
                  station_code,
                  updated_at DESC NULLS LAST,
                  id DESC
     ),

     batch_timestamps AS (
         SELECT location,
                batch_id,
                MIN(created_at) AS created_at,
                MAX(updated_at) AS updated_at
         FROM defect_logs
         GROUP BY location, batch_id
     ),

     combined_data AS (
         SELECT COALESCE(s.location, d.location)         AS location,
                COALESCE(s.batch_id, d.batch_id)         AS batch_id,
                COALESCE(s.station_code, d.station_code) AS station_code,
                s.count_plc,
                d.total_loss
         FROM speed_data s
                  FULL OUTER JOIN defect_data d
                                  ON s.location = d.location
                                      AND s.batch_id = d.batch_id
                                      AND s.station_code = d.station_code
     ),

     summary AS (
         SELECT location,
                batch_id,

                -- Stick: Station 001 + 006
                COALESCE(SUM(count_plc) FILTER (WHERE station_code IN ('STATION001', 'STATION006')), 0)  AS stick,
                COALESCE(SUM(total_loss) FILTER (WHERE station_code IN ('STATION001', 'STATION006')), 0) AS stick_loss,

                -- Pack: Station 002 + 003
                COALESCE(SUM(count_plc) FILTER (WHERE station_code IN ('STATION002', 'STATION003')), 0)  AS pack,
                COALESCE(SUM(total_loss) FILTER (WHERE station_code IN ('STATION002', 'STATION003')), 0) AS pack_loss,

                -- Carton: Station 004 + 005
                COALESCE(SUM(count_plc) FILTER (WHERE station_code IN ('STATION004', 'STATION005')), 0)  AS carton,
                COALESCE(SUM(total_loss) FILTER (WHERE station_code IN ('STATION004', 'STATION005')), 0) AS carton_loss

         FROM combined_data
         GROUP BY location, batch_id
     )

SELECT s.location,

       -- Batch information
       s.batch_id,
       t.created_at,
       t.updated_at,

       -- Stick
       s.stick,
       s.stick_loss,
       COALESCE(ROUND(s.stick_loss::numeric * 100 / NULLIF(s.stick, 0), 2), 0)   AS stick_loss_percent,

       -- Pack
       s.pack,
       s.pack_loss,
       COALESCE(ROUND(s.pack_loss::numeric * 100 / NULLIF(s.pack, 0), 2), 0)     AS pack_loss_percent,

       -- Carton
       s.carton,
       s.carton_loss,
       COALESCE(ROUND(s.carton_loss::numeric * 100 / NULLIF(s.carton, 0), 2), 0) AS carton_loss_percent

FROM summary s
         LEFT JOIN batch_timestamps t
                   ON s.location = t.location
                       AND s.batch_id = t.batch_id;

COMMIT;
