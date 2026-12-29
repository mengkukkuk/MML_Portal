# Lighter 3D Models Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uploaded GLB models are shrunk in the admin's browser, so scenes on `/digital-twin` load fast over a network.

**Architecture:** A pure module shrinks a GLB's bytes; a web worker runs it. The original is uploaded as today, then the light file through a new endpoint that switches the model's `file` in `models.json`. Scenes store only the model id, so they follow without edits.

**Tech Stack:** meshoptimizer 1.1.1 (WASM), three 0.187 (maths only), React 19, MUI 7, TanStack Query, FastAPI, `node --test`, pytest.

**Spec:** `docs/superpowers/specs/2026-12-29-digital-twin-lighter-models-design.md`

## Global Constraints

- Parts are never renamed, reordered or removed. A part that would lose all its triangles keeps its original shape.
- The whole model's outer dimensions stay within 1%.
- Light version used only when at least 20% smaller. Shrinking never blocks an upload.
- Error limit 0.01, flags `Prune` and `Permissive`, normal weights 0.1.
- The light file is plain GLB: no Draco, Meshopt or KTX2.
- Endpoints are admin only, use `validate_glb` and its 80 MiB limit.
- New UI text goes through `t()` with Thai in `src/i18n/messages.js`. MUI imports are per path. Colours and spacing use tokens.
- New frontend test files are added to the `test` script in `package.json`.
- **No commits.** The owner commits. Each task ends with its tests passing instead.

## Review Focus

1. A textured model: its picture must still sit in the right place (Task 1, UV test).
2. A file that is already small, or cannot be shrunk: the upload goes through with the original (Tasks 1 and 4).
3. The light upload fails after the original succeeded: the model is usable and the dialog says so (Task 4).
4. "Make lighter" clicked twice, or by two admins: the second gets a 409 and no stray file is left (Task 2).
5. The original file is missing from disk: "Use original" is refused and the light version stays (Task 2).

## Files

| File (frontend paths under `scada-frontend/src/pages/digitalTwin/`) | Role |
|---|---|
| `glbShrink.js` + `glbShrink.test.js` (new) | GLB bytes in, lighter GLB bytes out |
| `glbShrink.worker.js`, `shrinkModel.js` (new) | Runs it off the page's main thread |
| `UploadedModels.jsx` (new) | The list with Make lighter / Use original |
| `ModelSetup.jsx`, `src/api/digitalTwin.js` | Dialog sizes and tick box, API calls |
| `localLoader.js`, `public/web.config`, `scada-mml-backend/main.py` | Browser cache |
| `scada-mml-backend/digi_twin/model_library.py`, `routers/admin.py` | Light file storage and endpoints |

---

### Task 1: Shrink a GLB

**Files:** Create `glbShrink.js`, `glbShrink.test.js`. Modify `package.json` (dependency `"meshoptimizer": "~1.1.1"`, test script).

**Interfaces — Produces:**
`async shrinkGlb(buffer: ArrayBuffer) -> { data: Uint8Array | null, reason: null | 'small' | 'shape' | 'failed', before: { bytes, triangles }, after: { bytes, triangles } | null }`.
`data` is null exactly when `reason` is set. It never throws; an unreadable file gives `failed` with `before.triangles` 0.

- [ ] **Step 1: Write the failing tests**, reading files from `public/digital-twin/`:
  - `Pack becomes much lighter`: for `uploads/685a0cba1a36473db2cfb2791ba43344.glb`, `before.triangles === 230420`, `after.triangles < 40000`, `after.bytes < 2_000_000`, `after.bytes === data.byteLength`.
  - `outer size holds`: load Pack before and after with `LocalLoader`; each `Box3` side differs by less than 1%.
  - `parts keep their names and order`: `components(scene).map(r => r.key)` from `glbMotion.js` is deep-equal before and after, for Pack.
  - `clips and textures are carried over`: for `cigarette/cig-maker.glb`, or a synthetic GLB if it returns `small`, the output's `animations`, `materials` and `nodes` deep-equal the input's after resolving accessor contents. For `other/hello3d.glb`, every embedded image's bytes are identical and every `TEXCOORD_0` value in the output exists in the input.
  - `a part never vanishes`: a synthetic GLB with one large grid and one tiny triangle keeps both primitives, each with an index count above 0.
  - `skinned and morphing parts are untouched`: a synthetic primitive with `JOINTS_0`, and one with `targets`, keep identical vertex and index contents.
  - `a small model says so`: `warehouse/wood-pallet.glb` gives `{ data: null, reason: 'small' }`.
  - `rubbish does not throw`: `new ArrayBuffer(8)` gives `reason: 'failed'`.
