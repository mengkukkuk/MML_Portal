# Digital Twin: model transformation (resize by dragging an edge)

Date: 2026-12-30 · Status: approved 2026-12-30

## Intent

Sizing a model means typing three numbers in the inspector. An admin should be able to pull the
model to size in the 3D view. The typed fields stay, and follow the drag.

## Approaches

1. **Drag an edge, one dimension per drag (chosen by the owner).** The first pull picks the dimension.
2. An edge changes both dimensions beside it. Faster for rough sizing, easy to change one by accident.
3. three.js scale handles. They scale from the centre, and are another gizmo.

## What is built

- **Transform** in the editor's command bar, or `T`. While on, the move/rotate gizmo is hidden, the
  selected model shows its box, and a press on a model's body no longer moves it.
- The side opposite the pull stays put. Exceptions: a belt's width grows evenly about its centre line
  so joins hold; a display that turns to the viewer grows about its centre, and its depth
  is typed only.
- Products keep sitting on their belt or the floor unless their Y was set by hand.
- Curves and junctions: pulling an end changes the length, pulling a side changes the belt width.
  A drawn belt has no length to pull; its corners set it.
- Sizes snap to 0.05 m, or 0.01 m where the side is under 0.5 m. The smallest is 0.05 m.
- One undo step per drag. Esc cancels the drag; Esc again leaves the mode.

## Non-goals

Proportional scaling, scaling several models at once, and any change to how scenes are stored.
