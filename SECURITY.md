# Security policy

systemviz renders models and events you give it in the browser. It never
executes model content. SVG output embeds values from the model, the theme and
the renderer options (ids, labels, kinds, and style values such as colors),
and every one of them is escaped before it is written into markup. You should
still treat untrusted models as untrusted data.

To report a vulnerability, open a private security advisory on GitHub
(https://github.com/cschrumm/system-visualizer-js/security/advisories/new) or email the
maintainers listed in `package.json`. Please do not open public issues for
security reports. We aim to acknowledge reports within 7 days.

Supported versions: the latest minor release.
