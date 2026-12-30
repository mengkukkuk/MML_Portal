# Digital Twin: Live stations for all plants

Date: 2026-12-30 · Status: approved 2026-12-30

## Intent

One page to watch every camera and every machine card of every stored scene, on a desk, a phone or a
control-room wall. Until now `/digital-twin/stations` showed only the cameras of the open scene.

## Approaches

1. **Shared requests, only for cards on screen (chosen by the owner).** Requests stay about the same
   with 5 or 500 cards. Needs three read-only requests on the server.
2. Today's cards as they are: less to build, but one to four requests per card every 2 seconds.
3. The server prepares and pushes everything: smoothest, but much more to build, and it would have to
   redo how a card follows the data source chosen in the page header.

## What is built

- **One band per production line**, in the scene picker's order, "Ungrouped" last. The line's name and
  region / factory / branch stand at the side; its cameras come first, then its machine cards.
- **None.** Every line stays on the page. Where it has no camera or no machine card it says "none".
  A missing reading is a dash or the reason, never a made-up value.
- **Filters** for region, factory, branch and line narrow each other. The page opens on all plants. The
  filter is in the address (`?show=`), apart from `?layout=&line=`, which only lead back to the 3D line.
- **Camera card:** newest picture, PASS / FAIL, pass and fail counts, yield, cycle time.
  Counts and the last result of an offline device are not shown as live. A fresh value from a bound
  column counts even when the camera has no device.
- **Machine card:** picture, product, size, container, batch, counter, last update.
- **A card opens** the full version: earlier pictures, recipe and camera parameters (admins edit), or
  the batch history. Also a link to the scene in 3D.
- **Screens:** one column on a phone, more and larger cards on a wall, a full-screen button.

## Server

- `GET /api/digital-twin/stations`: the plant tree, with each scene's cameras and machine cards.
- `POST /api/digital-twin/image-folders/latest`: the newest picture of up to 100 folders.
- `POST /api/schema/rows/batch`: the newest rows for up to 100 cards, one connection per data source.

## Constraints and non-goals

- Every signed-in user sees every plant. A card without its own data source follows the page header.
- No automatic scrolling or rotation. No sorting by problem. The 3D line keeps its own requests.
