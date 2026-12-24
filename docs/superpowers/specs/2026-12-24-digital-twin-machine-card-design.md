# Digital Twin: machine card in the live view

Date: 2026-12-24 · Status: approved 2026-12-24

## Intent

Machines such as Counter, Fill and Pack (scene "Meter Station") get a live card with what the
machine is making now and what it made before. The layout is the owner's sketch: name, real
image, product details, Batch history button.

## Approaches

1. **One table connection per machine (chosen).** One read gives both the card and the history;
   setup is one dialog. Every value must come from the same table.
2. One data column per field, like camera counts. Flexible, but five dialogs per machine and the
   history still needs its own setup.
3. Table and column names fixed in code. No setup, but breaks as soon as a name differs.

## What is built

- **Switch.** "Machine card" on machine objects (not tower lights, counters, gates or displays).
  Stored in `options.machineCard`. Machines without it keep the current small panel.
- **Settings.** Image folder; connection, table, date-and-time column, filter column and value
  (for example `station` = `Pack`); one column each for product name, size, container, batch ID
  and counter. Columns named like `public.staging_trigger` are filled in automatically.
- **Card.** Title bar with the machine's name; image frame cut at top-left and bottom-right;
  detail block with a header strip and left gutter (product name, size and container large;
  batch ID, counter, last updated small); bevelled Batch history button, centred.
- **Real image.** A photo of the physical machine: the newest picture in the chosen image folder.
- **Values.** The newest row by the date-and-time column, read every 2 seconds. "Last updated at"
  is that column.
- **Batch history.** Replaces the card body with a list: newest row per batch ID, newest first,
  from the newest 50 rows read. Batch ID, product, counter, time. A button goes back.
- **Empty states.** Not set up, no rows, source not answering, and empty value are each said
  plainly. No made-up values.

## Changed during the build (2026-12-24)

The staging tables were filled with data before testing: `staging_trigger` holds one current row
per machine position and `staging_counter` one row per batch. History read from the card's table
would list a single batch, so there is now an **optional history table** (`machineCard.history`):
its own date-and-time, batch, counter and product columns, with the card's connection and filter.
Left unset, history comes from the card's table as designed above. The non-goal below about
`staging_counter` no longer applies.

## Constraints and non-goals

- Reads only, through the existing `/schema/rows` path. No new endpoint.
- No uploading pictures from the portal, no history export, no editing values.

## Test data

Connection `localhost_public`, database `mmldata`. Mock rows go into `public.staging_trigger`
and `public.staging_counter` (both empty before this work).

## Counter has its own read (2026-12-24)

The main counter usually comes from `staging_counter`, not from the table that describes the product, so it
is set up on its own: `options.machineCard.counter = { source: {datasource_id, table, ts_col, filter_col,
filter_val}, col }`. The dialog has three groups: Product details, Counter, Batch history.

- "Last updated at" shows the newer of the product row and the counter row.
- A card saved before this has no `counter` and still reads `cols.counter` from the product row. Opening its
  dialog fills the Counter group from the history table (else the product row); saving moves it over.
- History "Same as above" shows a counter only when the counter comes from that same table.

## Batch history has its own read (2026-12-24)

`history` is `{source, cols}`, the same source shape as the card's and the
counter's: its own connection, table, date column and filter. Without it the
history follows the product details.

Older cards stored `{table, ts_col, cols}` and borrowed the product connection
and filter. They are still read that way (`historySetup`), and the dialog saves
them in the new shape.
