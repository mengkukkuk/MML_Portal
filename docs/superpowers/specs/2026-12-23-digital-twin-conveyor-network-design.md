# Digital Twin: joined conveyors, new belt pieces and a draw tool

Date: 2026-12-23. Branch: `digi_twin_v1`.

## Intent

Lay out a real line in the twin: several belts that behave as one, bends and branches, and shapes
that are not in the palette. Speed still comes from the belt's data column, and products released by
workflow machines travel the whole line.

This brings in "handing products from one belt to the next", which the 2026-12-22 workflow design
left out.

## Pieces

All are `type: "conveyor"`; `options.variant` picks the shape. `size` stays `[length, height, width]`
with `size[2]` the belt width. No variant (or a GLB model) is today's straight belt.

| Variant | Ends (direction of travel is +X) | Default size |
|---|---|---|
| straight | in at the start, out at the end | 6 × 0.4 × 1 |
| `curve` | in at the west, out after a quarter turn left or right (`options.mirror`) | 2 × 0.4 × 1 |
| `tee` | 3 arms: west, east, and north (`mirror`: south) | 2 × 0.4 × 1 |
| `cross` | 4 arms | 2 × 0.4 × 1 |
| `splitter` | one full-width in; two half-width outs side by side, at ±width/4 | 2 × 0.4 × 1 |
| `joiner` | two half-width ins side by side; one full-width out | 2 × 0.4 × 1 |
| `path` | drawn: `options.points` `[[x, z], …]` relative to the object, corners rounded | drawn × 0.4 × 1 |

The splitter is one full-width belt for its first part, then two one-lane belts running straight on.
The joiner is the reverse. (User's correction, 2026-12-23.)

## Joining

- A join is stored on the upstream end: `options.links[outEnd] = {id, port}`. It counts only while
  the two ends still touch (0.1 m) and face each other. Moving a piece away unjoins it.
- Joins are made when a belt is added, moved, rotated or resized. Existing scenes are untouched
  until edited, so they behave as before.
- Dragging a belt end near a compatible end snaps it on. A straight, curve or drawn belt that was
  not joined takes the width of the end it joins.
- A junction arm takes its direction from what is attached: fed by a belt, it is an entry; feeding a
  belt, it is an exit. Two junctions do not join directly; put a belt between them.

## Speed

A run is a chain of straight, curve and drawn belts. It has one speed: the first piece's setting and
run flag. A junction, splitter or joiner starts a new run and its own setting. Followers show whose
speed they use. Only the first piece shows the speed label.

## Products

- A product moves onto the joined piece at the end of each one, keeping the distance travelled.
- It never passes the product ahead. It waits at the end of a belt while the next one is stopped.
- Splitter: products take the lane its rule says (next section); with nothing set, the lanes take turns.
- Junction setting `options.junction.rule`: `turns` (default) takes the joined exits in turn;
  `result` sends PASS to `passExit` and FAIL to `failExit`, anything else straight on; `exit` always
  uses `exit`. With no joined exit the product goes straight on and drops off.
- A closed loop is allowed; a product is removed after 200 hand-overs.
- Hand-placed products follow the line by the same junction and splitter rules, then start it again.
  They keep their home belt's speed the whole way and do not queue.

## Splitter lane rule

`options.split`, asked for by the user on 2026-12-23.

- `mode: "ratio"` with `left`, `right` (whole numbers 0 to 99, not both 0): that many products to the
  left, then that many to the right, repeated. Default 1 : 1.
- `mode: "condition"`: products keep the `main` lane (`left` or `right`) and take the other one while
  the condition holds. The user chose to offer both kinds of condition, picked per splitter:
  - `when: "data"`: a data column (`binding`) compared by `op` (`=`, `!=`, `>`, `>=`, `<`, `<=`) with
    `value`. The latest row counts, whatever its age; no reading means the main lane.
  - `when: "result"`: the arriving workflow product's verdict equals `result` (`pass` or `fail`).
    A numbered result or no verdict means the main lane.
- The lane is picked when the product enters the splitter. Released and hand-placed products share one
  count, so the ratio covers every product through that splitter.

## Drawing

"Draw a belt" in the palette: click the floor for each corner, Enter or double-click to finish,
Backspace removes the last corner, Esc cancels. A first or last corner near a free end joins it.
The result is one `path` piece and one undo step.

## Limits and non-goals

- Curves, junctions, splitters, joiners and drawn belts are flat; only straight belts incline.
- No collision between products on different lanes or crossing routes beyond the entry rule.
- Server: new checks for `points`, `links`, `junction` and `split`. They apply after the API restarts; saving
  works before that.

## Approaches considered

1. **Pieces with ends that join (chosen).** Every shape is a piece with local routes; today's belt is
   one of them. A drawn belt is one more piece.
2. One drawn network with pieces appearing at bends. Quicker to lay out, but replaces today's
   conveyor and makes per-section speed harder.
