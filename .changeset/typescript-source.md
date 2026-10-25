---
"systemviz": patch
"@systemviz/layout-dagre": patch
"@systemviz/layout-elk": patch
"@systemviz/adapter-otel": patch
---

The sources are now written in TypeScript and type-checked under `strict`, replacing JSDoc-typed JavaScript. The published JavaScript and the public API are unchanged. The shipped `.d.ts` files are now generated from the TypeScript sources, and some types are more precise.
