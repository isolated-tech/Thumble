import AppKit
import SwiftUI

/// First-run guided setup. Completion is persisted; the whole tour can be deferred.
@MainActor final class SetupTourState: ObservableObject {
    nonisolated static let completedKey = "receiverSetupTourCompleted"
    static var completed: Bool { UserDefaults.standard.bool(forKey: completedKey) }
    @Published var step = 0
    @Published var openAtLogin = false
    var onClose: () -> Void = {}
    func finish() { UserDefaults.standard.set(true, forKey: Self.completedKey); onClose() }
}

/// Three lights across the top: Controller, Phone, Play. Each light turns green from
/// detected state (controller access, a connected phone), never a self-reported checkbox,
/// and a step moves on by itself once its light turns green.
struct SetupTourView: View {
    @ObservedObject var model: ReceiverUIModel
    @ObservedObject var tour: SetupTourState
    @State private var didPickStart = false

    private enum Step: Int, CaseIterable { case access, pair, play }

    private var accessDone: Bool { model.controllerAccess == .ready }
    private var phoneDone: Bool { model.receiver?.connected == true }
    private var current: Step { Step(rawValue: min(max(tour.step, 0), 2)) ?? .access }

    var body: some View {
        VStack(spacing: 0) {
            Text("Set up Thumble").font(.system(size: 13, weight: .semibold)).frame(height: 28).padding(.top, 6)
            lights.padding(.top, 6)
            Group {
                switch current {
                case .access: accessDetail
                case .pair: pairDetail
                case .play: playDetail
                }
            }
            .padding(.horizontal, 56).padding(.vertical, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            controls.padding(.horizontal, 20).padding(.vertical, 14)
        }
        .frame(width: 760, height: 500)
        .onChange(of: accessDone) { _, ready in if current == .access && ready { advance(after: 0.6) } }
        .onChange(of: phoneDone) { _, connected in if current == .pair && connected { advance(after: 0.9) } }
        .onAppear {
            tour.openAtLogin = model.loginItemSupported ? (model.opensAtLogin || !UserDefaults.standard.bool(forKey: SetupTourState.completedKey)) : false
            model.reloadLayouts()
            guard !didPickStart else { return }
            didPickStart = true
            // Start at the first step that still needs the person.
            tour.step = !accessDone ? 0 : !phoneDone ? 1 : 2
        }
    }

    private func go(_ step: Int) { withAnimation(.easeInOut(duration: 0.2)) { tour.step = step } }
    private func advance(after delay: Double) {
        let from = tour.step
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            if tour.step == from { withAnimation(.easeInOut(duration: 0.25)) { tour.step = from + 1 } }
        }
    }

    // MARK: Lights

