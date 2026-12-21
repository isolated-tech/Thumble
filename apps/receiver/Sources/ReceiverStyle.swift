import AppKit
import SwiftUI

// Shared pieces of the receiver's Native style: the popover, setup and Settings all
// draw from these so a card, a row or a pill looks the same everywhere.

extension Color {
    static let thumbleAccent = Color(red: 10 / 255, green: 100 / 255, blue: 216 / 255)
    /// Light values come from the design; dark mode falls back to the system palette.
    static let thumbleRed = Color(light: NSColor(red: 0.77, green: 0.15, blue: 0.11, alpha: 1), dark: .systemRed)
    static let cardFill = Color(nsColor: .controlBackgroundColor)
    static let hairline = Color.primary.opacity(0.1)

    init(light: NSColor, dark: NSColor) {
        self.init(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light })
    }
}

enum Tone { case ok, warn, bad, mute
    var color: Color {
        switch self {
        // Three colours across the app: greys, the blue accent (good/live), red (problems).
        case .ok: return .thumbleAccent
        case .warn: return .secondary
        case .bad: return .thumbleRed
        case .mute: return .secondary
        }
    }
}

/// Small rounded label with a state dot, e.g. "● Live".
struct Pill: View {
    let text: String
    let tone: Tone
    var dot = true
    var body: some View {
        HStack(spacing: 5) {
            if dot { Circle().fill(tone.color).frame(width: 6, height: 6) }
            Text(text)
        }
        .font(.system(size: 11, weight: .semibold))
        .padding(.horizontal, 8).padding(.vertical, 2)
        .foregroundStyle(tone.color)
        .background(Capsule().fill(tone == .mute ? Color.primary.opacity(0.06) : tone.color.opacity(0.12)))
        .fixedSize()
    }
}

/// The Thumble app mark: a white controller outline on the accent square.
struct AppMark: View {
    var size: CGFloat = 22
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.27).fill(Color.thumbleAccent)
            .frame(width: size, height: size)
            .overlay(Image(systemName: "gamecontroller").font(.system(size: size * 0.46, weight: .semibold)).foregroundStyle(.white))
            .accessibilityHidden(true)
    }
}

/// White rounded surface with a hairline edge.
struct Surface<Content: View>: View {
    var padding: CGFloat = 14
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 12) { content }
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 11).fill(Color.cardFill))
            .overlay(RoundedRectangle(cornerRadius: 11).strokeBorder(Color.hairline, lineWidth: 0.5))
    }
}

/// A grouped list of rows (`RowGroup { GroupRow… }`), separated by hairlines.
struct RowGroup<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        VStack(spacing: 0) {
            Group(subviews: content) { rows in
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    if index > 0 { Divider().padding(.leading, 12) }
                    row
                }
            }
        }
        .background(RoundedRectangle(cornerRadius: 11).fill(Color.cardFill))
        .overlay(RoundedRectangle(cornerRadius: 11).strokeBorder(Color.hairline, lineWidth: 0.5))
        .clipShape(RoundedRectangle(cornerRadius: 11))
    }
}

/// Colored rounded-square icon used at the start of a row.
/// Icon tile. Neutral by default; blue for the active item, red for a problem.
struct RowIcon: View {
    enum Emphasis { case neutral, accent, bad }
    let symbol: String
    var emphasis: Emphasis = .neutral
    var size: CGFloat = 26
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.27)
            .fill(emphasis == .accent ? Color.thumbleAccent : emphasis == .bad ? Color.thumbleRed : Color.primary.opacity(0.09))
            .frame(width: size, height: size)
            .overlay(Image(systemName: symbol).font(.system(size: size * 0.48, weight: .semibold))
                .foregroundStyle(emphasis == .neutral ? Color.secondary : Color.white))
            .accessibilityHidden(true)
    }
}

struct GroupRow<Accessory: View>: View {
    var icon: RowIcon?
    let title: String
    var detail: String?
    @ViewBuilder var accessory: Accessory
    var body: some View {
        HStack(spacing: 10) {
            if let icon { icon }
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.system(size: 13, weight: .medium))
                if let detail, !detail.isEmpty {
                    Text(detail).font(.system(size: 11.5)).foregroundStyle(.secondary).lineLimit(2).truncationMode(.middle)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            accessory.layoutPriority(1)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
    }
}
extension GroupRow where Accessory == EmptyView {
    init(icon: RowIcon? = nil, title: String, detail: String? = nil) { self.init(icon: icon, title: title, detail: detail) { EmptyView() } }
}

/// Value text on the trailing side of a row.
struct RowValue: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).font(.system(size: 12.5)).foregroundStyle(.secondary).monospacedDigit().lineLimit(1).truncationMode(.middle).frame(maxWidth: 240, alignment: .trailing) }
}

