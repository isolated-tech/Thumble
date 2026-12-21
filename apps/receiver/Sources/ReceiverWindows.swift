import AppKit
import SwiftUI

/// Reusable titled window hosting a SwiftUI view. Windows are kept, not released, on close.
@MainActor final class HostedWindow {
    let window: NSWindow
    init<Content: View>(title: String, size: NSSize, resizable: Bool = false, autosave: String, fullSizeContent: Bool = false, @ViewBuilder content: () -> Content) {
        var style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable]
        if resizable { style.insert(.resizable) }
        if fullSizeContent { style.insert(.fullSizeContentView) }
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: style, backing: .buffered, defer: true)
        window.title = title
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: content())
        window.setContentSize(size)
        window.center()
        window.setFrameAutosaveName(autosave)
    }
    func show() { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil) }
}

// MARK: Settings

/// One Settings window. Layouts and Diagnostics used to be separate windows; they are panes now.
enum SettingsPane: String, CaseIterable, Identifiable {
    case general = "General", phone = "Phone", layouts = "Layouts", games = "Games", diagnostics = "Diagnostics"
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .general: return "gearshape"
        case .phone: return "iphone"
        case .layouts: return "gamecontroller"
        case .games: return "shield.lefthalf.filled"
        case .diagnostics: return "waveform.path.ecg"
        }
    }
}

@MainActor final class SettingsSelection: ObservableObject { @Published var pane: SettingsPane? = .general }

struct SettingsView: View {
    @ObservedObject var model: ReceiverUIModel
    @ObservedObject var selection: SettingsSelection
    @State private var copied = false

