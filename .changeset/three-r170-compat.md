---
"systemviz": patch
---

three.js r170 compatibility (the oldest version in the peer range).
- **Tests use a single copy of three.js:** the library sources resolved their own peer copy, so CI's `three@0.170.0` pin never reached the library and `instanceof` checks failed across two three.js builds. Vitest now aliases `three` and `three/addons/*` to the root install.
- **Version-gated material settings:** `MatcapMaterial.wireframe` and `wireframeLinewidth` (r181), `envMapIntensity` on `LambertMaterial` and `PhongMaterial` (r183), and `PhysicalMaterial.retroreflectivity` (r186) are listed in the new `PROPERTY_MIN_REVISION` export. On an older three.js the renderer warns once per setting and skips it, instead of dropping it silently.
