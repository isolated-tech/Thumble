# Shared desktop workspace

The desktop application owns precise layout design, controller profiles and connection management. The phone keeps its controller, practice mode and quick layout editor. The same desktop HTML/CSS/JavaScript runs in macOS WebKit and Windows/Linux Qt WebEngine; native input remains in the existing receivers. No Node runtime or remote website is required by the installed application.

## Acceptance requirements

- One shared interface with Design, Controllers and Connections views on all three platforms.
- Actual controller canvas with selection, dragging, independent resizing, keyboard nudging, add/remove, labels, colors, gamepad outputs, keyboard chords, mouse buttons, trackpads and stick settings; undo/redo, validation and explicit save/send actions.
- Profile creation, duplication, rename, import/export, switching and removal, preserving built-in/cloud originals and unrelated profiles.
- Native revision-checked transactions. Saving a draft does not activate it. Sending pauses/releases input and uses the existing rendered-layout acknowledgement; stale edits must not overwrite phone/agent changes.
- Real receiver state: pairing QR, connected/disconnected, output readiness, pending/acknowledged activation, WoW sync, disconnect/forget, receiver retry, and existing settings/permissions entry points. Errors and missing drivers must be actionable.
- Bundled local assets and a bounded, allowlisted native bridge. No web origin receives receiver authority. Imported profiles are declarative and validated in native code.
- Browser preview with an explicit simulated receiver for deterministic UI QA, including offline, missing driver, stale revisions and reconnect states. Simulation must never be enabled silently in production.
- Shared model/contract fixtures exercised by both receiver adapters. Package and UI tests on macOS, Windows and Linux; preserve native input checks and expose platform acceptance gaps honestly.

## Implementation location

Worktree: `/private/tmp/thumble-desktop-workspace-20261111`, branch `codex/shared-desktop-workspace`, based on submitted build 10 (`83f810e`). The original development worktree has unrelated pending changes and is preserved.

Shared source lives in `packages/desktop-workspace`. Assets are built into receiver resources during native packaging. Requests and responses use structured JSON with request IDs; only native code accesses profile files or receiver lifecycle. Each adapter exposes the same operations and response shapes. The existing phone/profile wire protocol remains authoritative for delivery and acknowledgement.

## Interface

The companion follows the "Thumble for Mac" boards on the receiver redesign canvas (December 2026). The window is titled Thumble. On macOS it ships inside the receiver bundle and shows in the Dock only while its window is open. It is light by default and follows the system dark appearance. A sidebar holds four pages and a phone card (live, paused, waiting, not paired, or needs attention).

- **Home**: before pairing, the pairing QR with Copy pairing link. Once paired, "On your phone now" shows the active controller with live input lighting the pressed faces, plus link, last input and what games see. Below are your other controllers and a "This computer" group (start at sign-in, restart receiver; the browser preview adds a simulated-state picker).
- **Controllers**: filterable, searchable library (Built in, Made on phone, Made on this computer, From your account). The receivers report `origin` when the store records it (account, phone, desktop); otherwise the companion uses the built-in ids, and everything else (agent-made, ConsolePort sync) counts as made on this computer. A detail panel offers Use on phone (inline Sending until the phone acknowledges), edit or edit a copy, duplicate, export, rename and delete.
- **Design**: Edit and Test input modes. Edit has the Add palette (Button, Stick, D-pad, Trigger, Key, Mouse, Trackpad), the controls list, the phone canvas with handles and snapping, and an inspector (Sends, label, size, X/Y, color, key recorder with Hold-with chips). Layout problems show in a banner with "Fix automatically" where a fix is unambiguous; Save stays disabled until the layout passes. Saving the controller already on the phone sends it automatically ("Saved. Your phone switched to …"); otherwise a toast offers Use on phone. Leaving Design with unsaved edits opens a sheet. Test input lights faces from the phone's live input and shows what each press sends.
- **Changed elsewhere**: when the open controller gains a newer revision while there are unsaved edits, a sheet compares both and offers Save mine as a copy, Open the newer version or Export my draft.
- **Games**: any controller-aware game works without setup. Extras: World of Warcraft spell labels (ConsolePort folder and sync) and keyboard and mouse games (macOS Accessibility status).

"Pair through ChatGPT" (Home and Games) is hidden unless the receiver reports `features.chatgptPairing`. It is off by default; see the receiver READMEs for the switch. The browser preview shows it at `http://127.0.0.1:4186/#chatgpt`.

Status messages are toasts with an `aria-live` region. Receiver polling runs every 150 ms while live input is on screen and every 1.5 s otherwise; input-only changes repaint just the lit faces.

The menu-bar receiver (SwiftUI) follows the same canvas:
- A 344 pt popover with one state each for starting, access needed, unavailable, pair, waiting, live (controller preview of held input), paused, sending and plan.
- A setup window (760×500) for Controller, Phone and Play.
- A Settings window with General, Phone, Layouts, Games and Diagnostics panes.