/// Neutral rounded button. `prominent` is the single accent action in a view.
struct ThumbleButton: ButtonStyle {
    var prominent = false
    var large = false
    var destructive = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: large ? 13 : 12.5, weight: prominent ? .semibold : .regular))
            .foregroundStyle(prominent ? Color.white : destructive ? Color.thumbleRed : Color.primary)
            .padding(.horizontal, large ? 16 : 12).frame(height: large ? 32 : 28)
            .background(RoundedRectangle(cornerRadius: 7).fill(prominent ? Color.thumbleAccent : Color.primary.opacity(configuration.isPressed ? 0.14 : 0.075)))
            .opacity(enabled ? (configuration.isPressed && prominent ? 0.8 : 1) : 0.45)
            .contentShape(Rectangle())
    }
}

/// Menu-style footer row with hover highlight, matching NSMenu metrics.
struct MenuRow: View {
    let title: String
    var shortcut: String?
    let action: () -> Void
    @State private var hovering = false
    var body: some View {
        Button(action: action) {
            HStack {
                Text(title)
                Spacer()
                if let shortcut { Text(shortcut).foregroundStyle(hovering ? Color.white.opacity(0.85) : .secondary) }
            }
            .font(.system(size: 13))
            .padding(.horizontal, 8).padding(.vertical, 4)
            .foregroundStyle(hovering ? Color.white : Color.primary)
            .background(RoundedRectangle(cornerRadius: 6).fill(hovering ? Color.thumbleAccent : Color.clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// Indeterminate spinner sized for a card. Static when Reduce Motion is on.
struct Spinner: View {
    var body: some View { ProgressView().controlSize(.small) }
}

/// The macOS privacy row the person is asked to switch on.
struct AccessibilityHint: View {
    var on = true
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Privacy & Security › Accessibility").font(.system(size: 10.5)).foregroundStyle(.secondary)
            HStack(spacing: 8) {
                AppMark(size: 20)
                Text("Thumble Receiver").font(.system(size: 12.5))
                Spacer()
                Capsule().fill(on ? Color.thumbleAccent : Color.primary.opacity(0.18)).frame(width: 30, height: 18)
                    .overlay(Circle().fill(.white).padding(2).shadow(radius: 0.5), alignment: on ? .trailing : .leading)
            }
            .padding(.horizontal, 9).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: 7).fill(Color.cardFill))
            .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Color.thumbleAccent, lineWidth: 2))
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 9).fill(Color.primary.opacity(0.05)))
        .accessibilityHidden(true)
    }
}

/// A short progress bar for countdowns (pairing code).
struct CountdownBar: View {
    let fraction: Double
    var color: Color = .thumbleAccent
    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.08))
                Capsule().fill(color).frame(width: geo.size.width * min(1, max(0, fraction)))
            }
        }
        .frame(height: 4)
        .accessibilityHidden(true)
    }
}

// MARK: Live input preview

/// Names for the buttons in `PadState.buttons`, in the phone's bit order
/// (packages/controller BUTTONS).
enum HeldInput {
    static let bits = ["a", "b", "x", "y", "lb", "rb", "back", "start", "ls", "rs", "up", "down", "left", "right", "guide"]
    static let names = ["a": "A", "b": "B", "x": "X", "y": "Y", "lb": "LB", "rb": "RB", "lt": "LT", "rt": "RT",
                        "ls": "L stick", "rs": "R stick", "dp": "D-pad", "back": "View", "start": "Menu", "guide": "Guide"]
    /// Parts of the controller drawing that are active, in reading order.
    static func parts(_ state: PadState) -> [String] {
        var held = Set(bits.enumerated().filter { state.buttons & (1 << $0.offset) != 0 }.map(\.element))
        if held.contains("up") || held.contains("down") || held.contains("left") || held.contains("right") { held.insert("dp") }
        if abs(state.lx) > 0.2 || abs(state.ly) > 0.2 { held.insert("ls") }
        if abs(state.rx) > 0.2 || abs(state.ry) > 0.2 { held.insert("rs") }
        if state.lt > 0.1 { held.insert("lt") }
        if state.rt > 0.1 { held.insert("rt") }
        return ["lt", "lb", "ls", "dp", "back", "guide", "start", "rs", "y", "x", "b", "a", "rb", "rt"].filter(held.contains)
    }
    static func summary(_ parts: [String]) -> String {
        parts.isEmpty ? "Nothing" : parts.compactMap { names[$0] }.joined(separator: " + ")
    }
}

