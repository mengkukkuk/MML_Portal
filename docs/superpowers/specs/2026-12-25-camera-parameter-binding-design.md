# Camera parameter binding - design

Date: 2026-12-25. Branch: `digi_twin_v1`. Status: waiting for approval.

## Why

The table that holds camera settings is not settled and its columns are still growing, so the
parameters cannot be hard-coded. An admin binds a camera to a table and picks the columns; the
camera panel then shows those columns and nothing else, and lets an admin change them.

First test: data source `localhost_vision_data`, table `vision_data.sku_machine`.

## What is there today

- Config & setup lists only twin devices of type `vision_station`. The local database has none:
  all six devices are type `other` and all have code `LINE-13` (the live table lacks the unique
  constraint that `sch_digi_twin.sql` declares). So the page has nothing to adjust.
- The existing parameter system (`parameter_defs`, `parameter_values`, `plant_write`) holds
  numbers only and is keyed by device. `sku_machine` also has text, boolean, json and
  timestamp columns.
- The scene "Camera setup" has two camera objects, `Camera 1` and `Horizontal camera 2`.

## Goals

1. On Config & setup, per camera of the open scene: choose data source, then table.
2. List every column with its data type.
3. Tick the columns that are this camera's parameters.
4. Save, and land on Live Stations (`/digital-twin/stations`) for the same scene.
5. The camera panel shows only the ticked columns.
6. An admin unlocks, types new values, and applies them.

**Not doing:** adding or deleting rows; creating or altering plant tables; changing the old
parameter, recipe or "Write to data source" sections; repairing the duplicate device codes;
sending anything to a camera.

**Would be a failure:** a value landing on the wrong SKU's row; a renamed or dropped column
breaking the panel; an edit reaching the database without the admin seeing old and new first.

## Approaches

Where the binding is kept:

| Option | For | Against |
|---|---|---|
| **A. On the camera object in the scene** (my recommendation) | Same pattern as the machine card; saved with the existing revision check; no config table | The same camera in two scenes is set up twice |
| B. New twin table per camera | Shared across scenes | Needs its own storage and screens, and there is no reliable camera identity today |
| C. Extend `setup_targets` / `parameter_defs` | Reuses code | Numbers only, keyed by device code, which is not unique here |

Which row: **follow the running SKU** (chosen by you) rather than a fixed row. The table
changes product; the camera panel follows.

## Design

### The binding

Stored as `options.cameraParams` on the camera object:

```json
{
  "datasource_id": 680,
  "table": "sku_machine",
  "rows": [
    { "column": "location", "value": "Line 13" },
    { "column": "status_code", "value": "on process" }
  ],
  "columns": ["threshold1", "threshold2", "edge1", "tolerance_stick_mm"]
}
```

`rows` is the row rule: 1 to 4 `column = value` conditions that must match exactly one row. It
is ordinary configuration, so another table can use other columns. When a table has `location`
and `status_code`, the form fills in the line's name and `on process`, which is the
follow-the-running-SKU rule.

`layout_doc.py` checks the shape only. Whether the source, table and columns still exist is
checked on every read, because the structure is expected to change.

### Config & setup

A new **Camera parameters** section lists the scene's camera objects (not twin devices). It
names the open scene; a scene without cameras says so ("No cameras in scene X") and links back
to the 3D line. Each camera shows its binding and a button that opens a dialog:

```
 Camera 1 - parameters
 Data source [localhost_vision_data v]   Table [sku_machine v]
 Row:  location = [Line 13]   status_code = [on process]      1 row matches
 Search [          ]                                          2 selected
  [x] threshold1           integer            2
  [x] edge1                character varying  BlackToWhite
  [ ] calibration_data     json               (read only)
  ...
                                   [Cancel]  [Save and view panel]
```

Each column shows its current value from the matched row, so columns can be picked by what they
hold. Save writes the scene and opens Live Stations.

With no matching row (no SKU `on process`), columns and types still list and Save works, with a
warning. A rule that matches several rows cannot be saved.

The page's "This line has no cameras yet." line is hidden when the scene has cameras.

### The camera panel

One component, used on the Live Stations card and on the Engineering setup tab of the 3D view's
station panel. On both, it takes the place of the tolerance parameters when a camera has a
binding; a camera without one looks as it does today. Picture, verdict and counts stay:
"only the selected parameters" applies to the parameter list.

```
 PARAMETERS   sku_machine - SKU SMSRED          [LOCKED - unlock]
  threshold1            [ 2            ]
  edge1                 [ BlackToWhite ]
                                        [Apply 0 changes]
```

- The SKU is shown as context when the table has a `sku` column, ticked or not, so it is plain
  which product is being edited.
- Locked until an admin unlocks; locks again after 5 idle minutes (`useWriteLock`).
  Operators see the values and no unlock.
- Input follows the type: number, text, or true/false. Empty means NULL where allowed.
- Read only: every column in a primary key or unique constraint (here `id`, `sku`, `location`),
  row-rule columns, json, timestamps, dates, arrays and any other type.
- A table without a primary key is read only.
- **Apply** opens a confirmation listing column, old value and new value.
- The panel refreshes every few seconds; typed values are not overwritten.
- What a draft is compared against is frozen when typing starts: what names the row (its primary
  key, unique columns and `sku`) at the first edit, and each column's old value when that column is
  first edited. A later refresh never
  replaces them. If the line changes product meanwhile, the draft stays visible, Apply is
  disabled, and the panel says so and offers a reload.
- No matching row, several rows, a missing column or an unreachable source each show their own
  message in place of the values they affect.

### Server

| Call | Who | Does |
|---|---|---|
| Probe a table with a row rule | admin | Columns, types, current values, match count |
| Read a camera's parameters | signed in | Only the bound columns, what names the row, and `sku` |
| Write a camera's parameters | admin | Updates the matched row |

The read and write calls take a layout id and object id. The table, rule and columns come from
the stored scene, never from the request.

A write sends each changed column with the value the admin saw, plus what names the row. In
one transaction the server locks the matching row and refuses, changing nothing, if:

- the rule matches no row or several;
- the primary key, a unique column or `sku` differs (the line changed product meanwhile, whether by
  moving to another row or by renaming the product in the same row);
- a value being changed is no longer what the admin saw;
- a column is not bound, is read only, or the new value does not fit its type.

It reuses `plant_write`'s guards: never the portal's own database or sensitive tables, names
checked against the live schema and quoted, values bound. It never retries automatically.

Every attempt is logged in a new twin table, `camera_param_writes` (who, when, layout, object,
table, row key, old, new, result).

## Constraints and side effects

- `sku_machine` may be read by the vision software. An applied edit is live.
- Each update fires `trg_sync_sku_compare`, which creates or refreshes that product's row in
  `sku_compare`. Putting a value back does not remove a row the trigger created.
- The API needs a restart for the new routes and table.
- Portal styling and tokens; English and Thai strings.

## Testing

- Backend tests against a scratch database for the rule, type and stale-value refusals.
- `node --test` for the form and draft logic, including a product change in the middle of an
  edit.
- In the browser: the six steps on `Camera setup`, then change one tolerance value on the real
  `sku_machine` row, confirm it in the database, and put it back.

## Left to the builder

File layout, endpoint paths, polling interval, and the detailed styling of the two views.
