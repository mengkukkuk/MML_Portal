# Digital Twin: machine → product → conveyor workflow

Date: 2026-12-22 · Status: approved 2026-12-22

## Intent

Machines, products and conveyors behave as one line: when a machine reports output, a product
comes out of it onto a belt, carrying a tag with that product's live values.

```
machine ── table has new output? ── yes ──> product leaves the machine with its tag, rides the belt
   ^                │
   └──── no ────────┘   (machine shows STALE)
```

## Goals

- A **Workflow** switch on each Machine and each Product.
- A workflow machine says which product comes out and onto which conveyor.
- Each released product carries values from the database row that released it.
- Belt speed still comes from the belt's data column, as today.

## Not in this version

- A second machine consuming products. (Handing products from one belt to the next is now covered by
  `2026-12-23-digital-twin-conveyor-network-design.md`.)
- A stored history of releases. Each screen animates what it sees while it is open.
- Choosing the product variation from a data value (for example SKU → bottle or can).

## Must not happen

- Products released just because the page opened, the scene changed or the header's data
  source changed.
- Any change to a scene that has no workflow switched on.
- Writes to the plant database. This feature only reads.

## What you set up

**Product, Workflow on** — it becomes a template. It shows in the editor with a `TEMPLATE`
label, is hidden in the live view, and its own speed setting is not used.

**Machine, Workflow on** — not offered for tower lights, counters, gates or displays.

| Setting | Meaning |
|---|---|
| Product | one of the scene's workflow products |
| Conveyor | the belt it comes out onto |
| Table | connection, table, date-and-time column (required), optional filter column and value |
| Release a product when | **a count column goes up** (default) · a new row arrives · an on/off column turns on |
| Count / on-off column | for the last two rules |
| Columns that identify a row | up to 2 (for example batch and SKU), count rule only: each has its own count |
| Tag lines | up to 4, each a label and a column |
| Result column | optional: colours the tag pass (green) or fail (red) |
| Show STALE after | seconds without a release, default 30 |

All columns come from the one table. The server reads at most 8 different columns at once; a
column used twice (batch as identity and as a tag line) counts once. The inspector stops you at 8.

A product comes out as a copy of the template: same design, size, colour and rotation. A machine
with no product or conveyor chosen releases nothing. With no tag lines and no result column, the
product has no tag.

**Default release rule: a count column goes up.** Confirmed: the table holds one row per product
per batch, and its count climbs as items are made. The identity columns are the batch and the
product. The other two rules stay available.

## How it behaves

- The table is read every 2 seconds, newest rows first (up to 50).
- The first read after the live view opens only records where things stand. Nothing is released.
  The same happens after a change of scene or header data source, and after 10 seconds without a
  read (hidden tab, lost connection). Output made during such a gap is not replayed.
- **New row:** every row not seen before, and no older than the newest seen, releases one product,
  oldest first. It needs a table that only adds rows: a row edited in place counts again. Rows
  that arrive late with an older timestamp are not picked up.
- **Count:** counts are followed separately for each identity (batch and product, say). A rise of
  N releases N products. Where a tag line or the result uses the count column, each product shows
  its own number, oldest first: 20 to 30 shows 21 to 30 (changed 2026-12-23). A rise of more than
  20 releases the highest 20. Other tag values are the row's. An identity that first appears in a newer row
  releases its count; when the first read was full (50 rows), so the identity may only have been
  out of view, it releases one (changed after review, 2026-12-22). A drop releases nothing and becomes the new starting point. With no
  identity columns, only the newest row's count is followed.
- **On/off:** off to on releases one. A flick shorter than the gap between reads is missed.
- Tag values are fixed at release and do not change while the product rides.
- A burst is released one after another with a gap, so products do not overlap.
- A stopped or `NO DATA` belt holds releases until it moves.
- Limits: 20 released at once, 20 waiting per belt, 40 riding per belt. Extra ones are skipped.
- A product leaves the machine with a short push to the nearest point of the belt, rides to the
  end of the belt and disappears. With reduced motion switched on, the push is left out.
- With several header data sources selected, the first is read, as belts do today.
- Machine label: `STALE` when nothing has been released for the set time, `NO DATA` when the
  table cannot be read or returns no rows.
- Releases happen in the live view only. The editor stays still.
- Deleting the chosen conveyor or product clears that setting on the machine.

## The tag

The one new visual idea: a **tie-on traveller tag**, the card that follows a batch round a
factory floor. Everything else keeps the twin's current look.

```
      ╭─○──────────────╮
      │ Lot     B2210  │
      │ SKU   ORG-500  │
      │ Batch      07  │
      ├────────────────┤
      │ ███ PASS ███   │
      ╰───────┬────────╯
           [bottle]  ──►
```

- Manila card `#E9D8A6`, ink `#17202E`, a punched hole and a string down to the product.
- Result stripe in the twin's existing green `#22C55E` and red `#EF4444`, with a word, so it
  does not rely on colour. `true`, `1`, `OK`, `PASS` show green PASS; `false`, `0`, `NG`, `FAIL`
  show red FAIL; anything else shows the value itself on a grey stripe; no value, no stripe.
  Letter case does not matter.
- Labels in the system sans, values in the system monospace so digits line up. No downloaded
  fonts, so it works on a plant PC with no internet.
- To limit clutter, the 3 newest products on a belt show the full tag and older ones a small
  stub with the first line. Clicking a product shows all its values in the side panel.

## Approaches considered

| Approach | Trade-off | Choice |
|---|---|---|
| Read each value as its own latest reading | Works with any table, but products in one burst share values | Dropped: your data has a row per product |
| Read rows from one table | Values come from the row that released the product; all columns must be in that table | **Chosen** |
| Server records each release | Same view on every screen and a history, but needs a new service and table | Dropped for now |

## Left to the builder

- The workflow settings live in `options.workflow` on the machine and product, validated by
  `digi_twin/layout_doc.py`. Released products are runtime only and never saved in the scene.
- Rows are read with the existing `GET /api/schema/rows`. No server endpoint changes. The
  table is picked with `fromPrimarySource(tables, sources)`, never `tables[0]`.
- A separate query hook for workflow rows: header `selectionKey` in the query key, `gcTime: 0`,
  no placeholder data, and no baseline from a read made before the view mounted.
- Release detection is a pure module with its own tests, keyed by scene, machine, table
  settings and header data-source selection.
- New rows are told apart by the raw timestamp text plus the full row contents (`Date.parse`
  drops microseconds). Identical rows are counted, so two identical rows are two products.
- A small table-and-columns dialog built on `useBindingCatalogue`.
- Clicking a released product needs a runtime lookup: it is not in `scene.objects`.
- The 8-column cap is enforced in the inspector and again in `layout_doc.py`.
- Push duration, gap between burst releases, and the tag's size.

## How it will be checked

- `node --test` for release detection and the belt motion; `pytest` for scene validation.
- In the browser, using faked table responses, so nothing is written to your database.
