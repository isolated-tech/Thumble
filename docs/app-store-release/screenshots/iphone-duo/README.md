# iPhone Duo captures

Real captures of the Release build on the pool "iPhone Duo" simulator (iOS 27.3),
Dec 21 2026, status bar pinned to 9:41. Not paired with a receiver, so the
connection line reads "Not connected · tap to pair" and the labels card shows its
"Name your buttons" prompt.

| File | Panel | Size (px) | Shows |
| --- | --- | --- | --- |
| inner-01-controller.png | open, inner | 2853 × 2007 | Wings: shoulders down the outer edges, glance cards top centre, nothing on the fold |
| outer-01-controller.png | closed, cover | 2034 × 1398 | Standard Xbox layout. Includes the simulator's camera cutout (bottom right) |

The cover shot was retaken after the connection pill moved into the gap between
LB and RB (it used to overlap RB); there it reads "Tap to pair".

Retake: `argent e2e run duo-wings-fold --platform ios --device <iPhone Duo udid>`
leaves the app on the open controller; capture with Argent `screenshot` at scale 1.