`tools/receiver-ui-snapshots` renders every popover state, setup step and Settings pane to PNGs from fake state, for visual review.

## Verification boundary

Automated UI and native input tests establish their specific contracts. They do not establish real-game latency, home-network pairing, firewall prompts, suspend/resume, or physical-phone behavior on Windows/Linux. Those remain explicit external beta acceptance checks rather than claims inferred from green CI.

## Development and packaging

Run `npm ci`, then `npm run desktop:build`. The build bundles the shared assets and stages the exact same files into the Python receiver package. Run `npm run desktop:preview` for the explicitly simulated receiver at `http://127.0.0.1:4179`. Preview code is built separately and is excluded from native packages. Run `npm run desktop:test` for editing and acknowledgement tests.

The existing macOS signing/package script includes the workspace under `Contents/Resources/Workspace`. The existing Windows/Linux packaging command builds and bundles it into Qt WebEngine. Installed applications load only local assets and use their native bridge, with remote navigation and pop-up creation blocked.

`--gui-smoke PATH` now runs the real bundled Qt workspace, creates and saves a draft through the bridge, proves that Save did not activate it, selects the exact saved revision, and captures its native window. All data and pairing credentials are synthetic and temporary; no input driver, network receiver or production profile store is used by this test. Linux package verification runs under Xvfb with the native X11 Qt platform.

For isolated macOS WebKit QA, run `bash tools/workspace-ui-tests/build-macos.sh`, then launch the generated app with `THUMBLE_WORKSPACE_QA_DIR` pointing to a disposable directory. This uses the production bridge and real store with no input device. Add `THUMBLE_WORKSPACE_QA_PROBE=1` to have it visit each page through WebKit, print what rendered and exit (0 when every page opened). The shipping receiver continues using its actual native input loop.

## Verification recorded during implementation

- All 10 shared editing tests and 302 source tests pass. The receiver suite now includes 93 tests; native OS delivery checks run separately on their matching platforms.
- One transaction fixture runs against Swift and Python. It covers draft persistence, optimistic revision checks, unchanged active content after draft saves, stale selection refusal and active-profile deletion protection.
- Native macOS WebKit window: create, save and exact-revision selection verified through the UI against an isolated real store.
- Native Qt WebEngine window on macOS: automated create/save/select flow and screenshot pass, including clean process exit. This verifies the Qt bridge but does not substitute for Windows/Linux packaging execution.
- Chromium/Argent: actual pointer dragging, saving, profile selection and connection page inspected using the simulated receiver.
- Windows and Linux installed-package checks passed at `8e77593`, including native gamepad, keyboard/pointer delivery, frozen TLS runtime and workspace save/send. Stable-canvas screenshots are captured from the installed applications. The final best-effort release regression requires another platform run.
- WoW label sync preserves desktop identity and unsent drafts in both Swift and Python. The real phone Connection class negotiates and saves profiles against the Python receiver in transport integration tests.

## Scope

Keyboard chords, mouse buttons and trackpads are implemented alongside gamepad/WoW controls. The keyboard/mouse starter provides a trackpad, left/right mouse buttons and Space; these can be mixed with other controls. Bind a key with modifier checkboxes or focus Record shortcut and press the chord. Up to six distinct supported keys may be held by one control. The registry includes letters, digits, punctuation, navigation, modifiers, keypad and F1–F20; key positions follow the computer's keyboard layout. System shortcuts remain subject to OS permissions.

Trackpads use one finger for relative movement and two for scrolling. Separate mouse controls support left/right/middle clicks and dragging; tap-to-click is not implemented. Pointer sensitivity is configurable. Movement counters are cumulative, so queued heartbeats do not repeat motion. Keyboard and mouse edges use ordered TLS, even when gamepad UDP is available. The receiver accepts only keys and pointer capabilities declared by the selected profile. Pause, layout changes, disconnect, access expiry and the independent watchdog release held controls. Native failure cleanup attempts every remaining release.

These profiles require the updated phone app and receiver. The previously submitted build 10 and its store review are unchanged. The `desktopInput: 1` receiver capability prevents an updated phone from sending these controls to an older receiver. The phone editor can add keyboard keys, switch any gamepad button to a key and back, and choose a key with Shift, Ctrl, Alt or Win/Command held. It refuses to save a layout with keys to a receiver without that capability. Mouse buttons, trackpads and recorded shortcuts are still created in the desktop workspace; the phone keeps their mappings while allowing layout edits.

The preview canvas automatically follows a connected phone’s reported usable landscape dimensions. Older receivers and offline editing use a chosen logical viewport. Physical-phone and real-game acceptance on Windows/Linux remains outstanding. iPhone simulator rendering has been inspected in portrait and landscape. Android visual/touch QA remains unresolved because the local emulator service failed; shared touch-model and phone transport tests cover its portable implementation.
