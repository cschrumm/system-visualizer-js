---
"systemviz": patch
"@systemviz/layout-dagre": patch
"@systemviz/layout-elk": patch
"@systemviz/adapter-otel": patch
---

Packaging fixes for the first npm release: the `version` export now matches the published package version, the bundle banners link to the right repository, the IIFE bundles no longer ship source maps (about 8 MB), and the adapter packages list their homepage and issue tracker.
