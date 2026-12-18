# Multi-line support for the `vision_data` schema — design and migration plan

Date: 2026-12-15 · Status: **approved; fresh-install scripts written**, migration and app changes not started · Size: project

## Intent

The `vision_data` schema runs one production line (Line 13). Make the same tables serve
several lines, each numbering its own batches, without losing Line 13's history.

**Goals**

- Two or more lines can run and roll batches independently in one schema.
- Adding a line is data (one function call), not a schema change.
- Line 13 keeps working through the migration.

**Non-goals**

- Lines with a different camera layout or different station roles. All lines are assumed
  to mirror Line 13: stations 001+006 = Stick, 002+003 = Pack, 004+005 = Carton.
- Renaming or merging existing lines.
- Anything outside `vision_data` and the code that reads it. KPI code reads no vision tables.

**Failure even if it "works":** one line's figure showing another line's data, or Line 13
counts lost during the switch.

## Approaches considered

| | Approach | Trade-off | |
|---|---|---|---|
| A | Shared tables, keyed by line. `location` text and camera `code` stay. | External writers mostly unchanged. Line identity stays a string. | **Recommended** (yours to change) |
| B | Replace `location` with `location_id` everywhere | Cleaner keys; every writer and query changes | Rejected: risk |
| C | One schema per line, each a datasource in the app | Little redesign; no shared tables, every fix applied N times | Rejected: shared tables were asked for |

## Identity rules

