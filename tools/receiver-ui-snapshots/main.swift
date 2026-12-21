import AppKit
import SwiftUI

// Renders every receiver popover state, the setup steps and each Settings pane to PNGs,
// from fixed fake state. No listener, HID device or keychain is touched.
// Usage: snapshots <output dir> [light|dark]

@MainActor func render<V: View>(_ view: V, size: NSSize?, to url: URL, dark: Bool) {
    let host = NSHostingView(rootView: view.environment(\.colorScheme, dark ? .dark : .light))
    host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let fitting = size ?? host.fittingSize
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: fitting), styleMask: [.borderless], backing: .buffered, defer: false)
    window.appearance = host.appearance
    window.contentView = host
    host.frame = NSRect(origin: .zero, size: fitting)
    host.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.15))
    guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
    host.cacheDisplay(in: host.bounds, to: rep)
    try? rep.representation(using: .png, properties: [:])?.write(to: url)
}

func snapshot(connected: Bool, paused: Bool = false, pending: Bool = false, remembered: Bool = true, pro: Bool = true, held: PadState = .neutral) -> ReceiverSnapshot {
    ReceiverSnapshot(connected: connected, paused: paused, layoutPending: pending, rememberedPhone: remembered, transport: connected ? "UDP + WebSocket" : nil,
                     port: 51820, pro: pro, accessKnown: true, playRequested: connected, accessError: "", lastInputAge: connected ? 0.012 : nil,
                     inputSequence: connected ? 4821 : -1, profileRevision: 3, latencyExport: false, inputAudit: false, held: held)
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "build/receiver-ui-snapshots", isDirectory: true)
    let dark = CommandLine.arguments.count > 2 && CommandLine.arguments[2] == "dark"
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let invitation = "thumble://pair?data=" + Data(#"{"expires":\#(Int(Date().timeIntervalSince1970) + 102)}"#.utf8).base64EncodedString()
    let holding = PadState(buttons: 1, lx: 0.8, ly: 0, rx: 0, ry: 0, lt: 1, rt: 0)
    let states: [(String, (ReceiverUIModel) -> Void)] = [
        ("starting", { $0.controllerAccess = .starting }),
        ("access", { $0.controllerAccess = .needsPermission }),
        ("unavailable", { $0.controllerAccess = .unavailable }),
        ("pair", { $0.receiver = snapshot(connected: false, remembered: false); $0.setInvitation(invitation) }),
        // Only reachable with FeatureFlags.chatGPTPairing on (THUMBLE_CHATGPT_PAIRING=1).
        ("sharing", { $0.receiver = snapshot(connected: false, remembered: false); $0.sharing = true; $0.sharingEnds = Date().addingTimeInterval(522) }),
        ("waiting", { $0.receiver = snapshot(connected: false) }),
        ("live", { $0.receiver = snapshot(connected: true, held: holding) }),
        ("paused", { $0.receiver = snapshot(connected: true, paused: true) }),
        ("sending", { $0.receiver = snapshot(connected: true, pending: true) }),
        ("plan", { $0.receiver = snapshot(connected: true, pro: false) }),
    ]
    for (name, setup) in states {
        let model = ReceiverUIModel()
        model.controllerAccess = .ready
        setup(model)
        render(StatusPopoverView(model: model).background(Color(nsColor: .windowBackgroundColor)), size: nil, to: out.appendingPathComponent("popover-\(name).png"), dark: dark)
    }
    for (index, connected) in [(0, false), (1, false), (1, true), (2, true)] {
        let model = ReceiverUIModel()
        model.controllerAccess = index == 0 ? .needsPermission : .ready
        model.receiver = snapshot(connected: connected, remembered: false)
        model.setInvitation(invitation)
        let tour = SetupTourState(); tour.step = index
        render(SetupTourView(model: model, tour: tour).background(Color(nsColor: .windowBackgroundColor)), size: NSSize(width: 760, height: 500),
               to: out.appendingPathComponent("setup-\(index)-\(connected ? "done" : "todo").png"), dark: dark)
    }
    for pane in SettingsPane.allCases {
        let model = ReceiverUIModel(); model.controllerAccess = .ready; model.receiver = snapshot(connected: true)
        let selection = SettingsSelection(); selection.pane = pane
        render(SettingsView(model: model, selection: selection), size: NSSize(width: 820, height: 560), to: out.appendingPathComponent("settings-\(pane.rawValue.lowercased()).png"), dark: dark)
    }
    print("Wrote receiver UI snapshots to \(out.path)")
}
