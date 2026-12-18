# Digital twin phase 3 — camera station panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clicking a camera in the 3D line opens a station panel showing the newest image from that camera's image folder, its result and counts from bound data columns, and a browsable history of earlier images.

**Architecture:** A read-only, DB-free backend module (`digi_twin/live_images.py`) lists and reads image files under `DIGI_TWIN_IMAGE_ROOT`; five routes expose it. Camera objects in the scene document gain `options.imageFolder` plus three flat binding options. The viewer polls `latest`, fetches bytes through the authed API client as blob URLs, and renders a `StationPanel`.

**Tech Stack:** FastAPI, Pillow (already installed), pytest; React 19, TanStack Query, MUI, CSS Modules, `node --test` for pure modules.

**Spec:** `docs/superpowers/specs/2026-12-18-digital-twin-station-panel-design.md`

## Global Constraints

- Image root is `digi_twin.settings.IMAGE_ROOT` (from `DIGI_TWIN_IMAGE_ROOT`); size ceiling is `digi_twin.settings.MAX_IMAGE_BYTES` (5242880). Both read at call time, never copied at import, so tests can monkeypatch them.
- Allowed image types: `.jpg .jpeg .png .bmp`, confirmed by magic bytes (`images.inspect`), never by extension alone.
- **The module never writes, moves or deletes a file.** No function, route or test helper in production code may do so.
- A client never sends a path. A folder, day and file name are each matched against a real `os.scandir` listing and the listing's own spelling is used. Day is `yyyymmdd` or the literal `flat`.
- Missing, empty or unreadable root → empty results, never an exception, never a 500.
- No new dependency. Monitor's `camera_files.py` / `CAMERA_IMAGE_ROOT` and `SymbolBindingDialog.jsx` are not modified; Monitor behaviour unchanged.
- Camera options (all optional, existing scenes stay valid): `imageFolder` (string, ≤128 chars, letters/digits/`_ . -` and spaces), `passBinding`, `failBinding`, `cycleBinding` (Monitor-shape bindings: `table` and `value_col` required strings). **Ruling vs spec:** the spec said a nested `inspection:{pass,fail,cycle}`; flat keys are used because the editor's `withBinding(obj, field, binding)` already stores `options[field]` and `collectBindings` reads flat keys.
- `latest` and `file` responses send `Cache-Control: no-store`; history thumbnails may be cached (they are keyed by modified time).
- Frontend files here are CRLF: edit with the Edit tool only if it preserves line endings, else via a Python script reading with `newline=''`. Pure modules tested by `node --test` use relative imports only and are added to the `test` script in `scada-frontend/package.json`.
- Backend Python runs with `C:/dev/scada-mml-backend/venv/Scripts/python.exe` from the worktree's `scada-mml-backend`, `PYTHONPATH=.`.
- `git commit` goes in its own Bash call (a hook rejects `git commit` combined with `-n` style flags). Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Traversal through folder / day / name (`..`, `..\x`, absolute paths, `C:`, `a/b`, trailing dot or space, `CON`, `x.jpg:stream`, empty, 10 000 chars) → 404, never a read outside the root.
2. Missing, empty or file-not-folder root; a camera folder with no images; a folder deleted between the picker and the poll → "no image", not 500.
3. Truncated / half-written newest file (valid header, cut body), zero-byte file, file over `MAX_IMAGE_BYTES`, `.jpg` that is really text → skipped; the next newest is shown.
4. A day folder with thousands of files: `latest` must stay one directory scan; history is paged (`limit` ≤ 100), never returns everything.
5. Image replaced in place (same name, new mtime) → `latest` reports the new mtime so the browser re-fetches; two folders differing only by case resolve deterministically.

---

### Task 1: Image folder reader (`live_images.py`)

**Files:**
- Create: `scada-mml-backend/digi_twin/live_images.py`
- Test: `scada-mml-backend/tests/test_digi_twin_live_images.py` (no DB, no TestClient; builds trees under `tmp_path`, monkeypatches `digi_twin.settings.IMAGE_ROOT`)