    private var lights: some View {
        let done = [accessDone, phoneDone, current == .play && accessDone && phoneDone]
        let names = ["Controller", "Phone", "Play"]
        let status = [accessStatus, phoneStatus, done[2] ? "All set" : "Last step"]
        return HStack(alignment: .top, spacing: 0) {
            ForEach(0..<3, id: \.self) { i in
                Button { go(i) } label: {
                    VStack(spacing: 6) {
                        ZStack {
                            Circle().fill(done[i] ? Color.thumbleAccent : i == tour.step ? Color.thumbleAccent : Color.primary.opacity(0.1))
                            if done[i] { Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(.white) }
                            else { Text("\(i + 1)").font(.system(size: 13, weight: .bold)).foregroundStyle(i == tour.step ? Color.white : Color.secondary) }
                        }
                        .frame(width: 34, height: 34)
                        .overlay(Circle().stroke(Color.thumbleAccent.opacity(i == tour.step ? 0.18 : 0), lineWidth: 4).padding(-4))
                        Text(names[i]).font(.system(size: 12, weight: i == tour.step ? .semibold : .regular))
                        Text(status[i]).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                    }
                    .frame(width: 120)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(names[i]), \(status[i])\(i == tour.step ? ", current step" : "")")
                if i < 2 {
                    Rectangle().fill(done[i] ? Color.thumbleAccent : Color.primary.opacity(0.12)).frame(width: 70, height: 2).padding(.top, 17)
                }
            }
        }
        .animation(.easeInOut(duration: 0.25), value: done)
    }
    private var accessStatus: String {
        switch model.controllerAccess {
        case .ready: return "Allowed"
        case .starting: return "Checking…"
        case .needsPermission: return "Needs your OK"
        case .unavailable, .failed: return "Needs attention"
        }
    }
    private var phoneStatus: String {
        if phoneDone { return "Connected" }
        if model.receiver?.rememberedPhone == true { return "Waiting for phone" }
        return accessDone ? "Waiting for scan" : "Not paired"
    }

    // MARK: Steps

    private var accessDetail: some View {
        HStack(alignment: .center, spacing: 32) {
            VStack(alignment: .leading, spacing: 14) {
                Text(accessDone ? "Thumble can be a controller" : "Let Thumble act as a game controller").font(.system(size: 22, weight: .semibold))
                Text("Your phone becomes an Xbox controller that games already understand. macOS asks you to allow that once.")
                    .font(.system(size: 13)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                if model.controllerAccess == .starting {
                    HStack(spacing: 8) { Spinner(); Text("Checking with macOS…").foregroundStyle(.secondary) }
                } else if !accessDone {
                    VStack(alignment: .leading, spacing: 8) {
                        Instruction(n: 1, text: "Click **Open System Settings**.")
                        Instruction(n: 2, text: "Turn on **Thumble Receiver**.")
                        Instruction(n: 3, text: "Come back. This step finishes by itself.")
                    }
                    HStack(spacing: 8) {
                        Button("Open System Settings") { model.enableControllerAccess() }.buttonStyle(ThumbleButton(prominent: true, large: true))
                        Button("Check again") { model.retryControllerAccess() }.buttonStyle(ThumbleButton(large: true))
                    }
                    if model.controllerAccess != .needsPermission {
                        Text(model.statusMessage).font(.system(size: 11)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            AccessibilityHint(on: accessDone).frame(width: 230)
        }
    }

    private var pairDetail: some View {
        HStack(alignment: .center, spacing: 32) {
            VStack(alignment: .leading, spacing: 14) {
                Text(phoneDone ? "Your phone is connected" : "Scan with your phone").font(.system(size: 22, weight: .semibold))
                Text(phoneDone ? "It reconnects by itself whenever both are on the same Wi-Fi."
                               : "Keep your phone on the same Wi-Fi as this Mac. Everything stays on your network.")
                    .font(.system(size: 13)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 8) {
                    Instruction(n: 1, text: "Open **Thumble** on your phone.")
                    Instruction(n: 2, text: "Tap **Connect Mac**.")
                    Instruction(n: 3, text: "Point the camera at this code.")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            ZStack {
                if !accessDone && !phoneDone {
                    // The receiver only listens once macOS allows the controller, so no code exists yet.
                    VStack(spacing: 10) {
                        Text("Your pairing code appears once controller access is allowed.").font(.system(size: 12)).multilineTextAlignment(.center)
                        Button("Go to step 1") { go(0) }.buttonStyle(ThumbleButton())
                    }
                    .padding(16).frame(width: 200, height: 200)
                    .background(RoundedRectangle(cornerRadius: 14).fill(Color.primary.opacity(0.05)))
                } else {
                    PairingQR(model: model, size: 176).opacity(phoneDone ? 0.08 : 1)
                    if phoneDone {
                        VStack(spacing: 8) {
                            Circle().fill(Color.thumbleAccent).frame(width: 52, height: 52)
                                .overlay(Image(systemName: "checkmark").font(.system(size: 22, weight: .bold)).foregroundStyle(.white))
                            Text("Connected").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.thumbleAccent)
                        }
                        .transition(.opacity.combined(with: .scale(scale: 0.96)))
                    }
                }
            }
        }
    }

    private var playDetail: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Ready to play").font(.system(size: 22, weight: .semibold))
                Text("Open any game that supports a controller. Thumble lives in the menu bar from now on.")
                    .font(.system(size: 13)).foregroundStyle(.secondary)
            }
            RowGroup {
                if model.loginItemSupported {
                    GroupRow(title: "Open at login", detail: "So your phone can always find this Mac") {
                        Toggle("Open at login", isOn: $tour.openAtLogin).toggleStyle(.switch).labelsHidden().controlSize(.small).tint(.thumbleAccent)
                    }
                }
                GroupRow(title: "World of Warcraft labels",
                         detail: model.consolePortSync.map { "Synced from \($0.character)" } ?? "Optional · shows spell names on your phone with ConsolePort") {
                    Button("Set up…") { model.chooseWoWFolder() }.buttonStyle(ThumbleButton())
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Controls

    private var controls: some View {
        HStack(spacing: 10) {
            Button("Set up later") { tour.finish() }.buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(.secondary)
            Spacer()
            if current != .access { Button("Back") { go(tour.step - 1) }.buttonStyle(ThumbleButton(large: true)) }
            switch current {
            case .access:
                Button(accessDone ? "Continue" : "Skip for now") { go(1) }
                    .buttonStyle(ThumbleButton(prominent: accessDone, large: true)).keyboardShortcut(accessDone ? .defaultAction : nil)
            case .pair:
                Button(phoneDone ? "Continue" : "Skip for now") { go(2) }
                    .buttonStyle(ThumbleButton(prominent: phoneDone, large: true)).keyboardShortcut(phoneDone ? .defaultAction : nil)
            case .play:
                Button("Done") {
                    if model.loginItemSupported && tour.openAtLogin != model.opensAtLogin { model.setOpensAtLogin(tour.openAtLogin) }
                    tour.finish()
                    // Point at where Thumble lives from now on.
                    model.showPopover()
                }
                .buttonStyle(ThumbleButton(prominent: true, large: true)).keyboardShortcut(.defaultAction)
            }
        }
    }
}

// MARK: Pieces

private struct Instruction: View {
    let n: Int
    let text: LocalizedStringKey
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("\(n)").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
                .frame(width: 18, height: 18).background(Circle().fill(Color.primary.opacity(0.08)))
            Text(text).font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
        }
    }
}

