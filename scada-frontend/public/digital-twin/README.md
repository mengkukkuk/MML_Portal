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