**Interfaces:**
- Consumes: `digi_twin.settings.IMAGE_ROOT`, `.MAX_IMAGE_BYTES`; `digi_twin.images.inspect(data) -> (mime, ext, w, h)` raising `ImageError`.
- Produces:
  - `FLAT = "flat"`
  - `class FrameNotFound(LookupError)`
  - `@dataclass(frozen=True) class Frame: folder: str; day: str; name: str; size: int; mtime_ns: int`
  - `list_folders() -> list[str]` (sorted, case-insensitive)
  - `resolve_folder(name: str) -> str | None`
  - `list_days(folder: str) -> list[dict]` — `[{"day": "20261218", "count": 12}, …]` newest first, `flat` last; days with no images omitted
  - `latest(folder: str) -> Frame | None`
  - `list_frames(folder: str, day: str, limit: int, offset: int) -> tuple[list[Frame], int]` — newest first by `mtime_ns`, plus total count; `limit` clamped to 1..100
  - `read_frame(folder: str, day: str, name: str) -> tuple[bytes, str]` — bytes and sniffed mime; raises `FrameNotFound`

- [ ] **Step 1: Write the failing tests** in `tests/test_digi_twin_live_images.py`. A fixture `root(tmp_path, monkeypatch)` creates `ST-01/20261217/a.jpg`, `ST-01/20261218/b.png`, `ST-01/20261218/c.jpg` (mtimes set with `os.utime`, c newest), `ST-02/flat1.jpg`, `empty/`, and patches `settings.IMAGE_ROOT`. Small valid images come from `conftest_digi_twin.jpeg_bytes()` (or Pillow `Image.new` saved to PNG). Tests, each named for its behaviour:
  - `test_list_folders_returns_real_directory_names_sorted` → `["empty", "ST-01", "ST-02"]`
  - `test_latest_is_the_newest_file_in_the_newest_day` → `Frame(name="c.jpg", day="20261218")`; older day's newer-mtime file does not win
  - `test_latest_considers_flat_files_and_day_files_together` (flat file newer than the newest day file wins; older flat loses)
  - `test_latest_matches_folder_case_insensitively_and_returns_real_spelling` (`latest("st-01").folder == "ST-01"`)
  - `test_latest_of_empty_or_unknown_folder_is_none`
  - `test_missing_root_or_root_that_is_a_file_gives_empty_results` (`list_folders() == []`, `latest("ST-01") is None`)
  - `test_latest_skips_zero_byte_oversize_text_and_truncated_files` (newest candidates: 0-byte `.jpg`, a `.jpg` containing `b"hello"`, a file over a monkeypatched `MAX_IMAGE_BYTES=100`, a JPEG cut to its first 40% — each skipped; the valid older one is returned)
  - `test_latest_reports_new_mtime_when_a_file_is_replaced_in_place` (rewrite same name, bump mtime, `mtime_ns` changes)
  - `test_list_days_counts_images_newest_first_with_flat_last`
  - `test_list_frames_pages_newest_first_and_clamps_limit` (150 files, `limit=1000` returns 100, `offset` pages, total is 150)
  - `test_read_frame_returns_bytes_and_sniffed_mime` (a PNG named `x.jpg` returns `image/png`)
  - `test_traversal_battery_never_escapes_the_root` — parametrised over `["..", "../ST-01", "..\\ST-01", "C:", "C:\\Windows", "ST-01/20261218", "ST-01.", "ST-01 ", "CON", "NUL", "ST-01:stream", "", "x" * 10000]` for the folder arg of `latest`, `list_days`, `list_frames`, `read_frame` (all `None`/`[]`/raise `FrameNotFound`), and the same list for `day` and `name`. A sentinel file placed *outside* the root must never be returned.
  - `test_module_has_no_write_or_delete_calls` — read the module source and assert it contains none of `os.remove`, `os.unlink`, `os.rename`, `shutil`, `rmtree`, `open(` with a `"w"`/`"a"`/`"x"` mode, `.write`, `.unlink`.
