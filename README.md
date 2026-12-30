# Angular-3dviewer

An angular 3D viewer tool. Features include model previewing, color swapping, and material changes. I developed and optimized this viewer in collaboration with IMTDGo. Throughout our previous platform projects, we focused on maximizing visual fidelity while simultaneously minimizing performance demands. Feel free to try it out on GitHub Pages or share your feedback!

> **Status:** early development. Everything below describes what is in this repository today.

## What is here today

### Model viewing

The `m3d-viewer` component shows one 3D model in a canvas that fills its container.

- **Formats:** GLB, glTF, FBX and OBJ. Each loader is downloaded the first time its format is used.
- **Sources:** a URL, a `File` or `Blob`, an `ArrayBuffer`, or a three.js object you built yourself. The format comes from the file name, or from the first bytes when there is no name.
- **Camera:** orbit, pan and zoom with damping, six view presets, and a reset to the pose of the last load.
- **Fit to view:** every model is scaled and centered so that it fits, whatever its size. This can be turned off.
- **Real-world size:** the viewer tracks how many centimeters one model unit is. glTF counts as meters, FBX and OBJ as centimeters, and a load can state its own unit.
- **Parts:** every mesh gets a unique part key, also when names repeat or are missing.
- **Picking:** hover and click parts. A plain click makes a part the active one, Shift-click adds a part to the selection, Ctrl-click or Cmd-click removes one. A drag that orbits the camera never selects.
- **Outline:** the active part, the other selected parts and the hovered part each get an outline in their own color, also where other parts cover them.
- **Hide unselected:** one switch hides every part outside the selection.
- **Shared selection:** selection lives in a small store that your own panels can read and write; the view follows it.
- **Materials:** the materials that come with the model are kept. Non-standard ones are converted to a standard PBR material.
- **Loading:** download progress, typed errors, and safe replacement. A new source aborts the load in progress, and the model on screen stays until the new one is ready.
- **Rendering on demand:** a still scene draws nothing, and a hidden tab stops the loop.
- **Layout:** the canvas follows the size of its container.
- **No backend:** the host page supplies the model. The viewer opens no dialog and calls no server on its own.

### Material data utilities

`@mki-ng/m3d/data` is plain TypeScript with no DOM, three.js or Angular dependency. It holds a serializable material record (layers, channels, UV settings) and the functions around it: `normalizeRecord` repairs a record and reports every fix, and there are helpers for colors, UV transforms, repeat counts from physical sizes, and reading the DPI of PNG and JPEG files.

## Requirements

- Angular 19.2
- three.js 0.174.0, pinned to that exact version
- three-mesh-bvh 0.9.9
- Node.js 20.11 or later, or 22, for development

## Run the demo

```bash
git clone https://github.com/doristien1208/Angular-3dviewer.git
cd Angular-3dviewer
npm install
npm start
```

Open `http://localhost:4200`, then open a model file from your computer or load the built-in sample model.

## Use the component

The package is not on npm yet. Build it with `npm run build:lib`; the result is in `dist/mki-ng/m3d`.

```ts
import { Component, signal } from '@angular/core';
import type { ModelLoadedInfo, ModelLoadError, ModelSource } from '@mki-ng/m3d/engine';
import { M3dViewerComponent } from '@mki-ng/m3d/viewer';

@Component({
  selector: 'app-root',
  imports: [M3dViewerComponent],
  template: `
    <div style="height: 480px">
      <m3d-viewer
        [model]="model()"
        (modelRequest)="askForFile()"
        (modelLoad)="onLoad($event)"
        (modelError)="onError($event)"
      />
    </div>
  `,
})
export class AppComponent {
  readonly model = signal<ModelSource | null>('models/chair.glb');

  askForFile(): void {
    // Open your own file picker, then call this.model.set(file).
  }

  onLoad(info: ModelLoadedInfo): void {
    console.log(info.partKeys, info.unitCm);
  }

  onError(error: ModelLoadError): void {
    console.warn(error.kind, error.message);
  }
}
```

The viewer takes the size of its container, so give the container a height.

