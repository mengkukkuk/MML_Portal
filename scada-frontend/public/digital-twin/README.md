# Digital Twin model library

After the initial frontend deployment, edit the files in the web site's physical
`digital-twin` directory. The Windows installer puts it under
`<installation folder>/static/digital-twin/`. For local development use
`scada-frontend/public/digital-twin/`. The files are publicly served. Do not
put credentials, private documents or source projects in this directory.

## Upload from Config & setup

An administrator can open Digital Twin > Config & setup > 3D model library.
Choose New category to create a named group and select one of the four
behaviours. Choose Upload GLB to use an existing group. Select a self-contained
GLB up to 80 MiB, review its name and dimensions in metres, and upload it.
Return to 3D line > Edit scene to place the model. All lines share the library.

The API service needs modify access to this directory, including models.json
and uploads/. When the frontend and API use separate directories, set
DIGI_TWIN_MODEL_ROOT to the absolute path of the served digital-twin directory
on the API host. Both processes must see the same files.

## Add a design manually

1. Export a self-contained binary glTF 2.0 file (.glb), Y up, with embedded
   textures. Use ordinary uncompressed meshes and PNG or JPEG textures. Export
   a static pose. Animation clips, Draco and KTX2 are not supported.
2. Create the folder `machine` here and copy in `robot-arm.glb`.
3. Open `models.json`. Add the following object to the `categories` array,
   with a comma between it and the previous object. If Machine already exists,
   add just the new model to its `models` array.

```json
{
  "name": "Machine",
  "type": "machine",
  "models": [
    {
      "id": "robot-arm",
      "name": "Robot arm",
      "file": "machine/robot-arm.glb",
      "size": [1.5, 2, 1.5]
    }
  ]
}
```

4. Save as UTF-8 JSON. Refresh the browser, choose **Edit scene**, then
   expand **Machine**. Click or drag the new design. Save the scene as usual.
   To change an existing object's appearance, select it and use **Design**.
   No build, service restart or database migration is needed.

## Categories and behaviour

Use an existing name to extend a group, or choose a new name such as
**Packaging** to create a group. Each group has one behaviour type.

| Existing group | Type | Behaviour |
| --- | --- | --- |
| Machine | machine | Device status and beacon |
| Camera | camera | Inspection images and live station panel |
| Product | product | Rides a conveyor and inherits its speed |
| Conveyor | conveyor | Speed binding, moving belt surface and product transport |

For a conveyor, align its length with X and leave the top clear for the moving
belt. Products travel along that axis. The model's own materials supply its
colours. Size is [length X, height Y, width Z] in metres. The viewer centres
the model and fits each axis independently. Match the original proportions
to avoid stretching. Changing the default size affects new placements only.

## Test the Animation Inspector

In the layout editor, add **Animation examples → Demo press**. Open
**Animations → Play embedded clip** with **Entire model** selected. The
two-second `Press_cycle` moves the head and turns the flywheel. A fixed input
of 1 runs the clip at normal speed. Connect a numeric run flag to pause it
at 0 and resume it at 1. Choose **Once when speed becomes positive** for
one stroke on each rising edge.

For product-driven playback, configure **Properties → Workflow** on the imported
machine with a product template, conveyor and source. In **Animations**, select
the clip and set **Playback trigger → Workflow · once per product**. New clips
default to this trigger when Workflow is already enabled. **Preview once** tests
the clip without releasing a product. Save the layout and open the live view.
Each product entering the belt queues one full playback at the clip's original
speed. A stopped or crowded belt delays the trigger until the product can enter.

### Trigger a piston stroke without a clip

1. Configure **Properties → Workflow** on an imported machine.
2. Under **Components**, select the moving piston or its assembly. For the
   Demo press, select `Press_head` and remove any clip driving that same part.
3. Choose **Add animation → Linear movement** and select
   **Animation trigger → Workflow · once per product**.
4. For the Demo press at its default size, choose parent axis Y and set travel
   distance to −0.425 m. Set one-way time to 0.5 s and hold to 0.2 s.
5. Click **Preview once**. The head moves down, holds, then returns home.
   Save the layout to run this cycle for each product in live view.

Each rule can have a start delay. Component rules on one machine share a
cycle, so the next product waits for the longest rule to finish animating.
The conveyor continues moving independently. Colors, illumination and
visibility use an active time and then revert. Workflow rules use product
releases instead of polling a separate column for each part.

For independent controls, remove the clip rule first. Open **Components**,
select the named assembly or mesh, then choose **Add animation**. Try these
settings with **Preview** before connecting a column.

| Component | Type | Input | Output |
| --- | --- | --- | --- |
| Press_head | Linear movement, Y | 0 to 100 | 0 to −0.425 m |
| Flywheel | Continuous rotation, Z | 0 to 60 | 0 to 60 RPM |
| Status_lamp | Illumination | 1 to 1 | Green on 1 |
| Workpiece | Visibility | 1 to 1 | Visible on 1 |

**Connect data column** replaces the fixed input with the latest reading.
Continuous mappings clamp inputs to their endpoints. Switch ranges include
both endpoints. To change color at several values, add one rule per range.
With overlapping active color rules, the last active rule wins.
Preview values and temporary hiding are local to the editor. **Save layout**
stores the rules with each placement. Duplicates can use different data.

## Preparing a GLB

Keep moving parts as separate named nodes. A merged mesh is a single target.
Select a parent to drive its children together. The Inspector identifies nodes
by hierarchy position and name. Check targets after replacing a file or
reordering its nodes. Rotation uses local axes and pivot offsets in original
GLB units. Translation uses the parent's axes in metres. Texture scrolling
requires a base color texture and UV coordinates. Clip controls appear for
files containing standard glTF animation tracks.

## Cigarette line

The three machines under **Cigarette line** are generated. Edit the sources in
`scada-frontend/model-src/cigarette/`, then run `node model-src/cigarette/build.mjs`
from `scada-frontend`. It rewrites the GLBs and reports any size that no longer
matches models.json. Each holds one clip that makes one product. Set its
**Playback trigger** to **Workflow · once per product**: the finished product at
the exit then becomes the one on the belt. Start the conveyor at the machine's
right-hand end. **Cigarette products** holds the stamped pack and wrapped carton
these machines make. They keep their own colours, so use the built-in Cigarette
pack and carton where each SKU needs its own colour.

## Maintain the library

- Use unique, permanent IDs containing letters A-Z, digits, underscores or
  hyphens. Keep the ID and type when renaming a model or changing its file.
  Saved scenes use the ID. Reusing it changes all existing placements.
- File paths are relative to this folder. Use forward slashes and simple
  names such as `warehouse/wood-pallet.glb`. No external URLs or parent paths.
- Only listed files appear in the palette. Remove the Warehouse example if
  unwanted. Keep an empty library as `{"categories":[]}`.
- For a missing design check the Symbols panel for catalog errors. Check that
  `/digital-twin/models.json` returns JSON and that the exact GLB URL serves
  a binary file. A missing or invalid asset shows a selectable placeholder.
  Fix the file or catalog and reload the page.
- Back up the deployed directory before manually replacing the site or
  synchronizing a build. The installer leaves existing library files in place.
