# Digital Twin: history clean-up

Date: 2026-12-29 · Status: waiting for approval

## Intent

Results, sensor readings, alerts and pictures sent by devices are kept forever. The tables are almost
empty today, but with many plants they and the picture folders would grow without limit. This keeps
them bounded. It does not make today's pages faster.

## Approaches

1. **Nightly clean-up with limits (chosen by the owner).** Runs by itself. Deletes for good, so it is off
   until an admin has seen what it would delete.
2. A "Clean up now" button only. Full control, but works only if someone remembers it on every site.
3. Tables split by month. Fast for very large amounts, but means rebuilding tables; not needed at this size.

## What is kept (limits chosen by the owner)

| Data | Kept |
|---|---|
| Pictures of OK parts | 30 days |
| Pictures of NG parts | 180 days |
| Inspection results | 1 year (365 days) |
| Sensor readings | 30 days, and always the newest of each sensor |
| Alerts | 1 year, and always those nobody acknowledged |
| Daily OK / NG totals per device | forever |
| Logs of who changed settings | forever |

## What is built

- **A "History clean-up" card** in Config & setup, admins only:

      History clean-up                                   Off
      Pictures of OK parts    [ 30 ] days     1,204 to delete · 2.1 GB
      Pictures of NG parts    [180] days          0
      Inspection results      [365] days          0
      Sensor readings         [ 30 ] days    88,310
      Alerts                  [365] days          0
      Runs every night at 02:00.   Last run: never
      [Save limits]   [Turn on…]

  The counts are for the saved limits. "Turn on…" repeats them and says that deleting cannot be undone.
  Shortening a limit while clean-up is on asks the same way. It can be turned off at any time.
- **The nightly run**, at 02:00 server time. If the server was off then, it runs once after the next start.
  The card shows when it last ran, what it deleted, and any error.
- **Daily totals.** Before a day's results are deleted, its OK and NG counts per device are stored.

## Rules

- Off by default on every site, including after an upgrade.
- Only pictures the portal saved itself (those listed in `inspection_images`) are deleted. Files a
  camera writes straight into its folder are never touched, so those folders can still grow.
- Each device's latest result and its pictures always stay, because the station panel shows them.
- Pass / Fail counters on the panels do not change.
- Results are deleted by whole days, in the same transaction that stores that day's totals, so a part is
  never counted twice or lost from the totals.
- A result older than the limit that a device sends again is answered as already recorded, and is not
  counted. Without this, a deleted result could be counted twice.
- A limit is at least 7 days. Results must be kept at least as long as NG pictures.
- A failed clean-up never disturbs the rest of the portal. It is logged and tried again the next night.

## How (builder's calls)

- New module `digi_twin/cleanup.py`, three tables in `sch_digi_twin.sql`: `cleanup_settings` (one row),
  `cleanup_runs`, `daily_totals`. Routes under `/api/digital-twin/cleanup`, admin only.
- One background task started with the API, like the alarm check. A database lock stops two servers
  from cleaning at the same time.
- Small batches with a pause between them, for at most one hour a night; the rest follows the next night.
- A picture's file is deleted before its row. If a file cannot be deleted, its row stays and it is tried again.
- New indexes on `twin_events.result_id` and `device_state.last_result_id`. Without them, deleting each
  result would search the whole alerts table.
- "Day" means the server's local day. Totals are deleted only when their device is deleted.

## Not included

- Live updates and dropping the unused hourly yield calculation: the next job.
- Showing the daily totals on a page.
- Clean-up of plant databases, Monitor's inspection images, or files written by cameras.
- Exporting data before it is deleted.

## Done when

- With clean-up off, nothing is ever deleted.
- On a throwaway database and picture folder: the counts shown equal what a run deletes, and everything
  under Rules has a test, including a run stopped halfway and a file that is locked.
- Existing tests pass. New text has Thai.