### Model sources

| Value | Notes |
| --- | --- |
| `string` | A URL. Files the model refers to are fetched relative to it. |
| `File`, `Blob`, `ArrayBuffer`, `Uint8Array` | The model must be self-contained. |
| three.js `Object3D` | Used as it is. The viewer takes ownership and disposes it. |
| `{ src, format?, fileName?, unitCm? }` | Any of the above plus an explicit format or length unit. |
| `null` | Clears the model. |

### Inputs

| Input | Purpose |
| --- | --- |
| `model` | The model to show. |
| `unitCm` | Centimeters per model unit for the next load. |
| `config` | Settings, read once when the view is created. See below. |
| `loaders` | A loader registry, to add or replace formats. |
| `selection` | A `SelectionStore` to share with your panels. The viewer creates its own when absent. |
| `panels` | A `PanelStateStore` to share with your page. The viewer creates its own when absent. |
| `hooks` | Callbacks: `confirmLeaveEdit` is asked before the active part changes, `notify` receives messages for the user. |
| `emptyTitle`, `emptyDescription`, `emptyActionLabel` | Texts shown while there is no model. |

### Outputs

| Output | Payload |
| --- | --- |
| `modelRequest` | None. The user pressed the button of the empty state. |
| `modelLoad` | `{ partKeys, unitCm, scaleFactor, millimetersPerUnit }` |
| `modelProgress` | `{ loaded, total }` in bytes; `total` is `null` when unknown. |
| `modelError` | A `ModelLoadError` whose `kind` is `'unsupported-format'`, `'download'` or `'parse'`. |
| `selectionChange` | `{ activeKey, selectedKeys }`: what the view shows as selected. |
| `hiddenPartsChange` | Keys of the parts that are not shown. |
| `notice` | A message for the user, for example that a part switch has to wait. |

### Methods and state

Get the component with a template reference or `viewChild`.

| Member | Purpose |
| --- | --- |
| `state()` | A signal with `hasModel`, `loading`, `progress`, `gridVisible`, `hideUnselected`, `cameraSettings`, `worldCenterDepth`, `unitCm`, `scaleFactor` and `millimetersPerUnit`. |
| `resetView()` | Returns to the pose of the last load. |
| `setViewPreset(name)` | `'top'`, `'bottom'`, `'left'`, `'right'`, `'forward'` or `'back'`. |
| `toggleGrid()` | Shows or hides the grid. |
| `toggleHideUnselected()`, `setHideUnselected(on)` | Hides or shows the parts outside the selection. |
| `refreshPartFlags()` | Asks `partInteractiveCheck` again, after the data behind it changed. |
| `updateCameraSettings(patch)` | Changes focal length, sensor size or sensor fit. |
| `setLoading(loading, progress?)` | Shows progress before you have a model to hand over. |
| `requestRender()` | Asks for a redraw after you changed the scene yourself. |
| `core` | The framework-free viewer behind the component, with `scene`, `camera`, `partKeys`, `getPart(key)`, `selection`, `panels`, `hoverPartKey` and `hiddenPartKeys`. |

### Settings

Pass any subset as `[config]`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `normalizeModel` | `true` | Scale and center every model to fit the view. |
| `normalizedRadius` | `6` | Bounding-sphere radius of a fitted model, in world units. |
| `keepModelMaterials` | `true` | Keep the materials that come with the model. |
| `formatUnitCm` | `{}` | Centimeters per model unit by format, for example `{ obj: 100 }`. |
| `gridShownInitially` | `true` | Whether the grid starts visible. |
| `canvasBackground` | `0x1e1e1e` | Background color of the scene. |
| `orbitDampingFactor` | `0.25` | Damping of the orbit controls. |
| `partKeyResolver` | none | A function that derives a part key from a part name. |
| `partInteractiveCheck` | none | A function that says, by part key, whether a part can be clicked. Every part can when absent. |
| `hideUnselectedInitially` | `false` | Whether hiding unselected parts starts switched on. |
| `outlineColors` | white, dark orange, bright orange | Color and opacity of the hover, selected and active outlines. |
| `outlineWidthPx` | `2` | Outline width in CSS pixels. |
| `hoverThrottleMs` | `80` | Least time between two hover tests. |
| `clickMoveThresholdPx` | `10` | A press that moves less than this before release is a click. |