| Thing | Identified by |
|---|---|
| Line | `location`, exact spelling, listed in `vision_data.locations` |
| Camera | `code`, unique across all lines (`CAM001-14` is Line 14's camera 1) |
| Camera position on its line | `name` (`Camera 1`), repeats across lines |
| Batch | **`(location, batch_id)`** |

Assumption to verify: a line never reuses a batch number.

## What is wrong today

Reproduced on a throwaway PostgreSQL 18 loaded from the repo scripts, with a second line added.

| # | Problem | Effect |
|---|---|---|
| 1 | `camera_batch_work` primary key is `batch_id` | Line 14's batch 7 overwrites Line 13's |
| 2 | App joins that table to `cameras` by camera name only | One stored row shows under both lines |
| 3 | A 7th camera has no `camera_7` column | Error rolls back the line's whole batch change |
| 4 | Summary view groups by `(batch_id, station_code)` | One line's figures vanish |
| 5 | `enforce_pending_values` raises when the line has no `sku_machine` row | Cameras cannot be added first |
| 6 | Inserting a pending SKU resets the whole line | Running counts zeroed |
| 7 | Ratio trigger joins count and defect speed tables on serial `id` | Cameras receive each other's ratios |
| 8 | `sync_camera_defect_max_ratio` has a path with no `RETURN` | Deleting a line's camera rows fails |

Found by reading, not reproduced:

- `enforce_pending_values` reads whichever SKU row comes first when a line has several, so
  counts can be zeroed or kept at random.
- `camera_batch_work.created_at` is never set and the app filters on it, so the Batch Matrix
  may be empty today.
- `sync_batch_id` pushes any SKU row's `batch_id` to the cameras, including a pending row's
  while another SKU runs.
- `sku_mastercode` has no unique `(sku, location)`; the compare trigger picks any match.
- `sch_vision_data.sql` needs `search_path=vision_data`; without it, tables land in `public`
  or fail.
- The view reads `camera_speed_logs`, which no script creates.

## Design

### Schema

| Object | Change |
|---|---|
| `locations` (new) | `location text primary key`, `enabled`, `created_at` |
| `cameras`, `camera_defect`, `camera_defect_speed`, `camera_count_speed`, `sku_machine` | FK `location` → `locations`; `location` NOT NULL |
| `camera_batch_work` | add `location`; primary key `(location, batch_id)` |
| `camera_defect_logs` | index `(location, batch_id)`. No FK: history keeps old spellings |
| `camera_speed_logs` | needs `location` (see Open checks) |
| `sku_mastercode` | unique `(sku, location)`, after removing duplicates |
| `production_hourly_log`, `sku_camerasetting`, `sku_setting`, `sku_compare` | no change; already safe |

### Functions and triggers

- **Pending** means "no `on process` row for this line". No rows at all counts as pending:
  writes are zeroed instead of raising. The FK now catches misspelt lines.
- **Reset on pending** returns early while the line still has an `on process` SKU.
- **Batch sync** ignores a non-running SKU row while another row on the line is running.
- **Ratio** joins on `code`.
- **Max ratio** returns on every path, so camera rows can be deleted.
- **Batch work pivot** writes `location` and `created_at`, conflicts on
  `(location, batch_id)`, and for a camera with no column logs a warning and carries on.
- **`add_location(line, suffix)`** (new): inserts the line, six cameras and their rows in
  `camera_defect` and both speed tables, in one call.

### Views

- `v_camera_defect_live`: add `location` as the last column.
- `v_batch_production_summary`: add `location` to every `DISTINCT ON`, join and `GROUP BY`,
  and output it. Take the line from `cameras` by code so old spellings do not split a line.

### App

| File | Change |
|---|---|
| `db/cameras.py` `fetch_camera_batch_work` | Read `camera_defect_logs`, one row per `(location, batch_id, code)`, newest wins. Removes the name join and six-column limit. Start = `COALESCE(created_at, updated_at)` |
| same | `status`: nothing in the repo writes it, so drop it. If Open check 3 finds a writer, join it back from `camera_batch_work` in a way that works with or without `location` |
| `db/cameras.py` `fetch_camera_log_summary` | `source_batches` = `COUNT(DISTINCT (location, batch_id))` |
| `vision_report_engine.py` `batch_matrix` | Row key `(datasource, location, batch_id)`; columns by camera name so lines share them |
| `BatchMatrix.jsx` | Line in the row key; Line column when more than one |
| `CameraRail.jsx`, `SymbolOptions.jsx` | Show the line next to the camera name |

`tests/test_camera_link_source.py` (around lines 490–524) pins the old name join and SQL text;
those tests are rewritten with the change.

These changes read only columns that already exist, so they can ship before the database
changes, and **they must**: against the new schema, today's Batch Matrix query fails with
`column reference "location" is ambiguous` as soon as a Line is picked in the report filter,
even with only one line. Batch Production already handles `location`.

## Migration plan

New folder `scada-mml-backend/migrations/vision/`. Each file has a matching rollback.

The schema name is not assumed to be `vision_data` (the app reads whatever the datasource
says). Files take it as a psql variable, set `search_path`, use unqualified names, and create
functions with `SET search_path FROM CURRENT`.

| Step | File | Does | Rollback |
|---|---|---|---|
| 0 | `000_preflight.sql` (read-only) + backup | Run the Open checks; stop on any failure | — |
| 1 | app release | The App table above | redeploy previous |
| 2 | `001_expand.sql` | Create `locations`; add nullable `location` columns | drop them |
| 3 | `002_backfill.sql` (data only) | Fill `locations`; every existing batch row gets `location = 'Line 13'` and its `created_at` from the logs | none needed |
| 4 | `003_indexes.sql` (outside a transaction) | Build new indexes `CONCURRENTLY` | drop them |
| 5 | `004_switch.sql` (**one transaction**, `lock_timeout 5s`, during a line stop) | Fill batch rows written since step 3, swap the primary key, replace the functions and views | `004_down.sql` |
| 6 | `005_constraints.sql` | FKs `NOT VALID` then `VALIDATE`; NOT NULL; unique keys | drop them |
| 7 | `add_location('Line 14','14')` | Then add SKU rows, image folders `<root>/CAM00n-14/`, and point the line's writers at the new codes | delete the line's rows. This **also deletes its batch history** (`ON DELETE CASCADE`) |

The key swap and the new pivot function must land together: the old function's
`ON CONFLICT (batch_id)` fails against the new key and would block every batch change.

**Point of no return:** once Line 14 has a batch number Line 13 also has, the old
`batch_id` key cannot be restored.

**Fresh installs:** `sch_vision_data_multiline.sql`, `sch_vision_compare_multiline.sql` and
`sch_vision_data_view_multiline.sql`, run in that order. The single-line originals and the
copies in `installer/staging/backend/` are left as they were. `camera_speed_logs` is defined
there from the columns the view reads, so its shape still needs confirming.

## Testing

- Load the baseline scripts into a scratch database, seed Line 13, run 001–005, add Line 14,
  and assert each of problems 1–8 is gone.
- Run the same assertions against a restored copy of the live database.
- Backend tests for the two query changes and the matrix key; frontend test for the row key.

Fixes for problems 1, 3 and 5–8, and a line-keyed summary query, were prototyped on a
scratch database and behaved as intended. The migration files themselves are not written.

## Open checks (need the live database)

The repo scripts do not describe the whole live schema, so get this first:

```powershell
& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" --schema-only -n vision_data -n public -h localhost -U postgres -d mmldata -f C:\dev\scada-mml-backend\vision_live_schema.sql
```

0. Which database and schema does the camera datasource use? Change `-d` and `-n` above to
   match.
1. `camera_speed_logs`: its columns and what writes it. If it has no `location`, either its
   writer must send one or a trigger derives it from something it already sends. **Biggest
   unknown.**
2. Do PLC or vision writers update rows by `code`? A writer that filters by `name` or `id`
   would hit the wrong line or several.
3. Does anything outside this repo write `camera_batch_work` (`status`, or
   `ON CONFLICT (batch_id)`)?
4. Is `camera_batch_work.created_at` empty today?
5. Any repeated `(location, batch_id, code)` in `camera_defect_logs`?
6. Do `camera_count_speed` and `camera_defect_speed` pair the same code on the same `id`?
   If not, stored ratios are already wrong.
7. Which schema holds the two speed tables and the trigger functions, `public` or the vision
   schema?
8. Is `Line 13` the only `location` value in the current-state tables?

## Noticed, deliberately unchanged

Setting a line to pending zeroes its live counts **before** any batch change logs them, so
that batch's counts are not kept. This may be intended; changing it is a separate decision.

## Left to the builder

SQL layout inside each migration file, test structure, and the exact UI placement of the line
label.
