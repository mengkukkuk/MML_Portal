# Digital Twin: more than one product per machine

**Status:** built on 2026-12-25, not committed. Checked on a copy of "Meter Station" with faked
tables; the two reads were also run on the real tables. "Fill 3" in "Meter Station" now has it on.
A real rise of 2 on the mock counter released two cans (2026-12-25).
**Supersedes:** the 2026-12-22 workflow spec's non-goal "Choosing the product variation from a data value".

## Goal

A workflow machine releases the model mapped to the product that is running now. With the toggle
off, the machine works exactly as it did before.

## How it works

Two reads, each with one job:

| Question | Answered by |
|---|---|
| When does a product come out? | The **Machine card counter** rises |
| Which product is it? | The **newest row** of the table chosen under "Map products" |

Inspector, on a workflow machine with "> 1 product" on:

```
WORKFLOW
[x] Workflow
[x] > 1 product
    staging_trigger.sku_name · YHE line1-Fill-1 · Mapped 2
    [ Map products ]
Conveyor  [ Belt 1            v ]
Counts on the Machine card counter: staging_counter · line1-Fill-1 · count01
```

"Map products": connection, table, product name column, date-and-time column, and an optional
filter. It starts from where the Machine card reads the product name. "Running now" shows what the
newest row says. Then each name gets a model and colour.

## Rules

1. The counter is the one the card displays: its own counter read, else the counter column of the
   product row. The workflow's own table settings are ignored and hidden, and kept for when the
   toggle goes off.
2. When the batch history reads the same table as the counter, the batch column tells rows apart,
   so a late update to an old batch releases only its own rise.
3. The name is read after the count on every poll. If it cannot be read, the whole poll fails. The
   rise comes out if reads resume within 10 seconds (`GAP_MS`); after that, counting starts again
   silently.
4. A change of name alone releases nothing, and changing the mapping does not restart counting.
5. No name, or a name that is not mapped: the "Any other value" model.
6. Products carry no tags. The count and result are on the Machine card.
7. Only rises seen while the live view is open come out; one poll releases at most 20.

## Saved settings (`options.workflow`)

| Field | Holds |
|---|---|
| `multi` | the toggle |
| `typeSource` | `datasource_id`, `table`, `ts_col`, `filter_col`, `filter_val` |
| `typeCol` | the product name column |
| `types` | name, model and optional colour, mapped names only, at most 500 |
| `otherModel`, `otherColor` | for any other name |

The card settings are never copied into the workflow.

## Colour per name

Each mapping row has a colour swatch with a reset. Uploaded GLB models keep their own materials,
so their swatch is off. Built-in defaults live in `MODEL_COLORS` (`productTypes.js`).

## Code

- `machineCard.js`: `cardCounter`, `cardNameSource`
- `workflow.js`: `machineWorkflow` takes the card counter when `multi` is on
- `productTypes.js`: `readRunningName`
- `ProductMapDialog.jsx`, `useWorkflow.js`, `digi_twin/layout_doc.py`

The backend service needs a restart for the new server check.

## Meter Station

- Three machines and "Conveyor 4" (revision 17). Only "Fill 3" has the workflow on.
- "Pack" and "Fill 3" both filter their card counter to `line1-Fill-1`.
- "Counter 4" reads `pos = Counter`, which has no rows.