- [ ] **Step 2: Run and confirm RED:** `PYTHONPATH=. C:/dev/scada-mml-backend/venv/Scripts/python.exe -m pytest tests/test_digi_twin_live_images.py -q` — Expected: collection/import error (module missing).
- [ ] **Step 3: Implement `live_images.py`.** Approach: `_root()` returns `os.path.realpath(settings.IMAGE_ROOT)` if it is a directory else `None`; `_match(parent, wanted, want_dir)` returns the real entry name from `os.scandir(parent)` whose `.name.casefold() == wanted.casefold()` and whose kind matches, after rejecting any `wanted` that is empty, longer than 128 chars, or contains `/ \ : ` or a NUL, or ends in `.` or a space (ties on case resolve to the sorted-first name). Frames: scan one directory with `os.scandir`, keep files with an allowed extension, `st_size` in `1..MAX_IMAGE_BYTES`; `latest` collects the flat candidates and the newest day directory's candidates (day directories matched by `^\d{8}$`), sorts by `mtime_ns` desc, and returns the first that also decodes fully (read bytes, `images.inspect`, then `Image.open(...).load()` inside try/except); cache the decode verdict in a small dict keyed `(path, mtime_ns, size)` bounded to 256 entries so a poll re-decodes nothing when the file is unchanged. `list_frames` and `read_frame` re-derive the path only from matched names and finally verify `os.path.commonpath([root, realpath(full)]) == root`.
- [ ] **Step 4: Run and confirm GREEN:** same command — Expected: all pass.
- [ ] **Step 5: Commit** `feat(digi-twin): read-only reader for camera image folders` (files: both above).

---

### Task 2: Image routes

**Files:**
- Modify: `scada-mml-backend/digi_twin/routers/read.py`, `scada-mml-backend/digi_twin/routers/admin.py`
- Test: `scada-mml-backend/tests/test_digi_twin_live_images_api.py` (route functions called directly, no DB — same style as `test_digi_twin_api.py`; reuse the Task 1 tree helper by importing it from a shared `conftest_digi_twin`-style helper or duplicating the small fixture)

**Interfaces:**
- Consumes: Task 1 `live_images` API.
- Produces (read router, prefix `/api/digital-twin`, same dependencies as the rest of `read.py`):
  - `GET /image-folders/{folder}/latest` → `{"folder","day","name","size","taken_at"(ISO UTC),"mtime_ns","url"}` or `HTTPException(404, "No image yet")`; headers `Cache-Control: no-store`. `url` = `/digital-twin/image-folders/<folder>/file?day=<day>&name=<name>&v=<mtime_ns>` (urlencoded; relative to the API base, no `/api`).
  - `GET /image-folders/{folder}/days` → `{"days": [...]}`
  - `GET /image-folders/{folder}/images?day=&limit=50&offset=0` → `{"images": [{"name","size","taken_at","mtime_ns","url","thumb_url"}], "total": n}`; `day` required, `limit` 1..100.
  - `GET /image-folders/{folder}/file?day=&name=&thumb=0&width=` → image bytes with the sniffed media type; `thumb=1` returns a JPEG via `camera_thumbs.get_or_make(("twin", folder, day, name, mtime_ns, width), …)` (fallback to the original bytes when `camera_thumbs.make_thumbnail` returns None); `Cache-Control: no-store` unless `thumb=1` (`private, max-age=3600`).
  - Admin router: `GET /image-folders` → `{"folders": [...]}` with `Depends(require_admin)`.
  - Unknown folder / day / name → 404. A `FrameNotFound` is mapped to `HTTPException(404)` in one helper.

- [ ] **Step 1: Write failing tests:** latest returns name/day/url and `no-store`; latest on an empty folder is 404; `days` and `images` page and carry `total`; `file` returns bytes with `image/png` for a PNG; `file?thumb=1` returns `image/jpeg` no larger than the original for a big image; traversal strings in each path/query argument give 404; `read.router` routes all inherit the module's dependencies (assert `get_current_user` is among `read.router.dependencies`); `admin.list_image_folders` has a `Depends(auth.require_admin)` parameter (inspect `inspect.signature`) and returns `{"folders": [...]}`.
- [ ] **Step 2: Run, confirm RED** (`pytest tests/test_digi_twin_live_images_api.py -q` → AttributeError / 404 missing routes).
- [ ] **Step 3: Implement** the five routes with `def` handlers (sync, they hit the disk) delegating to `live_images`; build `taken_at` from `mtime_ns`.
- [ ] **Step 4: Run, confirm GREEN; then run the whole twin suite** `pytest tests/test_digi_twin_*.py -q` — Expected: all pass (DB tests may skip if no PostgreSQL).
- [ ] **Step 5: Commit** `feat(digi-twin): API routes for camera image folders`.

---

### Task 3: Scene document accepts the camera options

**Files:**
- Modify: `scada-mml-backend/digi_twin/layout_doc.py`
- Test: `scada-mml-backend/tests/test_digi_twin_layout_doc.py`