/// Xbox-style outline that lights whatever the virtual controller is holding.
struct ControllerPreview: View {
    let held: Set<String>
    var body: some View {
        Canvas { context, size in
            let scale = min(size.width / 220, size.height / 128)
            context.translateBy(x: (size.width - 220 * scale) / 2, y: (size.height - 128 * scale) / 2)
            context.scaleBy(x: scale, y: scale)
            let line = GraphicsContext.Shading.color(Color.secondary.opacity(0.55))
            let idle = GraphicsContext.Shading.color(Color.cardFill)
            let on = GraphicsContext.Shading.color(Color.thumbleAccent)
            func shape(_ path: Path, _ part: String?, width: CGFloat = 1) {
                context.fill(path, with: part.map { held.contains($0) ? on : idle } ?? idle)
                context.stroke(path, with: line, lineWidth: width)
            }
            shape(Path(roundedRect: CGRect(x: 40, y: 8, width: 34, height: 11), cornerRadius: 5), "lt")
            shape(Path(roundedRect: CGRect(x: 146, y: 8, width: 34, height: 11), cornerRadius: 5), "rt")
            shape(Path(roundedRect: CGRect(x: 44, y: 21, width: 40, height: 7), cornerRadius: 3.5), "lb")
            shape(Path(roundedRect: CGRect(x: 136, y: 21, width: 40, height: 7), cornerRadius: 3.5), "rb")
            var body = Path()
            body.move(to: CGPoint(x: 62, y: 28)); body.addLine(to: CGPoint(x: 158, y: 28))
            body.addCurve(to: CGPoint(x: 195, y: 56), control1: CGPoint(x: 178, y: 28), control2: CGPoint(x: 190, y: 38))
            body.addLine(to: CGPoint(x: 207, y: 100))
            body.addCurve(to: CGPoint(x: 181, y: 114), control1: CGPoint(x: 211, y: 116), control2: CGPoint(x: 192, y: 126))
            body.addLine(to: CGPoint(x: 162, y: 94)); body.addLine(to: CGPoint(x: 58, y: 94)); body.addLine(to: CGPoint(x: 39, y: 114))
            body.addCurve(to: CGPoint(x: 13, y: 100), control1: CGPoint(x: 28, y: 126), control2: CGPoint(x: 9, y: 116))
            body.addLine(to: CGPoint(x: 25, y: 56))
            body.addCurve(to: CGPoint(x: 62, y: 28), control1: CGPoint(x: 30, y: 38), control2: CGPoint(x: 42, y: 28))
            body.closeSubpath()
            context.fill(body, with: .color(Color.primary.opacity(0.04)))
            context.stroke(body, with: line, lineWidth: 1.5)
            func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> Path { Path(ellipseIn: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)) }
            shape(circle(62, 56, 13), "ls", width: 1.5); context.stroke(circle(62, 56, 6), with: line)
            shape(circle(132, 84, 13), "rs", width: 1.5); context.stroke(circle(132, 84, 6), with: line)
            var pad = Path(roundedRect: CGRect(x: 82, y: 72, width: 12, height: 24), cornerRadius: 2)
            pad.addRoundedRect(in: CGRect(x: 76, y: 78, width: 24, height: 12), cornerSize: CGSize(width: 2, height: 2))
            context.fill(pad, with: held.contains("dp") ? on : idle); context.stroke(pad, with: line)
            shape(circle(100, 54, 3.5), "back"); shape(circle(120, 54, 3.5), "start"); shape(circle(110, 42, 4), "guide")
            shape(circle(158, 44, 6.5), "y"); shape(circle(146, 56, 6.5), "x"); shape(circle(170, 56, 6.5), "b"); shape(circle(158, 68, 6.5), "a")
        }
        .frame(width: 220, height: 122)
        .accessibilityElement()
        .accessibilityLabel(held.isEmpty ? "Live input preview: nothing held" : "Live input preview: holding \(HeldInput.summary(Array(held)))")
    }
}

/// Phone ↔ Mac link with a running dot while input is live.
struct LinkStrip: View {
    var phoneDim = false
    var live = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        HStack(spacing: 10) {
            device("iphone").opacity(phoneDim ? 0.5 : 1)
            TimelineView(.animation(minimumInterval: 1 / 30, paused: !live || reduceMotion)) { timeline in
                GeometryReader { geo in
                    let phase = timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.4) / 1.4
                    ZStack(alignment: .leading) {
                        Path { p in p.move(to: CGPoint(x: 0, y: 1)); p.addLine(to: CGPoint(x: geo.size.width, y: 1)) }
                            .stroke(live ? Color.thumbleAccent : Color.secondary.opacity(0.45), style: StrokeStyle(lineWidth: 2, dash: [4, 4]))
                        if live {
                            Circle().fill(Color.thumbleAccent).frame(width: 8, height: 8)
                                .offset(x: reduceMotion ? geo.size.width / 2 - 4 : (geo.size.width - 8) * phase, y: -3)
                        }
                    }
                }
                .frame(height: 2)
            }
            device("laptopcomputer")
        }
        .accessibilityHidden(true)
    }
    private func device(_ symbol: String) -> some View {
        RoundedRectangle(cornerRadius: 10).fill(Color.primary.opacity(0.05)).frame(width: 38, height: 38)
            .overlay(Image(systemName: symbol).font(.system(size: 17)).foregroundStyle(.primary))
    }
}

// MARK: Pairing code

struct PairingQR: View {
    @ObservedObject var model: ReceiverUIModel
    var size: CGFloat = 176
    var body: some View {
        Group {
            if let image = model.qrImage {
                Image(nsImage: image).interpolation(.none).resizable().scaledToFit()
            } else {
                Color.primary.opacity(0.06).overlay(ProgressView().controlSize(.small))
            }
        }
        .frame(width: size, height: size)
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.white))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.black.opacity(0.1)))
        .accessibilityLabel("Pairing QR code")
    }
}
