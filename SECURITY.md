# Security policy

systemviz renders models and events you give it in the browser. It never
executes model content, but SVG output embeds labels: labels are escaped, and
you should still treat untrusted models as untrusted data.

To report a vulnerability, open a private security advisory on GitHub
(https://github.com/cschrumm/system-visualizer-js/security/advisories/new) or email the
maintainers listed in `package.json`. Please do not open public issues for
security reports. We aim to acknowledge reports within 7 days.

Supported versions: the latest minor release.