**Interfaces:** Produces `layout_doc.validate` accepting `options.imageFolder` (str, 1..128 chars, regex `^[A-Za-z0-9_. -]+$`, not `.`/`..`, only on `camera`) and `options.passBinding|failBinding|cycleBinding` (dict with non-empty string `table` and `value_col`, only on `camera`). Anything else raises `Invalid` naming the object.

- [ ] **Step 1: Failing tests:** valid camera with all four options passes; `imageFolder` of `"../x"`, `"a/b"`, `""`, 129 chars, a number → `Invalid`; `imageFolder` on a `machine` → `Invalid`; a binding missing `table` → `Invalid`; a scene with none of the options still validates (existing starter scene).
- [ ] **Step 2: Run, confirm RED.**
- [ ] **Step 3: Implement** `_check_camera_options(where, options, obj_type)` called from `validate`.
- [ ] **Step 4: Run `pytest tests/test_digi_twin_layout_doc.py -q`, confirm GREEN.**
- [ ] **Step 5: Commit** `feat(digi-twin): validate camera image-folder and inspection bindings`.

---

### Task 4: Pure panel logic and binding collection (frontend)

**Files:**
- Create: `scada-frontend/src/pages/digitalTwin/stationPanel.js`, `stationPanel.test.js`
- Modify: `scada-frontend/src/pages/digitalTwin/speed.js` (`collectBindings`), `speed.test.js`, `scada-frontend/package.json` (`test` script lists `stationPanel.test.js`)

**Interfaces:** Produces in `stationPanel.js` (relative imports only; import `bindingKey` from `./speed.js`):
- `stationFigures(obj, { device, readings, now, staleMs }) -> { pass, fail, cycleMs, yieldPct, verdict }` — each number is a finite number or `null`. Source per figure: the bound reading if fresh (finite value, finite ts, `now - ts <= staleMs`); else the linked device's `pass_count`, `fail_count`, `last_cycle_ms` (null if absent); else `null`. `yieldPct = pass/(pass+fail)*100` rounded to 1 decimal only when both are numbers and the total is > 0. `verdict` is `'pass' | 'fail' | null`: the `statusBinding` reading if fresh (>0 pass, 0 fail), else `device.last_ok` (true/false), else `null`.
- `ageLabel(takenAtMs, now) -> string`: `"just now"` (<5 s), `"12 s ago"`, `"3 min ago"`, `"2 h ago"`, `"yesterday"`/`"N d ago"`; a future time → `"just now"`; non-finite → `"—"`.
- `panelEmptyText({ folder, canEdit, folderMissing }) -> string`: no folder → admin: `"No image folder chosen. Use Edit scene to pick one."`, others: `"No image folder chosen for this camera."`; folder set → `"No image yet in {folder}."`; `folderMissing` → `"The folder {folder} was not found in the image root."`.

- [ ] **Step 1: Failing tests** for each function: figures from bound fresh readings; stale reading falls back to device counters; no bindings and no device → all `null`; yield 1 decimal, no yield when total 0 or either missing; verdict precedence (fresh status binding beats `last_ok`; stale status binding falls back); `ageLabel` boundaries (4 s, 5 s, 59 s, 60 s, 3600 s, 90 000 s, future, NaN); the three empty texts. In `speed.test.js`: `collectBindings` returns the camera's `passBinding`, `failBinding`, `cycleBinding` (and still dedupes by key).
- [ ] **Step 2: Run** `node --test --test-isolation=none src/pages/digitalTwin/stationPanel.test.js src/pages/digitalTwin/speed.test.js` from `scada-frontend` — Expected: FAIL (module missing / bindings not collected).
- [ ] **Step 3: Implement** `stationPanel.js` and extend `collectBindings` with `take(opts.passBinding); take(opts.failBinding); take(opts.cycleBinding)`; add the test file to the `package.json` `test` script.
- [ ] **Step 4: Run, confirm GREEN, then `npm test`** — Expected: all pass (previous 469 plus new).
- [ ] **Step 5: Commit** `feat(digi-twin): station panel figures, age and empty-state logic`.

---

### Task 5: API client and live image hooks (frontend)

**Files:**
- Modify: `scada-frontend/src/api/digitalTwin.js`
- Create: `scada-frontend/src/pages/digitalTwin/useStationImage.js`, `useImageFolders.js`