- [ ] **Step 2:** Run `node --test src/pages/digitalTwin/glbShrink.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Parse the JSON and BIN chunks. For each triangle primitive (mode absent or 4) without `targets` or `JOINTS_0`, and with float positions:
  - Read attributes honouring `byteStride`, `byteOffset` and normalised integers. Without indices, use 0..n-1.
  - `MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, attrs, stride, weights, null, 0, 0.01, ['Prune', 'Permissive'])`. `attrs` is the normal (weight 0.1 each) plus UV when present (weight 1 each). An empty result keeps the original indices.
  - `MeshoptEncoder.reorderMesh(indices, true, true)` gives the remap; apply it to every attribute, dropping unused vertices. Share accessors that were shared in the input.
  - Rebuild the BIN chunk from accessors and images still referenced. Animation, skin and image data are copied byte for byte. `nodes`, `materials`, `animations` and primitive order are not edited apart from accessor and bufferView numbers.
  - Compare world bounds before and after by walking the nodes with three's `Matrix4`. A side off by more than 1% gives `reason: 'shape'`.
  - Less than 20% smaller gives `reason: 'small'`.
- [ ] **Step 4:** Run the same command. Expected: PASS. Then `npm test`: all pass.

### Task 2: Store the light version

**Files:** Modify `digi_twin/model_library.py`, `digi_twin/routers/admin.py`. Test: `tests/test_digi_twin_model_library.py` (its `post` helper gains a `method="POST"` argument).

**Interfaces — Produces:**
- `model_library.set_light(model_id: str, data: bytes) -> dict` (catalog), `model_library.use_original(model_id: str) -> dict` (catalog), `model_library.uploaded() -> list[dict]`.
- `PUT /api/digital-twin/models/{model_id}/light` (multipart `file`), `DELETE` on the same path; both return the catalog.
- `GET /api/digital-twin/models` returns `{"models": [{id, name, category, file, bytes, original_bytes}]}` for entries whose `file` starts with `uploads/`. `original_bytes` is null without a light version; `bytes` is null when the file is missing.
- In `models.json`: `file` is the file in use; `original` exists only while a light version is in use.

- [ ] **Step 1: Write the failing tests:**
  - `test_light_version_and_back`: upload; PUT light gives 200; the entry's `original` is the first file, `file` is a new `uploads/<32 hex>.glb`, both exist on disk. DELETE restores the exact first entry, removes the light file and keeps the original.
  - `test_light_is_admin_only`: a viewer gets 403 for GET, PUT and DELETE.
  - `test_light_refusals`: unknown id 404; second PUT 409, with the same number of `.glb` files as before; broken bytes 422; DELETE without a light version 409; a built-in entry (`warehouse/x.glb`) 409.
  - `test_use_original_needs_the_file`: delete the original from disk, then DELETE gives 409 and the light file and entry are unchanged.
  - `test_failed_catalog_write_leaves_no_light_file`: `_save` raises OSError; `WriteFailed`, catalog bytes unchanged, no extra `.glb`.
  - `test_uploaded_lists_sizes`: `bytes` and `original_bytes` equal the file sizes on disk; built-in entries are absent.
- [ ] **Step 2:** Run `.\venv\Scripts\python.exe -m pytest tests/test_digi_twin_model_library.py -q`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** under the existing `_lock`, `_read` and `_save`. Always write the light file under a fresh `uuid4().hex` name, because browsers cache these names for a year. In `use_original`, save the catalog first, then delete the light file. Resolve paths from the catalog and refuse any outside `uploads/`.
- [ ] **Step 4:** Run the same command. Expected: PASS.

### Task 3: Let browsers keep uploaded models

**Files:** Modify `localLoader.js`, `public/web.config`, `scada-mml-backend/main.py`. Test: `modelLibrary.test.js`, `scada-mml-backend/tests/test_spa_cache.py` (new).

**Interfaces — Produces:** `main.static_headers(spa_path: str) -> dict`, defined at module level so it can be tested without a `STATIC_DIR`.

- [ ] **Step 1: Write the failing tests:**
  - `static_headers("digital-twin/uploads/a.glb") == {"Cache-Control": "public, max-age=31536000, immutable"}`; `static_headers("digital-twin/models.json")` and `static_headers("digital-twin/other/hello3d.glb")` equal `{"Cache-Control": "no-cache"}`; `static_headers("favicon.svg") == {}`.
  - With `fetch` stubbed, `LocalLoader.read('/digital-twin/uploads/a.glb')` asks with `cache: 'default'`, and `/digital-twin/other/a.glb` with `cache: 'no-cache'`.
- [ ] **Step 2:** Run both test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `_spa` passes `static_headers(spa_path)` to `FileResponse(candidate)`. `web.config` gets a `<location path="digital-twin/uploads">` after the `digital-twin` one, with `UseMaxAge` `365.00:00:00`.
- [ ] **Step 4:** Run both. Expected: PASS. Check that `web.config` parses as XML.

### Task 4: Upload dialog

**Files:** Create `glbShrink.worker.js`, `shrinkModel.js`. Modify `ModelSetup.jsx`, `src/api/digitalTwin.js`, `src/i18n/messages.js`.

**Interfaces:**
- Consumes: `shrinkGlb` (Task 1), the endpoints (Task 2).
- Produces: `shrinkModel(blob: Blob) -> Promise<result of shrinkGlb>` (one worker per call, terminated after; a worker error resolves to `reason: 'failed'`). `saveLightModel(id, blob)`, `useOriginalModel(id)`, both returning the catalog; `fetchUploadedModels()` returning the array. Uploads use the 90 s timeout of `saveTwinModel`.

- [ ] **Step 1: API and worker wrapper** as above. The worker is created with `new Worker(new URL('./glbShrink.worker.js', import.meta.url), { type: 'module' })`.
- [ ] **Step 2: Dialog.** After `dimensions(next)` succeeds, run `shrinkModel(next)` with the busy text "Making a light version…". Then show the two-row size table from the spec and the tick box "Use the light version", ticked. Without a light version, show one line instead:
  - `small`: "This model is already light. The original will be used."
  - `shape` or `failed`: "Could not make a light version. The original will be used."
- [ ] **Step 3: Save.** `saveTwinModel` first. The new entry is the one named `name.trim()` in the chosen category of the returned catalog. If ticked, `saveLightModel(id, data)`. If only that fails, keep the uploaded model, close, and notify with a warning: "{name} was added, but the light version could not be saved. Use Make lighter to try again."
- [ ] **Step 4: Thai** for every new string.
- [ ] **Step 5:** Run `npm test` and a `vite build` into a temporary folder. Expected: both succeed, and the build has a separate worker file.

### Task 5: Models already in the library

**Files:** Create `UploadedModels.jsx`. Modify `ModelSetup.jsx`, `ConfigSetup.module.css`, `src/i18n/messages.js`.

**Interfaces — Consumes:** `fetchUploadedModels`, `saveLightModel`, `useOriginalModel`, `shrinkModel` (Task 4), `libraryKey`.

- [ ] **Step 1: List** under the "3D model library" heading, query key `['twin-uploaded-models']`. Each row: name, category, size in MB ("4.6 MB, was 48.7 MB" with a light version), and one button: **Make lighter** or **Use original**. A row whose file is missing says "File not found" and has no button.
- [ ] **Step 2: Make lighter** fetches the model's file, runs `shrinkModel`, then `saveLightModel`. All row buttons are disabled meanwhile, with "Making a light version…" on that row. A model that cannot be shrunk shows the Task 4 reason on its row.
- [ ] **Step 3: After either action**, put the returned catalog into `libraryKey` through `modelLibrary(...)` and invalidate `['twin-uploaded-models']` (also after an upload in Task 4).
- [ ] **Step 4:** Thai for new strings, then `npm test`. Expected: all pass.

### Task 6: Check it for real

**Files:** Scratch scripts only, plus the spec's status line and the twin section of `docs/CLAUDE.md`.

Use a copy of `public/digital-twin` as `DIGI_TWIN_MODEL_ROOT` and a throwaway database. The owner's library is not converted.

- [ ] **Step 1: In Chrome:** upload a model with and without the tick, make an existing one lighter, go back to the original, and force the light upload to fail. Check each result on screen and on disk. Check an operator cannot reach the endpoints.
- [ ] **Step 2: Animation:** give `demo-press` a dense extra mesh, so that it is worth shrinking, and shrink it. A component rule and a clip still move the same parts.
- [ ] **Step 3: Time it:** Fill + Pack + Control, production build, 100 Mbps, same script as before. Expected: under 2.5 s (6.3 s before). Confirm the models are actually drawn, and that a second visit downloads no uploaded model again.
- [ ] **Step 4: Screenshots** of original and light side by side for Fill, Pack and Control, at normal distance and close up. Show them to the owner.
- [ ] **Step 5:** Run the whole frontend suite and all `test_digi_twin_*` files. Update the docs. Tell the owner that the API needs a restart and that existing models stay heavy until "Make lighter" is clicked.
