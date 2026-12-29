# Digital Twin: lighter 3D models

Date: 2026-12-29 · Status: approved and built 2026-12-29

## Intent

`/digital-twin` loads slowly. Uploaded CAD models are used exactly as exported: "Fill" is 48.7 MB and
1.09 million triangles. A scene with Fill, Pack and Control took 6.3 s to load at 100 Mbps, against
about 1.1 s for an empty scene (production build, faked API, one PC).

## Approaches

1. **Shrink on upload, in the admin's browser (chosen by the owner).** Smaller download and less to
   draw. Very fine detail can look simpler close up.
2. Compress the download only. Same shape, about a quarter of the size, but every triangle is still drawn.
3. Shrink on the server. Same result as 1, but needs extra software on every plant's server.

## What is built

- **Upload.** After a file is chosen, a light version is made and the dialog shows both sizes:

      Fill.glb
      Original   48.7 MB   1,087,094 triangles
      Light       4.6 MB      97,253 triangles
      [x] Use the light version

  Ticked by default. Unticked, the model is uploaded as it is today.
- **Existing models.** Config & setup > 3D model library lists the uploaded models with their size and
  **Make lighter**, or **Use original** once a light version is in use. Nothing is converted without a click.
- **Scenes follow by themselves.** A scene stores the model's id, not its file, so every scene using
  the model gets the light version at its next page load.
- **The original is kept** on the server and is not downloaded by scenes. "Use original" switches
  back and deletes the light file only.
- **Browser cache.** Files in `digital-twin/uploads/` have unique names that are never reused, so
  browsers keep them for a year. `models.json` and the built-in models are still checked each time.

## Rules

- Parts are never renamed, reordered or removed: animations and component rules find a part by its
  name and position in the model. A part that would lose all its triangles keeps its original shape.
- The model's outer dimensions must stay within 1%, because a model is stretched to fit its stated size.
- Textures, colours and animation clips are carried over unchanged. Skinned or morphing parts are
  left as they are.
- When the light file would not be at least 20% smaller, or shrinking fails, the original is used and
  the dialog says so. Shrinking never blocks an upload.

## How (builder's calls)

- `meshoptimizer` 1.1.1, already installed through another package, becomes a direct dependency.
  Shrinking runs in a web worker, so the page stays usable. Settings, tightened after
  the review: error limit 0.01 with `Permissive`; 0.002 for a part with a picture or painted colours, or
  a model that is one part. Changes of shading weigh fully. Loose details are never pruned, and points
  where two colours of a part meet stay put. (The trial's looser settings damaged Fill's shading.) GLB reading and writing is a plain module with its own tests.
- The original is uploaded first through the existing `POST /models`, then the light file through a new
  `PUT /models/{id}/light`. If the second step fails, the model still works. `DELETE` on the same
  address is "Use original". Both are admin only and use the existing GLB checks and 80 MiB limit.
- In `models.json`, `file` stays the file in use; `original` is added while a light version is in use.
- The light file is plain GLB, not Draco or Meshopt packed, so the loader and the upload checks stay
  as they are.
- Cache headers in `web.config`, in the backend's own file serving, and in `localLoader.js`, which
  asks for a check each time today.

## Not included

- Simpler versions for far-away objects, pausing the 3D view when still, clean-up of old readings,
  live push from the server. Each is its own piece of work.
- The built-in cigarette models (about 1 MB or less each).
- Deleting models from the library.

## Done when

- The Fill, Pack and Control scene loads in under 2.5 s at 100 Mbps in the same test (6.3 s today).
- Light and original look alike at normal viewing distance, checked with screenshots, and a close-up
  of each is shown to the owner.
- An animated model still animates after shrinking.
- Existing tests pass; new tests cover the rules above and both new endpoints. New text has Thai.