**Interfaces:**
- Consumes: Task 2 routes; `apiClient`.
- Produces in `api/digitalTwin.js`:
  - `fetchImageFolders() -> string[]` (admin; `data.folders`)
  - `fetchLatestFrame(folder) -> frame | null` (404 → `null`; other errors rethrown)
  - `fetchImageDays(folder) -> [{day,count}]`
  - `fetchImageFrames(folder, { day, limit, offset }) -> { images, total }`
  - `fetchImageBlobUrl(url) -> Promise<string>`: `apiClient.get(url, { responseType: 'blob' })` → `URL.createObjectURL`. (The `<img>` cannot send the Bearer header, same reason as `components/mimic/useAssetUrl.js`.)
- Produces hooks:
  - `useStationImage({ folder, enabled, intervalMs = 2000 }) -> { frame, src, status }` where `status` is `'idle' | 'loading' | 'ready' | 'empty' | 'error'`. Polls `fetchLatestFrame` with `refetchInterval`; when `frame.mtime_ns` + `name` changes, fetches the new blob URL, swaps `src`, then revokes the previous object URL; revokes on unmount; never refetches the bytes while `mtime_ns` is unchanged; `placeholderData: keepPreviousData` so the old picture stays until the new one is ready. Query keys: `['twin-frame', folder]`.
  - `useImageFolders({ enabled }) -> { folders, status }` (query key `['twin-image-folders']`, `staleTime: 30000`, `retry: false`).

