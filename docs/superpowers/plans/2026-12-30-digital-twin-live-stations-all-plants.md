# Live stations for all plants: implementation plan

**Goal:** `/digital-twin/stations` shows every camera and machine card of all stored scenes, filtered by plant.
**Architecture:** one catalogue read, one device read, and per-card queries that are enabled only on
screen, start on a shared clock tick, and leave as one batch per kind.
**Spec:** `docs/superpowers/specs/2026-12-30-digital-twin-live-stations-all-plants-design.md`

## Global constraints

- No commits. `package.json` and `messages.js` hold another session's uncommitted edits: add lines only.
- 3D line requests stay unchanged, so it keeps working on a backend that was not restarted.
- Tests never touch the user's scenes: scratch database, port 8089 / 5174.

## Review focus

1. Same object id in two scenes: cards never share data. (Task 3)
2. Device list fails after it worked: cameras show "Status unknown", never "Running". (Task 3)
3. Bookmarked filter whose plant or line was deleted: falls back to all plants. (Task 3)
4. One unreadable table or folder: only its own card says so. (Tasks 1, 2)
5. Scenes saved with old camera type names (`vision_station`) still show. (Task 1)

## Tasks

- [x] **1. Backend.** `layouts.station_scenes(conn)`, `plants.stations(conn)`, `GET /stations`,
  `POST /image-folders/latest` (`FoldersIn.folders`, 1 to 100). Results in order:
  `{status: 200, frame}` or `{status: 404, detail}`.
  Tests: `tests/test_digi_twin_stations.py`, `tests/test_digi_twin_live_images_api.py`.
- [x] **2. Backend.** `db.table_rows_many(specs, ds) -> [(ok, rows, error)]`, `POST /schema/rows/batch`.
  Tests: `tests/test_schema_rows_batch.py`.
- [x] **3. Frontend logic.** `createLatestBatcher(post, {pick})`; `stationWall.js`: `wallLines(catalog)`,
  `parseShow(text, catalog)`, `showParam(scope)`, `lineOptions(catalog, filter)`, `inScope(lines, catalog, scope)`,
  `tally(lines, byCode)`, `cameraState(code, byCode)`, `untilTick(ms, now)`; `stationBoard.js`: `liveFigures`;
  `machineCard.js`: `cardReadout`. Tests: `stationWall.test.js` (add to `npm test`) and the existing files.
- [x] **4. Page.** `LiveStationsPage`, `StationFilters`, `CameraTile`, `MachineTile`, `StationDetail`,
  `useOnScreen`, `useNow`, `StationWall.module.css`; Thai strings.
- [x] **5. Check.** `npm test`, `vite build`, backend tests, browser on a scratch database with 60+ cards:
  request count, filters, detail, phone, wall, light theme.
