# Digital twin phase 3 — the camera station panel (design)

Date: 2026-12-18. Status: **awaiting approval**. Builds on phases 1–2 (`2026-12-18-digital-twin-3d-line-design.md`).

## Intent

Click a camera in the live 3D line and see what that camera sees: its **latest image**, the **result**, and its
**counts** — the "station panel" of the MERLIC reference (image with PASS/FAIL badge, ID and time, Pass / Fail / Yield /
Cycle tiles). Operators can also look back at **previous images**. An admin chooses, per camera, where its images come
from and which data-source columns its numbers come from, in the same editor panel used for everything else.

Why: the 3D line shows *that* a station is OK or NG; the panel shows *why* (the picture), without leaving the page.

## Decisions made with the user

- Scope is **panel only** (no overview dashboard: donut, yield trend, alerts list, trigger log).
- Images are found by **per-camera folder** under `DIGI_TWIN_IMAGE_ROOT` (set in `.env`, currently
  `C:\dev\digi_twin\images`; `DIGI_TWIN_MAX_IMAGE_BYTES=5242880`).
- The admin **selects the camera's image folder in the editor inspector** (a picker over the folders that exist under the root).
- **Image history is kept and can be viewed.** The app never deletes, moves or rewrites an image.
- The live panel **always fetches the latest image from the camera's folder** (no stale copy served from the app).
- The camera is **connected to data-source table columns** (the existing binding dialog) for its numbers.

## Goals / non-goals / anti-goals

Goals: latest image per camera, refreshed on the live poll; previous images by day; counts and result from bound table
columns; folder and bindings configured in the inspector; no new dependencies.

Non-goals (later): overview dashboard; the MERLIC layer picker; the recipe / Config button; Reset counters; auto-tour;
push (SSE) updates — the panel polls; creating or deleting images from the portal; zoom/pan lightbox beyond a simple enlarge.

Anti-goals: any way for a request to read a file outside the image root; any code path that deletes or overwrites an image;
a broken or unmounted root turning into a 500 (it shows "no image yet").

## Approaches considered

1. **Per-camera folder, newest file wins — chosen.** Matches what the ingest API already writes
   (`<root>/<DEVICE>/<yyyymmdd>/<id>_<layer>.<ext>`), so images posted by devices and files dropped in by other tools both appear.
2. One file per camera overwritten in place — rejected: no history, and a half-written file can be shown.
3. Image path carried in a table row — rejected for now: depends on a column that may not exist; can be added later as a
   second source without changing the panel.

## Design

### Image folders (backend, `digi_twin/live_images.py`)

A new **read-only**, DB-free and HTTP-free module (same role as the Monitor's `camera_files.py`). Two layouts are understood
inside a camera folder: **dated** (`<folder>/<yyyymmdd>/<file>`, what ingest writes) and **flat** (`<folder>/<file>`).
Images are `.jpg .jpeg .png .bmp` up to `DIGI_TWIN_MAX_IMAGE_BYTES`; larger or unreadable files are skipped, not errors.

- **Callers never send a path.** A folder is a name matched against a real directory listing of the root (case-insensitive,
  one level, the listing's own spelling is used); a day is `yyyymmdd` or `flat`; an image is addressed by its **file name as
  listed in that folder**, again matched against the listing. Nothing client-supplied is joined into a path, which removes
  traversal, reserved Windows names, alternate data streams and trailing-dot tricks as classes.
- **Latest** = the newest image by modified time among the flat files and the **newest day folder** (greatest `yyyymmdd`).
  Older days are history, so a poll never scans more than one day. A folder index is cached against the directory's modified time.
- **A missing, empty or unreadable root yields "no folders / no image"**, never an exception.
- It only ever *reads*. There is no delete or write function in the module and no route that calls one.

### API (extends `routers/read.py`; Bearer, licence required; admin-only where stated)

| Method | Path | Notes |
|--------|------|-------|
| GET | `/image-folders` | **Admin.** Folder names under the root (for the inspector picker) |
| GET | `/image-folders/{folder}/latest` | `{name, taken_at, size, day, url}` or `404` "no image"; `Cache-Control: no-store` |
| GET | `/image-folders/{folder}/days` | Days that hold images, newest first (`yyyymmdd` / `flat`), with counts |
| GET | `/image-folders/{folder}/images?day=&limit=&offset=` | Newest first, paged (≤ 100) |
| GET | `/image-folders/{folder}/file?day=&name=` | Image bytes; `?thumb=1` returns a small JPEG (Pillow, small LRU cache) |

The bytes are served with the sniffed content type (the same magic-byte check as ingest), never from the file extension.
`url` in `latest` is a relative API path with the modified time as a cache key, so the browser re-downloads exactly when the file changed.

### Scene document (`options` of a `camera` object; validated server-side in `layout_doc.py`)

- `imageFolder`: string, a folder name (letters, digits, `_ . -` and spaces; ≤ 128). Stored as a *name*, not a path.
- `inspection`: `{pass?, fail?, cycle?}` — each a Monitor-shape binding (`{datasource_id, table, value_col, filter_col,
  filter_val, ts_col}`), read through the same `/schema/latest` path as every other binding.
- The existing `statusBinding` (above 0 = OK) is the **result** shown as the PASS/FAIL badge.
- Fallback when nothing is bound: a camera with a linked `device_code` uses that device's twin state (last result, its counters,
  last cycle time); with neither, the tile shows "—". Yield = pass / (pass + fail), shown only when both are known.

### Editor (inspector, camera objects)

A **"Live image"** section: a picker of the folders found under the root (the root's absolute path is not shown), preselecting
the folder whose name equals the camera's device code when there is one; an empty root says "No folders yet — create one named
after the camera (for example ST-01) in the image root". An **"Inspection data"** section: Connect data column buttons for Pass,
Fail and Cycle time, using the existing binding dialog. Saved with the scene, revision-checked like every other edit.

### Panel (viewer)

Clicking a camera opens the **station panel** in place of the small object card: header (name, device code, Running/Offline),
the image with a PASS/FAIL badge and a caption (file name · time taken · "x s ago"), Pass / Fail / Yield / Cycle tiles, and a
**History** view: a day picker and a thumbnail grid, click to enlarge. The latest image is re-checked on the page's poll
(2 s); when the file's modified time changes the new image replaces it. If nothing is there yet: "No image yet in <folder>".
A camera with no folder chosen says so and, for an admin, points at Edit scene. Keyboard: Escape closes; the panel is a labelled
region; the badge carries text, not just colour.

## Constraints

- No new dependency (Pillow is already installed; three.js already in).
- Monitor and its camera folders (`CAMERA_IMAGE_ROOT`, `camera_files.py`) are untouched; the twin has its own root.
- The image root and the app's service account: under NSSM the account may not read a user-profile path such as `C:\dev\...`;
  an unreadable root shows "no image yet" and `/api/system` style diagnostics are out of scope, but the empty-state text names the cause.
- Existing scenes keep working: both new options are optional.

## Left to the builder

Thumbnail size and cache bounds; exact empty-state wording; the layout of the history grid; whether `latest` also returns pixel
dimensions (only if free).

## Verification

Pure folder logic under pytest with a temporary directory (traversal battery, layouts, oversize, empty/missing root, newest day,
case-insensitive match, no write/delete calls); API tests for auth and admin gating; `node --test` for the panel's tile logic
(yield, fallbacks, "x s ago"); then a browser run against scratch databases and the user's own image folder layout.