- [ ] **Step 1:** add the five API functions (no test harness exists for axios wrappers; keep them 3-liners).
- [ ] **Step 2:** write the two hooks as specified.
- [ ] **Step 3: Verify:** `npm run build` — Expected: built, no errors. (Behaviour is exercised in Task 8's browser run; there is no React-hook test harness in this repo.)
- [ ] **Step 4: Commit** `feat(digi-twin): client and hooks for live camera images`.

---

### Task 6: Editor — pick the image folder and connect inspection data

**Files:**
- Modify: `scada-frontend/src/pages/digitalTwin/TwinInspector.jsx`, `TwinEditor.jsx`, `fields.jsx` (only if a shared control is needed), `TwinEditor.module.css`

**Interfaces:**
- Consumes: `useImageFolders`, `BoundValue`, existing `onConnect(field, current)` and `withBinding(obj, field, binding)` (works for any flat `options[field]`).
- Produces: `TwinInspector` gains props `imageFolders: string[]` and `imageFoldersStatus`; for `obj.type === 'camera'` it renders two new sections:
  - **Live image:** a `<select>` of `imageFolders` writing `onPatch({ options: { imageFolder: value || undefined } })`. Preselect nothing automatically, but when `imageFolder` is unset and a folder equals (case-insensitive) the camera's `device_code`, show a "Use {folder}" button that sets it. A stored folder not in the list shows as `"{name} (not found)"`. Empty list text: `"No folders yet. Create one named after the camera (for example ST-01) in the image root."`. The root path is never shown.
  - **Inspection data:** three rows (Pass count, Fail count, Cycle time) each with `BoundValue` + a button `Connect data column` / `Change data column` calling `onConnect('passBinding' | 'failBinding' | 'cycleBinding', current)`.
- `TwinEditor` calls `useImageFolders({ enabled: true })` and passes the list down; its binding dialog title for these fields is `Data column for {label}` (existing fallback) — no `requireTs` for them.

- [ ] **Step 1:** implement the sections; keep existing Status section for cameras unchanged.
- [ ] **Step 2: Verify:** `npm run build` and `npm test` — Expected: success, 0 failures.
- [ ] **Step 3: Commit** `feat(digi-twin): pick a camera's image folder and inspection data in the editor`.

---

### Task 7: Station panel in the viewer

**Files:**
- Create: `scada-frontend/src/pages/digitalTwin/StationPanel.jsx`, `StationHistory.jsx`, `StationPanel.module.css`
- Modify: `scada-frontend/src/pages/digitalTwin/TwinViewer.jsx` (render `StationPanel` instead of `ObjectPanel` when the selected object is a `camera`), `DigitalTwinPage.jsx` (pass `canEdit`)

**Interfaces:**
- Consumes: `stationFigures`, `ageLabel`, `panelEmptyText` (Task 4); `useStationImage` (Task 5); `live.readings`, `live.now`, `live.byCode`; `fetchImageDays`, `fetchImageFrames`, `fetchImageBlobUrl`.
- Produces: `<StationPanel obj device live canEdit onClose />`:
  - Header: label, device code, Running/Offline chip (device online), close button; `role="region"` with `aria-label="Station {label}"`; Escape closes.
  - Image area: the latest image (`src`) with a verdict badge (text `PASS`/`FAIL`, not colour alone) when `verdict` is known, caption `"{name} · {taken time} · {ageLabel}"`; empty state from `panelEmptyText`; while `status==='loading'` a quiet placeholder. Click enlarges inside the panel (toggle, no new dependency).
  - Tiles: Pass, Fail, Yield `%`, Cycle `ms`, with `—` for null.
  - **History** toggle: `StationHistory` shows a day `<select>` (from `fetchImageDays`, `flat` labelled "Loose files"), a paged grid of `thumb_url` thumbnails (24 per page, "Load more"), click a thumbnail to show that frame in the panel's image area with a "Back to live" button. Thumbnails load through `fetchImageBlobUrl`, are revoked on unmount.
  - Styles follow `DigitalTwin.module.css` tokens; panel width ~320px, scrolls vertically, never overflows the stage.

- [ ] **Step 1:** build the components per the interface; the non-camera `ObjectPanel` stays as is.
- [ ] **Step 2: Verify:** `npm run build`, `npm test`.
- [ ] **Step 3: Commit** `feat(digi-twin): camera station panel with live image and history`.

---

### Task 8: Browser verification, docs, memory

**Files:**
- Modify: `docs/CLAUDE.md` (twin bullet: image folders, `live_images.py`, station panel), `docs/MML_DEVELOPMENT.md` §7.19a (routes, camera options, history never deleted), memory file `C:/Users/milln/.claude/projects/C--dev/memory/digital-twin-module.md` (phase 3 status)

- [ ] **Step 1: Scratch run** (new scratch DBs `dt_dev_p5` / `mml_p5_app`, backend on 8099 with `DIGI_TWIN_IMAGE_ROOT` pointing at a scratch folder containing `ST-01\20261218\*.jpg`, `ST-01\*.jpg`, `ST-02` empty, a truncated jpg and a text `.jpg`; vite on 5174 with `VITE_API_TARGET=http://127.0.0.1:8099`; seeded users; simulator seeding `LINE-A`). Using the browser: as admin, edit a camera → pick `ST-01` in Live image → connect Pass/Fail columns to a `digi_twin` table → Save; leave editing; click the camera. Expected: panel shows newest valid image with caption, tiles filled, no console errors. Then drop a newer image into the folder → within ~3 s the panel shows it; open History → previous days and thumbnails, click one, Back to live; delete nothing. Camera with no folder and with `ST-02` (empty) shows the right empty text. Non-admin login: panel works, no folder picker. Network tab: `latest` polls, `file` fetched once per changed image.
- [ ] **Step 2:** `npm test`, `npm run build`, full backend twin tests, then the full backend suite with a throwaway `ENCRYPTION_KEY` — Expected: all pass.
- [ ] **Step 3:** update the docs and memory file; stop the scratch processes by PID, drop the scratch DBs, remove scratch folders and secret files.
- [ ] **Step 4: Commit** `docs(digi-twin): phase 3 station panel`.

---

## Self-review

- **Spec coverage:** folder reader and rules → T1; API incl. admin folder list → T2; scene options → T3 (flat-key ruling stated in Global Constraints); figures/fallbacks/age/empty text → T4; client + polling + authed blobs → T5; editor picker and bindings → T6; panel + history + a11y (region label, Escape, text badge) → T7; verification, docs → T8. Non-goals (dashboard, layers, Config, Reset, SSE) have no task.
- **Type consistency:** `Frame.mtime_ns` ↔ `mtime_ns` in `latest`/`images` JSON ↔ `useStationImage` change detection; option names `imageFolder`, `passBinding`, `failBinding`, `cycleBinding` identical in T3, T4, T6; `stationFigures` fields identical in T4 and T7.
- **Open for the builder (spec "left to builder"):** thumbnail width default (use `camera_thumbs.DEFAULT_WIDTH`), history grid layout, exact empty-state wording beyond Task 4's strings.
