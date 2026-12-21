import AppKit
import SwiftUI

/// The menu-bar popover: one card for the current state, the layout and label
/// controls while a phone is known, three shortcuts, and a short menu.
struct StatusPopoverView: View {
    @ObservedObject var model: ReceiverUIModel
    @State private var copied = false

    private var state: ReceiverUIModel.PopoverState { model.popoverState }
    private var connected: Bool { [.live, .paused, .sending].contains(state) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            content
            if connected || state == .waiting { controls }
            if connected || state == .waiting || state == .plan { tiles }
            menu
        }
        .padding(12)
        .frame(width: 344)
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 8) {
            AppMark()
            Text("Thumble Receiver").font(.system(size: 13, weight: .semibold))
            Spacer()
            if ReceiverUIModel.localTesting { Pill(text: "Local testing", tone: .mute, dot: false) }
            Pill(text: pill.text, tone: pill.tone)
        }
        .padding(.horizontal, 4).padding(.top, 2)
    }
    private var pill: (text: String, tone: Tone) {
        switch state {
        case .starting: return ("Starting", .mute)
        case .access: return ("Needs your OK", .warn)
        case .unavailable: return ("Problem", .bad)
        case .pair: return ("Ready to pair", .mute)
        case .sharing: return ("Sharing", .mute)
        case .waiting: return ("Waiting", .warn)
        case .live: return ("Live", .ok)
        case .paused: return ("Paused", .warn)
        case .sending: return ("Sending layout", .warn)
        case .plan: return ("Released", .warn)
        }
    }

    // MARK: State card

    @ViewBuilder private var content: some View {
        switch state {
        case .starting: starting
        case .access: access
        case .unavailable: unavailable
        case .pair: pair
        case .sharing: sharing
        case .waiting, .live, .paused, .sending, .plan: phoneCard
        }
    }

    private var starting: some View {
        Surface {
            HStack(spacing: 12) {
                Spinner()
                VStack(alignment: .leading, spacing: 2) {
                    Text("Starting the receiver").font(.system(size: 14, weight: .semibold))
                    Text("Checking controller access with macOS…").font(.system(size: 12)).foregroundStyle(.secondary)
                }
            }
        }
    }

    private var access: some View {
        VStack(spacing: 10) {
            Surface {
                title("Let Thumble be a game controller",
                      "macOS asks once before an app can create a controller. Turn on Thumble Receiver, then come back. This finishes by itself.")
                AccessibilityHint()
                HStack(spacing: 8) {
                    Button("Open System Settings") { model.enableControllerAccess() }.buttonStyle(ThumbleButton(prominent: true))
                    Button("Check again") { model.retryControllerAccess() }.buttonStyle(ThumbleButton())
                }
                note("Already on? Remove the old entry with −, then add this app again.")
            }
            RowGroup {
                GroupRow(icon: RowIcon(symbol: "1.circle"), title: "Controller access", detail: "Waiting for macOS")
                GroupRow(icon: RowIcon(symbol: "2.circle"), title: "Pair your phone", detail: "Your code appears after step 1")
            }
        }
    }

    private var unavailable: some View {
        Surface {
            HStack(alignment: .top, spacing: 10) {
                RowIcon(symbol: "exclamationmark", emphasis: .bad)
                title(model.controllerAccess == .unavailable ? "Controller unavailable" : "Receiver could not start",
                      model.controllerAccess == .unavailable
                        ? "macOS couldn't create the game controller, so nothing reaches your games. Your phone stays paired."
                        : model.statusMessage)
            }
            HStack(spacing: 8) {
                if model.controllerAccess == .unavailable {
                    Button("Try again") { model.retryControllerAccess() }.buttonStyle(ThumbleButton(prominent: true))
                }
                Button("Open Diagnostics") { model.openDiagnostics() }.buttonStyle(ThumbleButton())
            }
            note("Still failing? Copy the report from Diagnostics and send it to us.")
        }
    }

    private var pair: some View {
        VStack(spacing: 10) {
            Surface {
                VStack(spacing: 12) {
                    VStack(spacing: 3) {
                        Text("Scan with your phone").font(.system(size: 15, weight: .semibold))
                        Text("Open Thumble, tap Connect Mac, point the camera here.").font(.system(size: 12)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    .multilineTextAlignment(.center)
                    PairingQR(model: model)
                    if let left = model.expiryText {
                        VStack(spacing: 5) {
                            CountdownBar(fraction: model.expiryFraction)
                            Text("Single use · new code in \(left)").font(.system(size: 11.5)).foregroundStyle(.secondary).monospacedDigit()
                        }
                        .frame(width: 196)
                    }
                    HStack(spacing: 8) {
                        Button(copied ? "Copied" : "Copy pairing link") {
                            model.copyLink(); copied = true
                            DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { copied = false }
                        }
                        .buttonStyle(ThumbleButton()).disabled(model.invitation.isEmpty)
                        Button("New code") { model.newCode() }.buttonStyle(ThumbleButton()).disabled(model.receiver?.port ?? 0 == 0)
                    }
                }
                .frame(maxWidth: .infinity)
            }
            readinessRows
        }
    }

    private var readinessRows: some View {
        RowGroup {
            GroupRow(icon: RowIcon(symbol: "checkmark", emphasis: .accent), title: "Controller access", detail: "Allowed by macOS")
            GroupRow(icon: RowIcon(symbol: "iphone"), title: "Phone", detail: "Same Wi-Fi as this Mac · encrypted") {
                Pill(text: "Waiting", tone: .warn, dot: false)
            }
        }
    }

    /// Waiting, live, paused, sending and plan share one card around the phone link.
    private var phoneCard: some View {
        let held = connected ? HeldInput.parts(model.receiver?.held ?? .neutral) : []
        return Surface {
            LinkStrip(phoneDim: state == .waiting, live: state == .live)
            title(hero.title, hero.detail)
            if state == .plan {
                Text("Start a free trial or restore your plan in Thumble on your phone, then tap **Resume** there.")
                    .font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 9).fill(Color.thumbleAccent.opacity(0.08)))
                if let error = model.receiver?.accessError, !error.isEmpty {
                    Text(error).font(.system(size: 12)).foregroundStyle(Color.thumbleRed).fixedSize(horizontal: false, vertical: true)
                }
            }
            if connected { ControllerPreview(held: Set(held)).frame(maxWidth: .infinity) }
            stats(held: held)
            if state == .waiting {
                if model.showCodeWhileWaiting { PairingQR(model: model, size: 150).frame(maxWidth: .infinity) }
                HStack(spacing: 8) {
                    Button(model.showCodeWhileWaiting ? "Hide pairing code" : "Show pairing code") { model.showCodeWhileWaiting.toggle() }.buttonStyle(ThumbleButton())
                    Button("Forget this phone…") { model.confirmForgetPhone() }.buttonStyle(ThumbleButton())
                }
            }
        }
    }
    private var hero: (title: String, detail: String) {
        switch state {
        case .waiting: return ("Looking for your phone", "Open Thumble on your phone, on the same Wi-Fi as this Mac. It reconnects by itself, no code needed.")
        case .paused: return ("Your phone is connected", "Paused on your phone. Every button is released.")
        case .sending: return ("Your phone is connected", "Waiting for your phone to confirm the new layout. Buttons are released until then.")
        case .plan: return ("No active plan", "Every button was released and the controller is idle. Your phone stays paired.")
        default: return ("Your phone is connected", "Controls are live. Games see an Xbox controller.")
        }
    }
    private func stats(held: [String]) -> some View {
        let first: (String, String) = state == .waiting ? ("Phone", "Remembered") : ("Link", transportText)
        let second: (String, String) = state == .live ? ("Last input", lastInputText) : ("Controller", state == .sending ? "Waiting" : "Idle")
        return HStack(spacing: 1) {
            stat(first.0, first.1)
            stat(second.0, second.1)
            stat("Holding", HeldInput.summary(held))
        }
        .background(Color.hairline)
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }
    private func stat(_ key: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(key.uppercased()).font(.system(size: 10, weight: .semibold)).kerning(0.3).foregroundStyle(.secondary).lineLimit(1).fixedSize()
            Text(value).font(.system(size: 12.5, weight: .medium)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.8).truncationMode(.tail)
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(nsColor: .windowBackgroundColor))
        .accessibilityElement(children: .combine)
    }
    private var transportText: String {
        guard let transport = model.receiver?.transport else { return "—" }
        return transport.hasPrefix("UDP") ? "UDP" : "TLS"
    }
    private var lastInputText: String {
        guard let age = model.receiver?.lastInputAge else { return "—" }
        let ms = Int((age * 1000).rounded())
        return ms < 1000 ? "\(ms) ms ago" : "\(ms / 1000) s ago"
    }

    // MARK: Layout and labels

    private var controls: some View {
        RowGroup {
            GroupRow(icon: RowIcon(symbol: "gamecontroller"), title: "Layout", detail: layoutDetail) {
                Menu {
                    ForEach(model.layouts) { layout in
                        Button {
                            model.activate(layout)
                        } label: {
                            if layout.active { Label("\(layout.name) · \(layout.origin)", systemImage: "checkmark") }
                            else { Text("\(layout.name) · \(layout.origin)") }
                        }
                    }
                    if model.layouts.isEmpty { Text("No layouts yet") }
                    Divider()
                    Button("Edit layouts in Thumble…") { model.openStudio() }
                } label: {
                    Text(model.activeLayout?.name ?? (model.activationRevision == 0 ? "Phone default" : "Custom"))
                }
                .menuStyle(.button).buttonStyle(.bordered).controlSize(.small).fixedSize()
                .disabled(model.layoutBusy)
                .accessibilityLabel("Layout")
            }
            if connected {
                GroupRow(icon: RowIcon(symbol: "shield.lefthalf.filled"),
                         title: "World of Warcraft labels", detail: model.syncEnabled ? labelDetail : "Off") {
                    Toggle("Sync World of Warcraft labels", isOn: Binding(get: { model.syncEnabled }, set: { model.setSyncEnabled($0) }))
                        .toggleStyle(.switch).labelsHidden().controlSize(.small).tint(.thumbleAccent)
                }
            }
        }
    }
    private var layoutDetail: String {
        if let error = model.layoutError { return error }
        if state == .waiting { return "Sent when your phone connects" }
        if state == .sending { return "Your phone is confirming it" }
        return model.activeLayout?.origin ?? "Built in"
    }
    private var labelDetail: String {
        guard let sync = model.consolePortSync else { return "Spell names update after /reload" }
        return "\(sync.character) · \(sync.exportedAt.formatted(.relative(presentation: .named)))"
    }

    // MARK: Shortcuts and menu

    private var tiles: some View {
        HStack(spacing: 8) {
            tile("Open Thumble", "macwindow") { model.openStudio() }
            tile("Settings", "gearshape") { model.openSettings() }
            tile("Diagnostics", "waveform.path.ecg") { model.openDiagnostics() }
        }
    }
    private func tile(_ title: String, _ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 5) {
                Image(systemName: symbol).font(.system(size: 16)).foregroundStyle(Color.thumbleAccent)
                Text(title).font(.system(size: 11.5))
            }
            .frame(maxWidth: .infinity).padding(.top, 10).padding(.bottom, 9)
            .background(RoundedRectangle(cornerRadius: 10).fill(Color.cardFill))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.hairline, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var sharing: some View {
        VStack(spacing: 10) {
            Surface {
                HStack(alignment: .top, spacing: 10) {
                    RowIcon(symbol: "bubble.left")
                    title("Sharing with ChatGPT", "Ask ChatGPT to show your Thumble pairing code, then scan it in Connect Mac. Gameplay stays on your network.")
                }
                if let left = model.sharingLeft {
                    VStack(alignment: .leading, spacing: 5) {
                        CountdownBar(fraction: left.fraction, color: Color(nsColor: .labelColor))
                        Text("Sharing ends in \(left.text)").font(.system(size: 11.5)).foregroundStyle(.secondary).monospacedDigit()
                    }
                } else {
                    HStack(spacing: 8) { Spinner(); Text("Finish signing in to start sharing.").font(.system(size: 11.5)).foregroundStyle(.secondary) }
                }
                HStack(spacing: 8) {
                    Button("Stop sharing") { model.stopChatGPTPairing() }.buttonStyle(ThumbleButton())
                    Button("Show code here instead") { model.stopChatGPTPairing() }.buttonStyle(ThumbleButton())
                }
            }
            readinessRows
        }
    }

    private var menu: some View {
        VStack(spacing: 0) {
            switch state {
            case .live, .paused, .sending, .waiting:
                if FeatureFlags.chatGPTPairing {
                    MenuRow(title: "Pair through ChatGPT…") { model.pairThroughChatGPT() }
                    Divider().padding(.vertical, 4).padding(.horizontal, 8)
                }
            case .plan:
                MenuRow(title: "Disconnect and pair again") { model.forgetPhone() }
                Divider().padding(.vertical, 4).padding(.horizontal, 8)
            case .pair, .sharing, .starting, .access, .unavailable:
                if state == .pair && FeatureFlags.chatGPTPairing { MenuRow(title: "Pair through ChatGPT…") { model.pairThroughChatGPT() } }
                if state == .sharing { MenuRow(title: "Stop ChatGPT pairing") { model.stopChatGPTPairing() } }
                MenuRow(title: "Settings…", shortcut: "⌘,") { model.openSettings() }
                Divider().padding(.vertical, 4).padding(.horizontal, 8)
            }
            MenuRow(title: "Quit Thumble Receiver", shortcut: "⌘Q") { model.quit() }
        }
    }

    // MARK: Text

    private func title(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 15, weight: .semibold))
            Text(detail).font(.system(size: 12)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    private func note(_ text: String) -> some View {
        Text(text).font(.system(size: 11.5)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
}
