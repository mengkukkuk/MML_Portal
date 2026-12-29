# Digital Twin: scenes grouped by region, factory and branch

Date: 2026-12-29 · Status: approved 2026-12-29

## Intent

Production will hold many plants. Scenes are found and organised by
Region → Factory → Branch → Production line → Scene, with an "All plants" view and filters.

## Approaches

1. **A group table, lines placed in a branch (chosen by the owner).** Scenes follow their line, so
   a plant's devices, SKUs and scenes stay together. Scenes of one line cannot be split.
2. Scenes placed in a branch directly. Existing scenes could be sorted at once, but a branch and
   the line's devices could disagree.
3. Region, factory and branch as text on each line. No new table, but spelling splits groups.

## What is built

- **Storage.** `digi_twin.plant_groups` (region / factory / branch, each under the level above) and
  a nullable `lines.branch_id`. A line without a branch is shown under "Ungrouped".
- **Picker.** A button with the open scene's name opens a searchable tree. "All plants" clears the
  region, factory and branch filters, which narrow each other. The last filter is remembered per
  browser. A line without a scene can be opened, which leads to the "Add a 3D scene" step.
- **Tile view.** A switch in the picker, remembered per browser, after the owner's sketch: rows of
  three tiles, region first, each choice opening the next row below. A line opens its scene, or a row
  of scenes when it has several. Admins get a "new" tile on every row.
- **Manager (admins).** Add, rename and delete groups; add and rename lines; move several lines to a
  branch. A group with anything in it cannot be deleted, nor a line with scenes or devices.
  A line opens to its devices, which can be deleted there (with their results) after a confirmation. Adding a scene asks for its line.

## Constraints and non-goals

- Every signed-in user sees every plant: no per-region permissions.
- No map or status dashboard. Groups cannot move to another parent. Scenes cannot move between lines (their devices would not).
