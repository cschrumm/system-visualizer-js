# The systemviz DSL in detail

This is the full reference for the systemviz DSL, with the advanced features
covered in depth: lights, materials, shadows, orthogonal queues,
stacks and trees, pick navigation and validation. It also covers the JSON Schema that is
published for the model. [USAGE.md](USAGE.md) is the general guide to the
library; this document goes deeper on the language.

Contents

1. [How the DSL relates to the JSON model](#1-how-the-dsl-relates-to-the-json-model)
2. [Lexical rules](#2-lexical-rules)
3. [Statements](#3-statements)
4. [The `advanced` block](#4-the-advanced-block)
   1. [Grammar](#41-grammar)
   2. [Lights](#42-lights)
   3. [Materials](#43-materials)
   4. [Settings, values and enums](#44-settings-values-and-enums)
   5. [Shadows](#45-shadows)
   6. [What is not supported](#46-what-is-not-supported)
   7. [Flags](#47-flags)
   8. [Tone mapping](#48-tone-mapping)
   9. [Environment](#49-environment)
   10. [Fog](#410-fog)
   11. [Ground](#411-ground)
   12. [Bloom](#412-bloom)
5. [Orthogonal queues, stacks and trees](#5-orthogonal-queues-stacks-and-trees)
6. [Pick navigation](#6-pick-navigation)
7. [Validation](#7-validation)
8. [The JSON Schema](#8-the-json-schema)
9. [Examples](#9-examples)
10. [Grammar summary](#10-grammar-summary)

---

## 1. How the DSL relates to the JSON model

The DSL is a line-oriented text form of the systemviz **model**. JSON is the
canonical format. `parse()` compiles DSL text to a JSON model, `stringify()`
writes a model back as DSL, and `viz.load()` takes the model:

```js
import { parse, stringify, validate } from 'systemviz/dsl';

const model = parse(text);          // DSL -> JSON model (throws DslError on syntax errors)
const back = stringify(model);      // JSON model -> DSL (comments are not kept)
const report = validate(text);      // DSL or JSON -> { valid, errors, model, format }
await viz.load(model);
```

Every DSL feature has a JSON equivalent, and the
[JSON Schema](#8-the-json-schema) describes the JSON side. In this document
each advanced feature is shown in both forms. The usual file extension for DSL
text is `.sv`.

## 2. Lexical rules

| Element | Form | Notes |
|---|---|---|
| Statement end | newline or `;` | `a -> b; b -> c` is two statements |
| Comment | `# text`, `## text`, `#! text`, `// text`, `/* ... */` | `#` starts a comment only when followed by a space, `#` or `!`, so `#api` (a selector) and `#f59e0b` (a color) are not comments |
| Identifier | letter, `_` or `$`, then letters, digits, `_ $ . - /` | `orders-dlq`, `app/db`, `gw.public` |
| String | `"text"` with `\"` and `\\` escapes | labels, and values with spaces or parentheses (`"rgb(1, 2, 3)"`) |
| Number | `8`, `-300`, `0.25` | |
| Boolean | `true`, `false` | `enabled=false` |
| Color | `#rgb`, `#rrggbb`, a CSS name, or a quoted `"rgb(...)"` / `"hsl(...)"` | `color=#ffd27f`, `color=lightskyblue` |
| List | `[a, b, "c d", 1]` | `items=[o1, o2]`, `normal-scale=[1, 2]` |
| Attribute | `key=value` | kebab-case keys become camelCase: `map-size` sets `mapSize`, `cast-shadow` sets `castShadow` |
| Flag | a bare word | becomes `true`: `long-running`, `orthogonal`, `cast-shadow` |
| Layer | `@layer` at the end of a node or group | sets `layer` |
| Block | `{ ... }` | groups, boxes and `advanced` |

## 3. Statements

| Statement | Form | JSON |
|---|---|---|
| layer | `layer <id> [z=<n>] ["label"] [attrs]` | `layers[]` |
| node | `<kind> <id> ["label"] [attrs] [flags] [@layer]`; `node <id>` uses the default kind | `nodes[]` |
| edge | `<a> -> <b> [-> <c> ...] [: <kind>] ["label"] [attrs]`, also `<-` and `<->` | `edges[]` |
| group / box | `group\|box <id> ["label"] [layout attrs] [x=.. y=..] [collapsed] [@layer] { ... }`; `x`/`y` pin the group's center for the `manual` engine | `groups[]` |
| style | `style <selector> key=value ...` | `styles{}` |
| layout | `layout engine=.. dir=.. routing=.. strategy=.. nodeGap=.. rankGap=.. edgeGap=.. padding=.. layerGap=.. scale=..` | `layout{}` |
| view | `view [picking]` (older spelling of `flags picking`) | `view{}` |
| advanced | `advanced { lights { ... } materials { ... } shadow [attrs] tone-mapping [attrs] environment [attrs] fog [attrs] ground [attrs] bloom [attrs] flags [attrs] }` | `advanced{}` |

Built-in node kinds are `service`, `database`, `cache`, `client`, `external`,
`gateway`, `function`, `storage`, `queue`, `topic` (`bus`), `stack`, `tree` and
`box`. Edge kinds are `call`, `reply`, `publish`, `consume`, `enqueue`,
`dequeue`, `push`, `pop`, `move`, `error`, `retry`, `read`, `write` and `stream`.
Kinds and DSL keywords can be extended through the registry (see
[USAGE.md section 15](USAGE.md#15-extending-systemviz)).

Style selectors, from least to most specific: `<kind>` / `node.<kind>`,
`<edge kind>` / `edge.<kind>`, `group` / `group.box`, and `#<id>`. The style
property `latency` (edges) says how long an operation takes, in ms or as a
`[min, max]` range, and sets how fast particles cross: `api -> db : read
latency=12`, `api -> s3 : write latency=[80, 400]` or `style edge.read
latency=5` (see [USAGE.md section 8.7](USAGE.md#87-time-and-latency)). The style
properties that the advanced features use are `material` (nodes and edges),
`width` (edges, which is also the tube radius of an edge with a material) and
`orthogonal` (queues, stacks and trees). `item-color` (`itemColor`) colors the
items of queues, stacks and trees, for example the dead letters of one queue:
`style #orders.dlq item-color=#e5484d`. A `move` edge
(`orders.dlq -> orders : move`) carries an item from one queue to the other;
see [USAGE.md section 10.2](USAGE.md#102-dead-letter-queues).

---

## 4. The `advanced` block

`advanced` controls how the **three.js renderer** lights and shades the scene,
and holds its viewer switches (`flags`). The SVG renderer ignores it. There is
one block per model; if a model has several, their entries merge. Without the
block a scene gets the defaults: two preconfigured lights (`ambient` and the
directional `sun`), Lambert-shaded nodes, no shadows, and picking on.

The model stores only what you wrote. `resolveAdvanced(model.advanced)`
(exported from `systemviz`) returns the block with every default filled in,
which is what the renderer uses.

### 4.1 Grammar

```
advanced {
  lights {
    <LightType> <name> [key=value | flag ...]    # add a light
    <name> [key=value | flag ...]                # change a light declared earlier, or sun / ambient
  }
  materials {
    <MaterialType> <name> [key=value | flag ...] # add a material; the first one is the default
    <name> [key=value | flag ...]                # change a material declared earlier
  }
  shadow [key=value | flag ...]                  # turn shadows on and set the shadow settings
  tone-mapping [operator] [key=value ...]        # effects (sections 4.8 to 4.12): writing one turns it on
  environment [preset] [key=value ...]
  fog [key=value ...]
  ground [key=value | flag ...]
  bloom [key=value ...]
  flags [name | name=true | name=false ...]      # viewer switches (section 4.7)
}
```

Entries inside `lights { }` and `materials { }` are separated by newlines or
`;`. A type can be written in three ways, and all of them compile to the short
name:

| Written as | Example | Compiles to |
|---|---|---|
| short name | `StandardMaterial`, `PointLight` | `StandardMaterial`, `PointLight` |
| three.js class name | `MeshStandardMaterial` | `StandardMaterial` |
| lower-case short form | `standard`, `point`, `rectarea`, `toon` | `StandardMaterial`, `PointLight`, `RectAreaLight`, `ToonMaterial` |

Redeclaring a name with a **different** type replaces the entry, and
redeclaring it with the same type merges the settings. `enabled=false`
removes a light or material, including the preconfigured `sun` and `ambient`.

### 4.2 Lights

Every scene starts with two lights: `ambient` (an `AmbientLight` with
`intensity=1.6`) and `sun` (a `DirectionalLight` with `intensity=1.4
castShadow=true`). Change them by name without a type (`sun intensity=2`),
remove them with `enabled=false`, and add any number of others.

**Placement.** `x`, `y` and `z` are offsets in scene units from an anchor:
`x` and `y` lie in the layout plane, and `z` is the height above it. The
anchor is the node or group named by `at`, or the center of the scene. So the
sun keeps its angle wherever the layout puts the nodes, and a lamp with
`at=db` follows the database. Directional and spot lights point at their
anchor, and rect-area lights face it. Ambient, hemisphere and probe lights
have no position.

| Type | three.js class | Defaults | Type-specific settings |
|---|---|---|---|
| `AmbientLight` | `AmbientLight` | `color=#ffffff intensity=1` | |
| `DirectionalLight` | `DirectionalLight` | `color=#ffffff intensity=1 x=300 y=400 z=800 castShadow=false` | |
| `PointLight` | `PointLight` | `color=#ffffff intensity=1 x=0 y=0 z=300 distance=0 decay=0 castShadow=false` | `distance`, `decay`, `power` |
| `SpotLight` | `SpotLight` | as `PointLight`, plus `angle=30 penumbra=0.2` | `distance`, `decay`, `power`, `angle` (degrees, half angle of the cone), `penumbra` (0 to 1) |
| `HemisphereLight` | `HemisphereLight` | `color=#ffffff groundColor=#444444 intensity=1` | `groundColor`; `color` comes from above and `groundColor` from below |
| `RectAreaLight` | `RectAreaLight` | `color=#ffffff intensity=1 x=0 y=0 z=300 width=200 height=200` | `width`, `height`, `power`. It lights only `StandardMaterial` and `PhysicalMaterial` and casts no shadows |
| `LightProbe` | `LightProbe` | `intensity=1` | `sh`: 9 spherical-harmonic coefficients `[[r, g, b], ...]`. Nested lists cannot be written in the DSL, so `sh` is set in JSON |

Every light also takes `name`, `type`, `enabled`, `at`, `x`, `y`, `z`,
`color`, `intensity`, `visible` and `castShadow`.

`distance=0` means the light reaches everything, and `decay=0` keeps the
intensity constant with distance. That way `intensity` means the same thing
for point and spot lights as for the sun. Set `decay=2` for physically based
falloff, and then use much larger intensities. `power` is the three.js
alternative to `intensity`, in lumens.

A `RectAreaLight` needs lookup tables from three.js's add-ons
(`three/addons/lights/RectAreaLightUniformsLib.js`). The renderer loads them
once, the first time such a light appears, and only with a WebGL renderer.

### 4.3 Materials

Materials are named. The **first** material is the default for every node;
any other is applied by name:

| Where | DSL | JSON |
|---|---|---|
| one node | `database db material=glass` | `{ "id": "db", "material": "glass" }` |
| one edge (drawn as a tube) | `api -> db : write material=steel` | `{ "from": "api", "to": "db", "material": "steel" }` |
| every node or edge of a kind, or one id | `style database material=glass`, `style #db material=glass` | `"styles": { "database": { "material": "glass" } }` |

Nodes keep their kind colors and their heat colors (from traffic), because a
material's `color` **multiplies** the node color. Leave `color` white unless
you want a tint. Edges with a material are drawn as tubes in a copy of the
material, tinted with the edge color. The tube radius is the edge style
`width` (at least 1), and tubes are never dashed. Edges without a material
stay lines, so the default material only affects nodes. Queue slots, stack
frames, group slabs and layer planes keep their built-in look.

| Type | three.js class | Defaults | Use it for |
|---|---|---|---|
| `BasicMaterial` | `MeshBasicMaterial` | `color=#ffffff opacity=1 wireframe=false` | flat, unlit color; wireframes |
| `LambertMaterial` | `MeshLambertMaterial` | `color=#ffffff emissive=#000000 opacity=1 flatShading=false wireframe=false` | the default look of nodes |
| `PhongMaterial` | `MeshPhongMaterial` | `color=#ffffff specular=#111111 shininess=30 emissive=#000000 opacity=1 flatShading=false wireframe=false` | plastic with highlights |
| `StandardMaterial` | `MeshStandardMaterial` | `color=#ffffff roughness=0.5 metalness=0 emissive=#000000 opacity=1 flatShading=false wireframe=false` | physically based metal and plastic |
| `PhysicalMaterial` | `MeshPhysicalMaterial` | `color=#ffffff roughness=0.5 metalness=0 clearcoat=0 clearcoatRoughness=0 transmission=0 ior=1.5 thickness=0 sheen=0 emissive=#000000 opacity=1 flatShading=false wireframe=false` | glass, clear coat, sheen, iridescence |
| `ToonMaterial` | `MeshToonMaterial` | `color=#ffffff emissive=#000000 opacity=1 wireframe=false` | cel shading |
| `NormalMaterial` | `MeshNormalMaterial` | `opacity=1 flatShading=false wireframe=false` | debugging geometry; colors by surface direction, so kind colors, heat and selection do not show |
| `MatcapMaterial` | `MeshMatcapMaterial` | `color=#ffffff opacity=1 flatShading=false wireframe=false` | without a matcap texture it shades flat |
| `DepthMaterial` | `MeshDepthMaterial` | `opacity=1 wireframe=false` | gray by distance to the camera |
| `DistanceMaterial` | `MeshDistanceMaterial` | `opacity=1` | point-light shadow maps; rarely useful on nodes |
| `ShadowMaterial` | `ShadowMaterial` | `color=#000000 opacity=1` | invisible surfaces that only show the shadows they receive |

### 4.4 Settings, values and enums

A light or material accepts exactly the **scalar** properties of its three.js
class (colors, numbers, booleans, enums and 2D vectors), plus the systemviz
settings `name`, `type`, `enabled` and, for lights, `at`, `x`, `y` and `z`.
Anything else is a validation error ([section 7](#7-validation)). The tables
are exported from `systemviz` as `LIGHT_PROPERTIES`, `MATERIAL_PROPERTIES` and
`ENUM_VALUES`, and the tests check that every listed property exists on the
real three.js class.

**Settings every material has** (from three.js `Material`):

- numbers: `opacity`, `alphaTest`, `blendSrc`, `blendDst`, `blendEquation`,
  `blendSrcAlpha`, `blendDstAlpha`, `blendEquationAlpha`, `blendAlpha`,
  `stencilWriteMask`, `stencilFunc`, `stencilRef`, `stencilFuncMask`,
  `stencilFail`, `stencilZFail`, `stencilZPass`, `polygonOffsetFactor`,
  `polygonOffsetUnits`;
- booleans: `transparent`, `alphaHash`, `alphaToCoverage`, `depthTest`,
  `depthWrite`, `stencilWrite`, `clipIntersection`, `clipShadows`,
  `colorWrite`, `polygonOffset`, `dithering`, `premultipliedAlpha`,
  `forceSinglePass`, `visible`, `toneMapped`, `vertexColors`;
- enums: `side`, `shadowSide`, `blending`, `depthFunc`;
- color: `blendColor`.

`opacity` below 1 makes a material transparent unless `transparent` is set
explicitly.

**Settings per material type** (in addition to the common ones):

| Type | Settings |
|---|---|
| `BasicMaterial` | `color`, `lightMapIntensity`, `aoMapIntensity`, `combine`, `reflectivity`, `refractionRatio`, `wireframe`, `wireframeLinewidth`, `fog` |
| `LambertMaterial` | `color`, `emissive`, `emissiveIntensity`, `lightMapIntensity`, `aoMapIntensity`, `bumpScale`, `normalMapType`, `normalScale`, `displacementScale`, `displacementBias`, `combine`, `reflectivity`, `refractionRatio`, `envMapIntensity`, `wireframe`, `wireframeLinewidth`, `flatShading`, `fog` |
| `PhongMaterial` | the `LambertMaterial` settings plus `specular`, `shininess` |
| `StandardMaterial` | `color`, `roughness`, `metalness`, `emissive`, `emissiveIntensity`, `lightMapIntensity`, `aoMapIntensity`, `bumpScale`, `normalMapType`, `normalScale`, `displacementScale`, `displacementBias`, `envMapIntensity`, `wireframe`, `wireframeLinewidth`, `flatShading`, `fog` |
| `PhysicalMaterial` | the `StandardMaterial` settings plus `anisotropy`, `anisotropyRotation`, `clearcoat`, `clearcoatRoughness`, `clearcoatNormalScale`, `dispersion`, `ior`, `iridescence`, `iridescenceIOR`, `reflectivity`, `retroreflectivity`, `sheen`, `sheenColor`, `sheenRoughness`, `specularIntensity`, `specularColor`, `thickness`, `transmission`, `attenuationDistance`, `attenuationColor` |
| `ToonMaterial` | `color`, `emissive`, `emissiveIntensity`, `lightMapIntensity`, `aoMapIntensity`, `bumpScale`, `normalMapType`, `normalScale`, `displacementScale`, `displacementBias`, `wireframe`, `wireframeLinewidth`, `fog` |
| `NormalMaterial` | `bumpScale`, `normalMapType`, `normalScale`, `displacementScale`, `displacementBias`, `wireframe`, `wireframeLinewidth`, `flatShading` |
| `MatcapMaterial` | `color`, `bumpScale`, `normalMapType`, `normalScale`, `displacementScale`, `displacementBias`, `wireframe`, `wireframeLinewidth`, `flatShading`, `fog` |
| `DepthMaterial` | `depthPacking`, `displacementScale`, `displacementBias`, `wireframe`, `wireframeLinewidth` |
| `DistanceMaterial` | `displacementScale`, `displacementBias` |
| `ShadowMaterial` | `color`, `fog` |

**Value kinds**

| Kind | Accepted values | DSL example |
|---|---|---|
| color | `#rgb`, `#rrggbb`, `rgb()` / `rgba()`, `hsl()` / `hsla()`, a CSS color name (`tomato`, `lightskyblue`, ...) or a `0xRRGGBB` number | `color=#ffd27f`, `color=tomato`, `color="hsl(200, 60%, 50%)"` |
| number | any finite number | `roughness=0.2` |
| boolean | `true`, `false`, or a bare flag for `true` | `wireframe`, `flat-shading=true` |
| vec2 | a number (both axes) or `[x, y]` | `normal-scale=[1, 0.5]` |
| enum | a name from the table below, or the three.js constant | `side=double` or `side=2` |

| Enum setting | Names (three.js constant) |
|---|---|
| `side`, `shadowSide` | `front` (0), `back` (1), `double` (2) |
| `blending` | `none` (0), `normal` (1), `additive` (2), `subtractive` (3), `multiply` (4), `custom` (5) |
| `combine` | `multiply` (0), `mix` (1), `add` (2) |
| `normalMapType` | `tangent` (0), `object` (1) |
| `depthPacking` | `basic` (3200), `rgba` (3201), `rgb` (3202), `rg` (3203) |
| `depthFunc` | `never` (0), `always` (1), `less` (2), `lessEqual` (3), `equal` (4), `greaterEqual` (5), `greater` (6), `notEqual` (7) |

The named colors of the systemviz theme helpers that are not CSS colors
(`amber`, `slate`) are rejected inside `advanced`, because three.js does not
know them.

### 4.5 Shadows

`shadow` turns shadows on (in the DSL, writing the statement sets
`enabled=true`). Its settings are:

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | false | shadows on or off (`threeRenderer({ shadows })` overrides it) |
| `type` | `pcf` | `basic` (hard edges), `pcf` (filtered, softened by `radius`) or `vsm` |
| `mapSize` | 2048 | shadow map resolution per light, in pixels per side |
| `bias` | -0.0005 | depth bias against shadow acne |
| `normalBias` | 0.02 | offset along the surface normal, also against acne |
| `radius` | 4 | blur radius for `pcf` and `vsm` |
| `opacity` | 0.25 | darkness of the shadows on the receiving planes |
| `receivers` | `layers` | where shadows land besides nodes: `layers` (each layer plane), `ground` (one plane under the whole scene) or `none` |

Only lights with `castShadow` cast shadows. By default that is just the `sun`.
Nodes and tubes cast and receive shadows. The sun's shadow camera is refitted
to the scene after every layout.

### 4.6 What is not supported

- **Textures.** `map`, `normalMap`, `envMap`, `roughnessMap`, `matcap`,
  `gradientMap` and the other texture properties are rejected with *texture
  property "…" is not supported*. Their scalar companions (`normalScale`,
  `envMapIntensity`, ...) are accepted, but they have no visible effect
  without the texture.
- **Non-mesh materials.** `LineBasicMaterial`, `LineDashedMaterial`,
  `PointsMaterial` and `SpriteMaterial` cannot shade a node or a tube.
  `ShaderMaterial` and `RawShaderMaterial` are rejected because systemviz uses
  no custom shaders (which keeps WebGPU renderers working).
- **Object properties.** `envMapRotation`, `clippingPlanes` and
  `iridescenceThicknessRange` are not scalars and are not accepted.

### 4.7 Flags

`flags` holds on/off switches for the viewer. A bare name turns a flag on, and
`name=false` turns it off. In JSON the flags form an object under
`advanced.flags`. There is one flag:

| Flag | Default | Meaning |
|---|---|---|
| `picking` | `true` | clicking a node flies the camera to it, and Escape goes back ([section 6](#6-pick-navigation)) |

```sv
advanced {
  flags picking=false   # clicks only select; the camera stays put
}
```

```json
{ "nodes": [{ "id": "api" }], "advanced": { "flags": { "picking": false } } }
```

An unknown flag name, or a value that is not a boolean, is a validation error.
`resolveAdvanced(model.advanced).flags` returns the flags with the defaults
filled in.

### 4.8 Tone mapping

`tone-mapping` (JSON `toneMapping`) sets how the renderer maps lit colors,
which can be brighter than white under strong lights, to the screen. A bare
operator name sets `type`: `tone-mapping agx exposure=1.1`.

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | false | on or off |
| `type` | `neutral` | `none`, `linear`, `reinhard`, `cineon`, `aces` (ACES filmic), `agx` or `neutral` |
| `exposure` | 1 | brightness before the mapping |

Label sprites and particles keep their exact colors (they are not tone
mapped), except under bloom, whose output pass maps the whole frame.

### 4.9 Environment

`environment` lights the scene from a prefiltered environment map, which gives
Standard and Physical materials their reflections (Lambert and Phong from
three.js r183). A bare preset name sets `preset`: `environment room
intensity=0.5`.

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | false | on or off |
| `preset` | `room` | `room`: three.js' RoomEnvironment, loaded from `three/addons` on first use |
| `intensity` | 1 | strength of the environment light (`scene.environmentIntensity`) |

WebGL only: with another renderer it is skipped with a warning.

### 4.10 Fog

`fog` fades the far side of the scene into the background, in the perspective
view only (the top view sees everything from the same distance).

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | false | on or off |
| `color` | theme background | fog color; match the background for a horizon fade |
| `near`, `far` | follow the camera | linear fog: clear up to `near`, full at `far`. By default both follow the camera: clear up to the point it looks at, full 1.25 scene radii behind it, so the far side fades the same at any zoom |
| `density` | | exponential fog instead of linear (`FogExp2`) |

### 4.11 Ground

`ground` lays a lit plane under the lowest layer, sized to the scene plus a
margin. It receives shadows itself, so with shadows on it replaces the
invisible catcher there (`receivers=ground`, or the lowest layer's catcher with
`receivers=layers`).

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | false | on or off |
| `color` | theme layer fill | ground color |
| `roughness`, `metalness` | 0.9, 0 | MeshStandardMaterial settings (0–1) |
| `opacity` | 1 | below 1 the ground turns transparent |
| `offset` | 2 | distance below the lowest layer |
| `margin` | 1.5 × the scene's extent, at least 400 | how far the ground reaches past the scene; far enough by default for fog to hide its edges |
| `grid` | true | draw grid lines on the ground |
| `gridColor` | theme layer stroke | grid line color |
| `gridOpacity` | 0.5 | grid line opacity (0–1) |
| `gridCell` | a round size near 1/24 of the scene's extent | grid cell size |

### 4.12 Bloom

`bloom` makes pixels brighter than `threshold` glow (UnrealBloomPass). The
renderer then draws through an EffectComposer: render pass, bloom pass, output
pass (which applies the tone mapping), on a multisampled half-float target.

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | false | on or off |
| `strength` | 0.8 | glow strength |
| `radius` | 0.4 | glow spread (0–1) |
| `threshold` | 1 | linear brightness above which pixels glow; at 1 only brighter-than-white pixels do, so lit surfaces stay crisp |
| `particleIntensity` | 5 | particles are drawn this many times brighter than their color, so they glow |

Emissive materials glow once `emissiveIntensity` lifts them over the threshold.
WebGL only: with another renderer it is skipped with a warning. The add-ons
load on first use.

```sv
# Night look: tone mapping, image-based light, fog, a lit ground and glowing traffic
service api "Payments API"
database db "Ledger" material=chrome
api -> db : write
advanced {
  materials { PhysicalMaterial chrome metalness=0.95 roughness=0.15 }
  shadow type=pcf receivers=ground
  tone-mapping agx exposure=1.05
  environment room intensity=0.5
  fog color=#070b14
  ground color=#0b0f17 grid-color=#1b2536
  bloom strength=0.8 radius=0.45
}
```

---

## 5. Orthogonal queues, stacks and trees

By default a queue's slots, a stack's frames and a tree's nodes lie on the
node's top face, flat on the layer plane. With **`orthogonal`**, those item
boxes stand **at a right angle to the base box, on top of it**. The base box
stays flush on its layer plane, and edges still end at it.

- **Stack:** the frames form a column. The bottom frame rests on the base and
  the top of the stack is highest, so `push` adds a frame on top and `pop`
  takes the top frame off.
- **Queue:** the slots form a column with the head of the queue at the bottom.
  `dequeue` takes the bottom item and the items above move down. `enqueue`
  adds on top, below the ghost slots that show the free `capacity`.
- **Tree:** the tree grows upward. The roots rest on the base, and each level
  of children branches out above its parent, joined by elbow links.
- **Base:** an upright node keeps a fixed base under its column instead of
  the flat footprint, so it grows upward only and pushes do not move other
  nodes. A tree's base still widens as the tree branches out.
- **Motion:** items glide to their new places when the scene changes. New
  items grow in, and popped or dequeued items shrink away.
- **Label:** the label sits on the front edge of the base.

### Height: shrinking items and raising layers

A column must not reach into the layer above it. Two settings control this:

- **`uprightHeight`** is the height the items may reach before they shrink.
  The default is the layout's `uprightHeight`, else 0.7 × `layerGap` (112 for
  the default gap of 160). A stack or queue with a `capacity` is sized for
  that capacity, so its items keep one size as it fills. Without a capacity
  the items shrink as more arrive.
- **`uprightMinScale`** (0 to 1, default 0.4) is the smallest scale the items
  shrink to. Past that floor the column grows taller. The layout then raises
  every layer above it, keeping a clearance of max(16, 0.1 × `layerGap`), and
  lowers them again as the column shrinks. Layers sharing an elevation stay on
  one plane.

Set both on a node, or as defaults in `layout`. Each layer reports how far it
was raised as `shift`, and each upright node reports its column height as
`rise` and the item scale as `meta.scale`.

```sv
layout layerGap=160 upright-height=120
stack frames orthogonal upright-min-scale=0.6 @services
tree config orthogonal items=[app/db, app/cache, features/beta] @services
```

### Cameras and renderers

Upright items only appear in the **3D perspective camera** of the three.js
renderer. The top (orthographic) view and the SVG renderer draw the items
flat, shrunk to fit the upright node's base. Switching the camera
(`viz.renderer.setCamera('perspective')`) redraws the items to match. The
layout is the same either way, so switching never moves other nodes.

`capacity` is optional on queues and stacks. With it, the stack has that many
frame slots, and the queue shows its free room as ghost slots (`enqueue` past
it overflows to the `deadLetter` node). Without it, the queue is unbounded and
both kinds simply draw their items, up to 12, growing as items arrive.

| Where | DSL | JSON |
|---|---|---|
| one node | `stack frames orthogonal` | `{ "id": "frames", "kind": "stack", "orthogonal": true }` |
| every queue | `style queue orthogonal` | `"styles": { "queue": { "orthogonal": true } }` |
| one node via style | `style #orders orthogonal` | `"styles": { "#orders": { "orthogonal": true } }` |
| switch one off | `queue q orthogonal=false` | `{ "id": "q", "orthogonal": false }` |
| item height limit | `stack s orthogonal upright-height=150` | `{ "id": "s", "uprightHeight": 150 }` |
| smallest item scale | `queue q orthogonal upright-min-scale=0.5` | `{ "id": "q", "uprightMinScale": 0.5 }` |

The node's own `orthogonal` wins over styles. The flag works on `queue`,
`stack`, `tree` and any custom kind registered with their micro layouts.
Other kinds ignore it. On a node, a value that is not a boolean is a
validation error, and so are an `uprightHeight` below 0 and an
`uprightMinScale` outside 0 to 1.

The playground's **Queues, stacks and trees** page (`pnpm dev`, then
`/primitives.html`) shows all three growing and shrinking, flat and upright
side by side.

## 6. Pick navigation

Picking is **on by default**: clicking a node flies the camera to it. The top
view centers and zooms on the node, and the perspective camera keeps its
direction and moves closer. Clicking an upright stack, queue or tree column
picks the node it stands on. Each pick is pushed onto a list. **Escape** goes
back to the previous pick, and from the first pick back to the overview. A
click that ends an orbit drag does not pick. From code, use `viz.focus(id)`
and `viz.unfocus()`, which work whether picking is on or off.

Turn it off with the `picking` flag ([section 4.7](#47-flags)):

| Where | DSL | JSON |
|---|---|---|
| the model | `advanced { flags picking=false }` | `"advanced": { "flags": { "picking": false } }` |
| older spelling | `view picking=false` | `"view": { "picking": false }` |
| one renderer | | `threeRenderer({ picking: false })` |

The renderer option wins over the model. In the model, `advanced.flags.picking`
wins over the older `view.picking`. With picking off, a click still selects
the node (the `select` event) but leaves the camera alone.

---

## 7. Validation

```js
import { validate } from 'systemviz/dsl';   // also SystemViz.validate in the IIFE bundle
import { validateModel } from 'systemviz';

const r = validate(input);   // DSL text, JSON text, or a model object
// r.valid   boolean
// r.format  'dsl' | 'json' | 'object'
// r.model   the parsed model (null on a syntax error)
// r.errors  [{ path, message, line?, column? }]
```

- Text that starts with `{` is read as **JSON**. Invalid JSON produces one
  error, with `line` and `column` when the JavaScript engine reports a
  position.
- Other text is parsed as **DSL**. A syntax error produces one error with
  `line` and `column`, and checking stops there.
- The model is then checked with **`validateModel()`**, which covers
  everything in the JSON Schema plus what a schema cannot express: references
  (edge endpoints, parents, children, layers, `deadLetter`, `material`
  names), duplicate ids, and the light and material rules of
  [section 4](#4-the-advanced-block).
- `normalizeModel(model)` and `viz.load(model)` run the same checks in strict
  mode (the default) and throw a `ModelError` with `issues`.

Typical messages:

| Input | `path` | Message |
|---|---|---|
| `a -> : call` | (line 3, column 6) | `Expected an element id` |
| `StandardMaterial m shininess=4` | `advanced.materials[0].shininess` | `StandardMaterial has no property "shininess"` |
| `{ "type": "PhongMaterial", "map": "a.png" }` | `advanced.materials[0].map` | `texture property "map" is not supported; ...` |
| `LineBasicMaterial wire` | `advanced.materials[0].type` | `"LineBasicMaterial" is not supported: line materials cannot shade nodes or tube edges` |
| `PointLight lamp color=amber` | `advanced.lights[0].color` | `color must be a color (#rrggbb, rgb(), hsl(), a CSS color name or a number)` |
| `phong m side=sideways` | `advanced.materials[0].side` | `side must be one of front, back, double (or the matching three.js constant)` |
| `queue q orthogonal=yes` | `nodes[0].orthogonal` | `orthogonal must be a boolean` |
| `api -> db material=steel` without a `steel` material | `edges[0].material` | `unknown material "steel"` |

In the FastAPI example, the DSL panel's **Upload model**, **Sample**,
**Apply** and **Validate** controls all run `validate()` and list these
messages.

## 8. The JSON Schema

The model has a published JSON Schema (draft 2020-12, `$id`
`https://systemviz.dev/schema/v1.json`). It is available in four places, and
they are all the same document:

| Where | How to get it |
|---|---|
| npm package | `systemviz/schema.json` (the `./schema.json` export, file `dist/schema.json`) |
| repository | [`docs/schema/systemviz.schema.json`](schema/systemviz.schema.json) |
| JavaScript | `import { schema } from 'systemviz'` |
| FastAPI example | `GET /vendor/systemviz/schema.json` |

The source of truth is `packages/systemviz/src/model/schema.ts`. The build
writes `dist/schema.json`, and `pnpm schema` rewrites the repository copy. A
test fails when the copy is out of date.

The schema's coverage of the advanced features:

- `advanced.lights[]` and `advanced.materials[]` list the allowed `type`
  names, both short and three.js class names (lower-case forms such as
  `phong` are a DSL convenience; the parser turns them into short names).
  For each type, an `if type is X then` rule lists exactly that type's
  settings with their value kinds, using `additionalProperties: false`, so
  unknown settings and textures fail schema validation too. A light without a
  `type` is checked as a directional light (the `sun`).
- `$defs/color` describes the accepted color forms.
- `advanced.shadow` lists the shadow settings.
- `advanced.flags` lists the viewer flags (`picking`, a boolean that defaults
  to `true`), with `additionalProperties: false`.
- `nodes[].orthogonal` is a boolean; `uprightHeight` is a non-negative
  number and `uprightMinScale` a number from 0 to 1.

What the schema cannot check (references between elements, duplicate ids, the
anchor named by `at`) is done by `validateModel()`, so use that, or
`validate()`, as the authority.

**Editors.** Point the JSON file at the schema to get completion and
inline errors in VS Code and other editors. The model allows extra top-level
keys, so `$schema` does no harm:

```json
{
  "$schema": "https://raw.githubusercontent.com/cschrumm/system-visualizer-js/main/docs/schema/systemviz.schema.json",
  "nodes": [{ "id": "api" }]
}
```

Or map file names in `.vscode/settings.json`:

```json
{
  "json.schemas": [
    { "fileMatch": ["*.systemviz.json"], "url": "./docs/schema/systemviz.schema.json" }
  ]
}
```

**Other languages.** For example, Python with `jsonschema` (this is how the
FastAPI example checks its scene and samples):

```python
import json, jsonschema
schema = json.load(open("docs/schema/systemviz.schema.json"))
jsonschema.Draft202012Validator(schema).validate(json.load(open("model.json")))
```

---

## 9. Examples

Every `sv` block below is parsed and validated by the test suite
(`test/model/schema-file.test.js`), and every complete JSON model is checked
against the published schema by the Python tests. Load any of them in the
FastAPI example: paste one into the DSL panel and press **Apply**, or save it
as a file and use **Upload model**. Then switch **Camera** to *perspective*.

### Example 1: glass, brushed metal and tube edges

A physically based look. The first material (`satin`) becomes the default for
all nodes, the database is glass, and the write path is drawn as metal tubes.

```sv
# Example 1: materials
layer services z=0 "Services"
layer data z=1 "Data"
layout engine=layered dir=down nodeGap=50 rankGap=90 layerGap=180

advanced {
  materials {
    MeshStandardMaterial satin roughness=0.45 metalness=0.1
    StandardMaterial brushed roughness=0.25 metalness=0.85 color=#d6dde6
    PhysicalMaterial glass roughness=0.05 transmission=0.9 ior=1.45 thickness=6 opacity=0.85 side=double
    PhysicalMaterial pearl roughness=0.3 clearcoat=1 clearcoat-roughness=0.1 sheen=0.6 sheen-color=lavender iridescence=0.4
  }
}

service api "Orders API" @services
service billing "Billing" material=pearl @services
database db "Postgres" material=glass @data
cache redis "Redis" @data

api -> db : write
billing -> db : write
api -> redis : read
api -> billing : call

style write material=brushed width=3
```

The same materials as JSON:

```json
{
  "nodes": [
    { "id": "api", "kind": "service" },
    { "id": "db", "kind": "database", "material": "glass" }
  ],
  "edges": [{ "from": "api", "to": "db", "kind": "write", "material": "brushed" }],
  "advanced": {
    "materials": [
      { "type": "MeshStandardMaterial", "name": "satin", "roughness": 0.45, "metalness": 0.1 },
      { "type": "StandardMaterial", "name": "brushed", "roughness": 0.25, "metalness": 0.85, "color": "#d6dde6" },
      { "type": "PhysicalMaterial", "name": "glass", "roughness": 0.05, "transmission": 0.9, "ior": 1.45, "thickness": 6, "opacity": 0.85, "side": "double" }
    ]
  }
}
```

### Example 2: a lighting rig with shadows

This replaces the flat ambient light with a sky/ground hemisphere and keeps
the `sun` as the main shadow caster. It adds a warm spot on the database, a
point light that follows the worker, and a rectangular panel light over the
API. Soft VSM shadows fall on a single ground plane.

```sv
# Example 2: lights and shadows
layer services z=0 "Services"
layer data z=1 "Data"

advanced {
  lights {
    ambient enabled=false
    HemisphereLight sky color=lightskyblue ground-color=#3b2f2f intensity=0.8
    sun intensity=1.6 x=-400 y=300 z=900 cast-shadow
    SpotLight beam at=db z=320 angle=22 penumbra=0.5 color=#ffd27f intensity=3 cast-shadow
    point lamp at=worker z=120 color="hsl(30, 90%, 60%)" intensity=1.5 distance=600 decay=1
    rectarea panel at=api y=120 z=160 width=180 height=60 intensity=5 color=white
  }
  materials { standard default roughness=0.5 metalness=0.2 }
  shadow type=vsm map-size=2048 radius=6 opacity=0.35 receivers=ground
}

service api "Orders API" @services
service worker "Worker" long-running @services
queue orders capacity=6 items=[o1, o2] @services
database db "Postgres" @data

api -> orders : publish
orders -> worker : consume
worker -> db : write
```

### Example 3: upright queues and stacks, cel-shaded

Every queue stands upright through a style, one stack is upright through its
own flag, the retry queue stays flat (`orthogonal=false` beats the style), and
the primitives get a toon material. View it with the perspective camera.

```sv
# Example 3: orthogonal queues and stacks
layer services z=0 "Services"
layout engine=layered dir=right nodeGap=60 rankGap=90

advanced {
  materials {
    LambertMaterial default
    toon cel emissive=#101010
  }
}

service api "Orders API" @services
queue orders "orders" capacity=8 items=[o1, o2, o3, o4, o5] dead-letter=dlq @services
queue dlq "dead letters" capacity=4 items=[x1] @services
queue retries "retries (flat)" capacity=6 items=[r1] orthogonal=false @services
service worker "Order worker" long-running @services
stack frames "worker stack" capacity=6 items=[main, handle, validate, persist] orthogonal @services

api -> orders : publish
orders -> worker : consume
orders -> dlq : enqueue
worker -> retries : enqueue
worker -> frames : push
frames -> worker : pop

style queue orthogonal material=cel
style stack material=cel
```

Once it is loaded, try `viz.op('frames', 'push', 'retry')` and
`viz.op('orders', 'dequeue')` in the console. The stack's tower grows upward
from its base box, and the queue drains from the bottom while the items above
move down.

### Example 4: debug and stylized looks

These materials help with inspecting geometry or making a diagram stand out:
surface normals, glowing additive wireframes, depth shading, and a shadow-only
catcher.

```sv
# Example 4: NormalMaterial, wireframe, additive blending, depth
layer services z=0

advanced {
  lights { sun intensity=1.2 cast-shadow }
  materials {
    MeshNormalMaterial normals flat-shading
    BasicMaterial neon color=#22d3ee wireframe blending=additive transparent depth-write=false
    DepthMaterial depth depth-packing=basic
    ShadowMaterial catcher opacity=0.4
  }
  shadow
}

service api @services
service auth material=neon @services
database db material=depth @services
storage floor "shadow catcher" width=400 height=300 depth=2 material=catcher @services

api -> auth : call
api -> db : read
```

### Example 5: a complete JSON model for the schema

This uses every advanced section, including a light probe, which can only be
written in JSON. It validates against `docs/schema/systemviz.schema.json` and
with `validate()`.

```json
{
  "$schema": "https://raw.githubusercontent.com/cschrumm/system-visualizer-js/main/docs/schema/systemviz.schema.json",
  "version": 1,
  "layers": [{ "id": "services", "z": 0 }, { "id": "data", "z": 1 }],
  "nodes": [
    { "id": "api", "kind": "service", "layer": "services" },
    { "id": "orders", "kind": "queue", "layer": "services", "capacity": 6, "items": ["o1", "o2"], "orthogonal": true },
    { "id": "frames", "kind": "stack", "layer": "services", "items": ["main", "handle"] },
    { "id": "db", "kind": "database", "layer": "data", "material": "glass" }
  ],
  "edges": [
    { "from": "api", "to": "orders", "kind": "publish" },
    { "from": "orders", "to": "frames", "kind": "push" },
    { "from": "api", "to": "db", "kind": "write", "material": "steel" }
  ],
  "styles": { "stack": { "orthogonal": true }, "write": { "width": 3 } },
  "advanced": {
    "flags": { "picking": true },
    "lights": [
      { "name": "sun", "intensity": 1.8, "castShadow": true },
      { "name": "ambient", "enabled": false },
      { "type": "LightProbe", "name": "probe", "intensity": 1,
        "sh": [[0.6, 0.6, 0.7], [0.1, 0.1, 0.15], [0.2, 0.2, 0.2], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] },
      { "type": "RectAreaLight", "name": "panel", "at": "db", "z": 150, "width": 120, "height": 40, "intensity": 4, "color": 16765567 }
    ],
    "materials": [
      { "type": "StandardMaterial", "name": "default", "roughness": 0.5 },
      { "type": "MeshStandardMaterial", "name": "steel", "metalness": 0.9, "roughness": 0.2 },
      { "type": "MeshPhysicalMaterial", "name": "glass", "transmission": 0.85, "roughness": 0.05, "side": "double", "normalScale": [1, 1] }
    ],
    "shadow": { "enabled": true, "type": "pcf", "mapSize": 1024, "receivers": "layers" }
  }
}
```

---

## 10. Grammar summary

```
program     = { statement ( NEWLINE | ";" ) } ;
statement   = layer | node | edge | group | style | layout | view | advanced | custom ;

layer       = "layer" ID [ STRING ] { attr } ;
node        = KIND ID [ STRING ] { attr | flag } [ "@" ID ] ;
edge        = endpoint ( arrow endpoint )+ [ ":" KIND ] [ STRING ] { attr | flag } ;
endpoint    = ID [ "." PORT ] ;
arrow       = "->" | "<-" | "<->" ;
group       = ( "group" | "box" ) ID [ STRING ] { attr | flag } [ "@" ID ] "{" { statement } "}" ;
style       = "style" SELECTOR { attr | flag } ;
layout      = "layout" { attr } ;
view        = "view" { attr | flag } ;

advanced    = "advanced" "{" { lights | materials | settings } "}" ;
lights      = "lights" "{" { entry } "}" ;
materials   = "materials" "{" { entry } "}" ;
entry       = [ TYPE ] NAME { attr | flag } ;      (* TYPE: short, three.js class or lower-case form *)
settings    = ( "shadow" | "tone-mapping" | "environment" | "fog" | "ground" | "bloom" | "flags" ) { attr | flag } ;

attr        = KEY "=" value ;                      (* kebab-case KEY becomes camelCase *)
flag        = KEY ;                                (* same as KEY=true *)
value       = ID | STRING | NUMBER | COLOR | "true" | "false" | list ;
list        = "[" [ value { "," value } ] "]" ;
```

`custom` is any keyword registered with `registry.registerDslKeyword()`.