    var body: some View {
        NavigationSplitView {
            List(SettingsPane.allCases, selection: $selection.pane) { pane in
                Label { Text(pane.rawValue) } icon: { RowIcon(symbol: pane.symbol, size: 22) }
                    .tag(pane)
            }
            .navigationSplitViewColumnWidth(min: 180, ideal: 200, max: 240)
        } detail: {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) { detail }
                    .padding(.horizontal, 28).padding(.vertical, 22)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle(selection.pane?.rawValue ?? "Settings")
        }
        .tint(.thumbleAccent)
        .onAppear { model.refreshLoginItem(); model.reloadLayouts() }
    }

    @ViewBuilder private var detail: some View {
        switch selection.pane ?? .general {
        case .general: general
        case .phone: phone
        case .layouts: layouts
        case .games: games
        case .diagnostics: diagnostics
        }
    }

    // MARK: General

    @ViewBuilder private var general: some View {
        RowGroup {
            if model.loginItemSupported {
                GroupRow(title: "Open at login", detail: model.loginItemError ?? "So your phone can always find this Mac") {
                    Toggle("Open at login", isOn: Binding(get: { model.opensAtLogin }, set: { model.setOpensAtLogin($0) }))
                        .toggleStyle(.switch).labelsHidden().controlSize(.small)
                }
            }
            GroupRow(title: "Controller access", detail: "macOS lets Thumble create an Xbox controller") {
                if model.controllerAccess == .needsPermission {
                    Button("Open System Settings") { model.enableControllerAccess() }.buttonStyle(ThumbleButton(prominent: true))
                } else {
                    Pill(text: model.controllerAccessText, tone: model.controllerAccess == .ready ? .ok : .warn)
                }
            }
        }
        RowGroup {
            GroupRow(title: "Setup tour", detail: "Walk through access, pairing and settings again") {
                Button("Replay") { model.replayTour() }.buttonStyle(ThumbleButton())
            }
            GroupRow(title: "Version") { RowValue(ReceiverUIModel.version) }
            if ReceiverUIModel.localTesting { GroupRow(title: "Build") { RowValue("Local testing · unlimited") } }
        }
    }

    // MARK: Phone

    @ViewBuilder private var phone: some View {
        section("Paired phone") {
            RowGroup {
                GroupRow(title: "Your phone", detail: phoneDetail) { Pill(text: phoneStatus.text, tone: phoneStatus.tone) }
                if let plan = model.planText { GroupRow(title: "Plan") { RowValue(plan) } }
            }
        }
        section("Pairing") {
            RowGroup {
                GroupRow(title: "Pairing code", detail: "Two-minute, single-use QR for another phone") {
                    Button("Show code") { model.showCodeWhileWaiting = true; model.showPopover() }.buttonStyle(ThumbleButton())
                }
                if FeatureFlags.chatGPTPairing {
                    GroupRow(title: "Pair through ChatGPT", detail: model.sharing ? (model.sharingLeft.map { "Sharing · ends in \($0.text)" } ?? "Signing in…")
                                                                               : "Shares a temporary QR through your Thumble account for 10 minutes") {
                        if model.sharing { Button("Stop") { model.stopChatGPTPairing() }.buttonStyle(ThumbleButton()) }
                        else { Button("Start…") { model.pairThroughChatGPT() }.buttonStyle(ThumbleButton()) }
                    }
                }
                GroupRow(title: "Forget this phone", detail: "Revokes trust. The phone has to scan a new code.") {
                    Button("Forget…") { model.confirmForgetPhone() }.buttonStyle(ThumbleButton(destructive: true))
                        .disabled(model.receiver?.rememberedPhone != true)
                }
            }
            footnote(model.statusMessage)
        }
    }
    private var phoneStatus: (text: String, tone: Tone) {
        guard let receiver = model.receiver else { return ("Starting", .mute) }
        if receiver.connected { return receiver.paused ? ("Paused", .warn) : ("Connected", .ok) }
        return receiver.rememberedPhone ? ("Waiting", .warn) : ("Not paired", .mute)
    }
    private var phoneDetail: String {
        guard let receiver = model.receiver else { return "Starting the receiver…" }
        if receiver.rememberedPhone { return "Remembered · reconnects on the same Wi-Fi" }
        return receiver.connected ? "Connected for this session" : "Scan a pairing code to connect"
    }

    // MARK: Layouts

    @ViewBuilder private var layouts: some View {
        section(nil) {
            RowGroup {
                if model.layouts.isEmpty { GroupRow(title: "No layouts yet", detail: "The built-in controller is used until you make one.") }
                ForEach(model.layouts) { layout in
                    GroupRow(icon: RowIcon(symbol: "gamecontroller", emphasis: layout.active ? .accent : .neutral), title: layout.name,
                             detail: "\(layout.origin) · revision \(layout.revision)") {
                        if layout.active { Pill(text: "Active", tone: .mute, dot: false).foregroundStyle(Color.thumbleAccent) }
                        else {
                            Button("Use on phone") { model.activate(layout) }.buttonStyle(ThumbleButton()).disabled(model.layoutBusy)
                                .help("A connected phone switches once it confirms the layout.")
                        }
                    }
                }
            }
            if let error = model.layoutError { footnote(error).foregroundStyle(Color.thumbleRed) }
            else { footnote("Layouts you make on your phone or in Thumble are saved here. A connected phone switches once it confirms the layout.") }
        }
        HStack {
            Button("Open Thumble") { model.openStudio() }.buttonStyle(ThumbleButton())
            Button("Refresh") { model.reloadLayouts() }.buttonStyle(ThumbleButton())
        }
    }

    // MARK: Games

    @ViewBuilder private var games: some View {
        section("World of Warcraft · ConsolePort") {
            RowGroup {
                GroupRow(title: "Game folder", detail: model.wowFolder) {
                    Pill(text: wowFound ? "Found" : "Not found", tone: wowFound ? .ok : .mute)
                    Button("Change…") { model.chooseWoWFolder() }.buttonStyle(ThumbleButton())
                }
                GroupRow(title: "Sync spell labels", detail: "Reads your ConsolePort bindings after each /reload") {
                    Toggle("Sync spell labels", isOn: Binding(get: { model.syncEnabled }, set: { model.setSyncEnabled($0) }))
                        .toggleStyle(.switch).labelsHidden().controlSize(.small)
                }
                GroupRow(title: "Last sync") { RowValue(lastSync) }
            }
            footnote("Bindings still live in ConsolePort. WoW: Forever has built-in gamepad support and doesn't need this.")
        }
        section("More games") {
            RowGroup {
                GroupRow(title: "Every game that supports a controller", detail: "Works with no setup: games see an Xbox controller")
            }
        }
    }
    private var wowFound: Bool {
        var directory: ObjCBool = false
        return FileManager.default.fileExists(atPath: model.wowFolder, isDirectory: &directory) && directory.boolValue
    }
    private var lastSync: String {
        guard model.syncEnabled else { return "Sync off" }
        guard let sync = model.consolePortSync else { return "Waiting for /reload" }
        return "\(sync.character) · \(sync.exportedAt.formatted(date: .abbreviated, time: .shortened))"
    }

    // MARK: Diagnostics (read-only)

    @ViewBuilder private var diagnostics: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 18, alignment: .top), GridItem(.flexible(), alignment: .top)], alignment: .leading, spacing: 18) {
            ForEach(diagnosticSections, id: \.title) { group in
                section(group.title) {
                    RowGroup { ForEach(group.rows, id: \.0) { row in GroupRow(title: row.0) { RowValue(row.1) } } }
                    if let foot = group.foot { footnote(foot) }
                }
            }
        }
        Button(copied ? "Copied" : "Copy diagnostics") {
            let text = diagnosticSections.map { group in ([group.title] + group.rows.map { "  \($0.0): \($0.1)" }).joined(separator: "\n") }.joined(separator: "\n")
            NSPasteboard.general.clearContents(); NSPasteboard.general.setString("Thumble Receiver \(ReceiverUIModel.version)\n" + text, forType: .string)
            copied = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { copied = false }
        }
        .buttonStyle(ThumbleButton())
    }
    private struct DiagnosticSection { let title: String; let rows: [(String, String)]; var foot: String? }
    private var diagnosticSections: [DiagnosticSection] {
        let receiver = model.receiver, port = receiver?.port ?? 0
        return [
            DiagnosticSection(title: "Receiver", rows: [("Status", model.statusMessage), ("Controller access", model.controllerAccessText),
                ("Listening", port > 0 ? "\(localIPv4() ?? "this Mac") : \(port)" : "Not listening")]),
            DiagnosticSection(title: "Safety timing", rows: [("Release after silence", "\(Int(InputTiming.watchdogSeconds * 1000)) ms"),
                ("Input lease", "\(Int(InputTiming.leaseSeconds * 1000)) ms")]),
            DiagnosticSection(title: "Phone link", rows: [("Connected", receiver?.connected == true ? "Yes" : "No"),
                ("Transport", receiver?.transport ?? "—"), ("Input state", inputState),
                ("Last input", receiver?.lastInputAge.map { String(format: "%.0f ms ago", $0 * 1000) } ?? "—"),
                ("Input sequence", (receiver?.inputSequence ?? -1) >= 0 ? String(receiver!.inputSequence) : "—"),
                ("Layout activation", "rev \(receiver?.profileRevision ?? 0)")]),
            DiagnosticSection(title: "QA exports", rows: [("Latency export", receiver?.latencyExport == true ? "On" : "Off"),
                ("Input audit", receiver?.inputAudit == true ? "On" : "Off")],
                foot: "Latency is measured by the phone and written only to the opt-in export."),
        ]
    }
    private var inputState: String {
        guard let receiver = model.receiver, receiver.connected else { return "Released" }
        if receiver.layoutPending { return "Waiting for layout" }
        if receiver.paused { return "Paused · released" }
        return receiver.playRequested ? "Live" : "Connected · not playing"
    }

    // MARK: Pieces

    private func section<Content: View>(_ title: String?, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let title {
                Text(title.uppercased()).font(.system(size: 10.5, weight: .semibold)).kerning(0.5).foregroundStyle(.secondary).padding(.leading, 12)
            }
            content()
        }
    }
    private func footnote(_ text: String) -> some View {
        Text(text).font(.system(size: 11.5)).foregroundStyle(.secondary).padding(.horizontal, 12).fixedSize(horizontal: false, vertical: true)
    }
}
