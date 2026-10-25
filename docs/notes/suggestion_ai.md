# Suggestions from the AI assistant

Notes from implementing pick navigation (`view picking`) and the `advanced`
block (lights, materials, shadow). Each item is either a design choice made
along the way that you may want to revisit, or an improvement noticed in the
code that is outside the scope of these changes. Nothing here is required for
the current branch to work.

## Design choices to review

### `advanced` block

- **Edges with a material are drawn as tubes.** Phong, Physical and Normal
  materials are lit mesh materials and cannot shade a line, so an edge with
  `material=<name>` becomes a `TubeGeometry` along its route, coloured with the
  edge colour. Tubes cannot be dashed, and orthogonal corners are slightly
  rounded by the tube sampling. Edges without a material stay lines, so the
  default (first) material only applies to nodes. Alternatives: let the
  default material also turn every edge into a tube, or give the tubes mitred
  corners by building one cylinder per segment.
- **Shadows on layer planes use catcher planes.** Layer planes are
  `MeshBasicMaterial` (unlit), so a transparent `ShadowMaterial` plane sits
  under each layer (`receivers=layers`). In the top view, nodes on higher
  layers cast long shadows across the gap onto the layers below. This is
  physically correct but can look busy; `receivers=ground` (one plane under
  the scene) or a steeper sun (`sun z=1500`) reads more cleanly. A
  `receivers=own-layer` mode, where each layer only receives shadows from its
  own nodes, would need a light or render layer per scene layer.
- **Shadow types are `basic`, `pcf` and `vsm`.** three.js r186 deprecated
  `PCFSoftShadowMap`, so softness comes from `radius`. The peer range
  (`>=0.170 <0.190`) still allows older three versions, where `pcf` is a
  little harder than it would be on r186.
- **Point and spot lights default to `decay=0`.** That keeps `intensity`
  meaning the same as for the sun. Users who want physical falloff set
  `decay=2` and much larger intensities. This is documented in USAGE 4.8.
- **Material colours multiply node colours.** The default material colour is
  white, so kind colours, heat colours and the selection highlight still show.
  `NormalMaterial` ignores colour entirely, so heat and selection are
  invisible on nodes that use it. Consider an outline or emissive highlight
  for selection that works with every material.
- **Queue slots, stack frames, group slabs and layer planes keep their
  built-in look.** Materials and shadows apply to nodes and tube edges only.
  Extending the default material to items would be easy (they are instanced
  boxes too).
- **Light positions are offsets from an anchor** (`at=<id>` or the scene
  centre), not absolute coordinates, because layouts move nodes. Lights do not
  follow the layout transition animation; they jump to the new anchor.
- **The SVG renderer ignores `advanced` and `material`.** A cheap 2D
  approximation would be possible (a drop shadow filter when shadows are on).

### Pick navigation

- **Only nodes are pickable by click.** Groups can be focused from code
  (`viz.focus('groupId')`) but the ray cast only tests node meshes.
- **Escape applies to the visualization picked last** when several share a
  page. A focused-element model (tabindex on the canvas) would be more
  conventional but needs keyboard focus handling.
- **The top view zooms to four times the node's size.** A `view focusZoom=`
  setting would make this adjustable.

## Improvements noticed outside this change

- **The build script only works from the package directory.**
  `node packages/systemviz/scripts/build.mjs` run from the repo root fails
  with a rolldown `INVALID_OPTION` error and leaves `dist/` empty. Resolving
  paths from `import.meta.url` in `scripts/build.mjs` would make it work from
  anywhere.
- **The build rewrites the package `LICENSE` files** (it strips a leading
  blank line), so every build leaves the working tree dirty. Either fix the
  source files or make the copy byte-for-byte.
- **A failed build leaves a partial `dist/`**, which then fails the
  `public-api` dist test with a confusing ENOENT. Building into a temporary
  directory and renaming it at the end would avoid that.
- **DSL error for attributes before the edge kind.** `a -> b material=x : publish`
  reports `Unexpected ":"`; a hint such as "attributes go after `: kind`"
  would help.
- **`_applyLayerVisibility` overwrites material opacity** of everything in a
  layer group (`opacity = fade * baseOpacity`), but `baseOpacity` is never
  stored, so fading a layer and then resetting it loses the original opacity
  of layer planes and shadow catchers. Storing the base opacity when the
  objects are built would fix it.
- **`ThreeOptions.shadows` was declared but unused before this change**; it
  now overrides `advanced.shadow.enabled`. Other unused options are worth a
  quick audit.
- **Playground**: a small "advanced" panel (sun direction, shadow on/off,
  material picker) would make the new settings easier to explore than editing
  the DSL text.