### Select parts

Picking follows the feature that is running. Nothing is selectable until a feature is switched on, so a page that only shows a model stays click-free.

```ts
import { FEATURE_MATERIAL, PanelStateStore, SelectionStore } from '@mki-ng/m3d/engine';

readonly selection = new SelectionStore();
readonly panels = new PanelStateStore();

constructor() {
  // Multi-selection with one active part.
  this.panels.expand(FEATURE_MATERIAL);
  this.selection.subscribe((state) => console.log(state.activeKey, [...state.selectedKeys]));
}
```

```html
<m3d-viewer [model]="model()" [selection]="selection" [panels]="panels" (selectionChange)="onSelection($event)" />
```

| Feature | Click on a part | Click on nothing |
| --- | --- | --- |
| `FEATURE_MATERIAL` | Makes it the active part. Shift adds, Ctrl or Cmd removes. | Clears the selection. |
| `FEATURE_PART_INFO` | Selects that one part. | Keeps the selection. |

Your own part list can drive the same store: `selection.select(key)`, `selection.add(key)`, `selection.remove(key)` and `selection.clearMaterial()`. The outline in the view follows.

### Styling

The empty state reads these CSS variables: `--m3d-viewer-bg`, `--m3d-viewer-fg`, `--m3d-viewer-fg-muted`, `--m3d-viewer-accent`, `--m3d-viewer-accent-fg` and `--m3d-font-family`.

### More formats

```ts
import { createDefaultModelLoaders } from '@mki-ng/m3d/engine';
import { Mesh, MeshStandardMaterial } from 'three';

const loaders = createDefaultModelLoaders();
loaders.register(
  'stl',
  async (data) => {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    return new Mesh(new STLLoader().parse(data), new MeshStandardMaterial());
  },
  { unitCm: 0.1 },
);
```

Pass the registry as `[loaders]="loaders"`.

## Use the viewer without Angular

```ts
import { ViewerCore } from '@mki-ng/m3d/engine';

const viewer = new ViewerCore(document.querySelector<HTMLElement>('#stage')!);
viewer.on('loadComplete', (info) => console.log(info.partKeys));
viewer.init();
viewer.setModel('models/chair.glb');

// When the view goes away:
viewer.dispose();
```

## Known limits

- Compressed glTF (Draco, KTX2, Meshopt) is not supported.
- Lighting is a plain ambient light plus one directional light. There are no shadows and no post-processing.
- Animations, skeletons, and the cameras inside a model file are ignored. The outline follows a part's position, not skinning or morph targets.
- There is no part list, toolbar or material panel yet; selection is driven by clicks in the view or by your own code.

## Project layout

| Path | Contents |
| --- | --- |
| `projects/mki-ng/m3d/data` | `@mki-ng/m3d/data`: material data utilities, plain TypeScript. |
| `projects/mki-ng/m3d/engine` | `@mki-ng/m3d/engine`: the viewer core, three.js only. |
| `projects/mki-ng/m3d/viewer` | `@mki-ng/m3d/viewer`: the Angular component. |
| `projects/demo` | The demo application. |
| `scripts` | Checks run by the npm scripts below. |

## Development

| Command | What it does |
| --- | --- |
| `npm start` | Serves the demo at `http://localhost:4200`. |
| `npm test` | Runs the unit tests in headless Chrome with software WebGL. |
| `npm run check:pure` | Checks that each layer imports only what it may. |
| `npm run check:requirements` | Checks that every requirement id in `requirements.json` is named in a test title. |
| `npm run build` | Builds the library and the demo. |

Ids such as `VW-40` in test titles refer to the project's internal requirement list.

## Feedback

Questions, bug reports and ideas are welcome in the [issues](https://github.com/doristien1208/Angular-3dviewer/issues).

## License

[MIT](LICENSE)
