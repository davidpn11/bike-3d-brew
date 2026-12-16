import SwiftUI

/// What the corner guide shows for one step: the move on a side or top-down bike, the part, a two-line caption.
/// Points are in a unit square, y down.
struct CornerGuide: Equatable {
    enum Move: Equatable {
        /// Top-down: a dot walks the horseshoe around the front, or the arc behind the rear wheel.
        case horseshoe, behind
        /// Side view: the phone at a height, tilted (degrees, positive = top toward the bike, looking down), aimed at a point.
        case pass(height: Double, tilt: Double, target: CGPoint)
        /// Side view: the phone half a metre from the part visits a plus, a ring filling at each stop.
        case plus
    }

    let move: Move
    var parts: [CGPoint] = []
    let caption: String
    /// VoiceOver reads the step's full instruction.
    let label: String

    static let loop = 2.4

    static let rearHub = CGPoint(x: 0.27, y: 0.68)
    static let frontHub = CGPoint(x: 0.77, y: 0.68)
    static let bottomBracket = CGPoint(x: 0.5, y: 0.7)
    static let saddle = CGPoint(x: 0.44, y: 0.37)
    static let topTube = CGPoint(x: 0.57, y: 0.4)

    private static let partPoints: [String: [CGPoint]] = [
        "derailleur": [CGPoint(x: 0.27, y: 0.74)],
        "crankset": [bottomBracket],
        "cockpit": [CGPoint(x: 0.69, y: 0.34)],
        "fork-crown": [CGPoint(x: 0.72, y: 0.48)],
        "front-hub": [frontHub],
        "front-brake": [CGPoint(x: 0.77, y: 0.66)],
        "rear-brake": [CGPoint(x: 0.27, y: 0.66)],
        "rear-hub": [rearHub],
    ]

    static func step(_ stage: CaptureGuide.Stage) -> CornerGuide? {
        switch stage {
        case .setup:
            return CornerGuide(move: .horseshoe, caption: "Around the front\nRear wheel to rear",
                               label: "Setup. Each pass starts beside the rear wheel, goes around the front and ends beside the rear wheel on the other side.")
        case .review:
            return nil
        case .segment(let item):
            let label = "\(item.title). \(item.detail)"
            switch item.id {
            case "orbit-hub": return CornerGuide(move: .pass(height: 0.68, tilt: 0, target: rearHub), caption: "Hub height\nLevel · step, stop", label: label)
            case "orbit-saddle": return CornerGuide(move: .pass(height: 0.37, tilt: 0, target: saddle), caption: "Saddle height\nLevel · step, stop", label: label)
            case "orbit-top": return CornerGuide(move: .pass(height: 0.12, tilt: 35, target: topTube), caption: "Above your head\nTilt it down", label: label)
            case "pass-low": return CornerGuide(move: .pass(height: 0.84, tilt: -25, target: bottomBracket), caption: "Knee height\nUpright, top to you", label: label)
            case "pass-rear": return CornerGuide(move: .behind, caption: "Behind the bike\nIf the stand allows", label: label)
            default:
                guard let parts = partPoints[item.id] else { return nil }
                return CornerGuide(move: .plus, parts: parts, caption: "\(item.title)\nHold until the tap, then 10 cm", label: "\(label) \(CaptureGuide.closeUpMethod)")
            }
        }
    }
}

/// The current move as a short line-drawn loop, top left; expanded for each segment's intro. Loops 3 times, then holds its key
/// frame; a tap replays it. Under Reduce Motion it's a still.
struct CornerGuideView: View {
    let guide: CornerGuide
    var expanded = false
    /// A new non-nil value (a cue about the move) replays the loop.
    var replay: String?
    var onTap: () -> Void = {}

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var start = Date.now
    @State private var holding = false

    var body: some View {
        let side: CGFloat = expanded ? 280 : typeSize.isAccessibilitySize ? 160 : 112
        let still = holding || reduceMotion
        VStack(spacing: 4) {
            // Paused, the timeline stops redrawing.
            TimelineView(.animation(minimumInterval: 1.0 / 30, paused: still)) { context in
                let time = still ? nil : context.date.timeIntervalSince(start).truncatingRemainder(dividingBy: CornerGuide.loop)
                Canvas { context, size in GuideDrawing(guide: guide, size: size.width, time: time).draw(in: &context) }
            }
            // On a short screen the expanded drawing gives way to the intro card; the caption keeps its two lines.
            .aspectRatio(1, contentMode: .fit)
            .frame(idealWidth: side, maxWidth: side, idealHeight: side, maxHeight: side)
            Text(guide.caption)
                .font(expanded ? .callout.weight(.semibold) : .caption.weight(.semibold))
                .lineLimit(2)
                .minimumScaleFactor(0.8)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(idealWidth: side, maxWidth: side)
        .padding(8)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        .contentShape(Rectangle())
        .onTapGesture(perform: tapped)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(guide.label)
        .accessibilityHint(expanded ? "Double-tap to start saving now" : "Double-tap to replay")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { tapped() }
        .onChange(of: guide) { replayLoop() }
        .onChange(of: replay) { _, cue in if cue != nil { replayLoop() } }
        .task(id: start) {
            try? await Task.sleep(for: .seconds(3 * CornerGuide.loop))
            if !Task.isCancelled { holding = true }
        }
    }

    private func tapped() {
        replayLoop()
        onTap()
    }

    private func replayLoop() {
        start = .now
        holding = false
    }
}

/// Draws one frame of a guide. `time` is seconds into the loop; nil draws the key frame.
private struct GuideDrawing {
    let guide: CornerGuide
    let size: CGFloat
    let time: Double?

    private var line: CGFloat { max(1.2, size * 0.014) }
    private let ink = GraphicsContext.Shading.color(.primary)
    private let accent = GraphicsContext.Shading.color(.orange)

    func draw(in context: inout GraphicsContext) {
        switch guide.move {
        case .horseshoe: drawTopDown(&context, path: horseshoe, steps: 6)
        case .behind: drawTopDown(&context, path: behind, steps: 4)
        case .pass(let height, let tilt, let target): drawPass(&context, height: height, tilt: tilt, target: target)
        case .plus: drawPlus(&context)
        }
    }

    private func p(_ point: CGPoint) -> CGPoint { CGPoint(x: point.x * size, y: point.y * size) }
    private func p(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x * size, y: y * size) }
    private func stroke(_ path: Path, _ context: inout GraphicsContext, shading: GraphicsContext.Shading? = nil, width: CGFloat? = nil, dash: [CGFloat] = []) {
        context.stroke(path, with: shading ?? ink, style: StrokeStyle(lineWidth: width ?? line, lineCap: .round, lineJoin: .round, dash: dash))
    }

    private func circle(_ center: CGPoint, _ radius: Double) -> Path {
        Path(ellipseIn: CGRect(x: center.x - radius * size, y: center.y - radius * size, width: 2 * radius * size, height: 2 * radius * size))
    }

    private func ease(_ x: Double) -> Double { x * x * (3 - 2 * x) }

    // MARK: Side view

    private func drawSideBike(_ context: inout GraphicsContext) {
        let rear = p(CornerGuide.rearHub), front = p(CornerGuide.frontHub), bb = p(CornerGuide.bottomBracket)
        let seat = p(0.44, 0.4), head = p(0.7, 0.4), headLow = p(0.72, 0.48)
        var bike = circle(rear, 0.16)
        bike.addPath(circle(front, 0.16))
        bike.addLines([rear, bb, seat, rear])
        bike.addLines([seat, head, headLow, bb])
        bike.addLines([headLow, front])
        bike.addLines([p(0.38, 0.37), p(0.49, 0.37)])
        bike.addLines([seat, p(0.435, 0.37)])
        bike.addLines([head, p(0.68, 0.33), p(0.73, 0.33)])
        bike.addPath(circle(bb, 0.035))
        stroke(bike, &context)
        // The part also gets a thicker stroke, so it doesn't rely on colour alone.
        for part in guide.parts { stroke(circle(p(part), 0.065), &context, shading: accent, width: line * 2.4) }
    }

    private func drawPhone(_ context: inout GraphicsContext, at center: CGPoint, tilt: Double) {
        var phone = context
        phone.translateBy(x: center.x, y: center.y)
        phone.rotate(by: .degrees(tilt))
        phone.fill(Path(roundedRect: CGRect(x: -0.03 * size, y: -0.055 * size, width: 0.06 * size, height: 0.11 * size), cornerRadius: 0.012 * size), with: accent)
        // The lens near the top, so a phone held the wrong way up reads as one.
        phone.fill(circle(CGPoint(x: 0, y: -0.035 * size), 0.009), with: .color(.white))
    }

    private func drawPass(_ context: inout GraphicsContext, height: Double, tilt: Double, target: CGPoint) {
        drawSideBike(&context)
        // Step for 0.8 s, then stop; the tap pulses at 1.0-1.6 s.
        let x = time.map { 0.04 + 0.06 * ease(min(1, $0 / 0.8)) } ?? 0.1
        let phone = p(x, height)
        if time.map({ $0 >= 0.8 }) ?? true {
            stroke(Path { $0.addLines([phone, p(target)]) }, &context, shading: accent, dash: [line * 2, line * 2])
        }
        if tilt > 0 { stroke(circle(p(x, height + 0.13), 0.035), &context) }
        drawPhone(&context, at: phone, tilt: tilt)
        if let time, time >= 1.0, time < 1.6 {
            let progress = (time - 1.0) / 0.6
            var pulse = context
            pulse.opacity = 1 - progress
            stroke(circle(phone, 0.07 + 0.05 * progress), &pulse, shading: accent)
        }
        if tilt < 0 {
            // Not upside down: a small crossed-out phone held the wrong way.
            let corner = p(0.9, 0.12)
            drawPhone(&context, at: corner, tilt: 180)
            var cross = Path()
            cross.addLines([p(0.85, 0.06), p(0.95, 0.18)])
            cross.addLines([p(0.95, 0.06), p(0.85, 0.18)])
            stroke(cross, &context, width: line * 1.6)
        }
    }

    private func drawPlus(_ context: inout GraphicsContext) {
        drawSideBike(&context)
        guard let part = guide.parts.first else { return }
        let base = CGPoint(x: min(0.9, max(0.1, part.x - 0.17)), y: min(0.9, max(0.1, part.y - 0.15)))
        let stops = [CGPoint(x: 0, y: 0), CGPoint(x: -0.05, y: 0), CGPoint(x: 0.05, y: 0), CGPoint(x: 0, y: -0.05), CGPoint(x: 0, y: 0.05)]
        let slot = CornerGuide.loop / Double(stops.count)
        var offset = stops[0], ring = 1.0
        if let time {
            // Each stop: 0.12 s to move there, then the ring fills while the phone holds.
            let index = min(stops.count - 1, Int(time / slot))
            let local = time - Double(index) * slot
            let from = stops[index == 0 ? stops.count - 1 : index - 1], to = stops[index]
            let move = ease(min(1, local / 0.12))
            offset = CGPoint(x: from.x + (to.x - from.x) * move, y: from.y + (to.y - from.y) * move)
            ring = max(0, (local - 0.12) / (slot - 0.12))
        } else {
            // The still shows the plus as four short marks around the phone.
            var marks = Path()
            for stop in stops.dropFirst() {
                marks.addLines([p(base.x + stop.x * 1.6, base.y + stop.y * 1.6), p(base.x + stop.x * 2, base.y + stop.y * 2)])
            }
            stroke(marks, &context, shading: accent)
        }
        let phone = p(base.x + offset.x, base.y + offset.y)
        stroke(Path { $0.addLines([phone, p(part)]) }, &context, shading: accent, dash: [line * 2, line * 2])
        drawPhone(&context, at: phone, tilt: 0)
        stroke(circle(phone, 0.075).trimmedPath(from: 0, to: ring), &context, shading: accent, width: line * 1.4)
    }

    // MARK: Top-down

    private func drawTopDown(_ context: inout GraphicsContext, path: (Double) -> CGPoint, steps: Int) {
        var bike = Path()
        bike.addLines([p(0.5, 0.32), p(0.5, 0.7)])
        bike.addLines([p(0.42, 0.3), p(0.58, 0.3)])
        stroke(bike, &context)
        var wheels = Path()
        wheels.addLines([p(0.5, 0.14), p(0.5, 0.36)])
        wheels.addLines([p(0.5, 0.66), p(0.5, 0.88)])
        stroke(wheels, &context, width: line * 2.6)

        var route = Path()
        route.move(to: p(path(0)))
        for index in 1...48 { route.addLine(to: p(path(Double(index) / 48))) }
        stroke(route, &context, shading: accent, dash: [line * 1.5, line * 2.5])
        // An arrowhead at the end gives the direction, also in the still.
        let end = p(path(1)), before = p(path(0.97))
        let angle = atan2(end.y - before.y, end.x - before.x)
        var head = Path()
        for side in [-1.0, 1.0] {
            head.addLines([end, CGPoint(x: end.x - cos(angle + side * 0.5) * 0.05 * size, y: end.y - sin(angle + side * 0.5) * 0.05 * size)])
        }
        stroke(head, &context, shading: accent)

        // Step and stop: each step moves for 60% of its slot, then pulses.
        var fraction = 0.0
        if let time {
            let slot = CornerGuide.loop / Double(steps)
            let index = min(steps - 1, Int(time / slot))
            let local = (time - Double(index) * slot) / slot
            fraction = (Double(index) + ease(min(1, local / 0.6))) / Double(steps)
            if local > 0.6 {
                var pulse = context
                pulse.opacity = 1 - (local - 0.6) / 0.4
                stroke(circle(p(path(fraction)), 0.03 + 0.04 * (local - 0.6) / 0.4), &pulse, shading: accent)
            }
        }
        context.fill(circle(p(path(fraction)), 0.028), with: accent)
    }

    /// Beside the rear wheel, up one side, around the front, down the other side.
    private func horseshoe(_ fraction: Double) -> CGPoint {
        let straight = 0.5, arc = Double.pi * 0.3
        var distance = fraction * (2 * straight + arc)
        if distance <= straight { return CGPoint(x: 0.2, y: 0.8 - distance) }
        distance -= straight
        if distance <= arc {
            let angle = Double.pi + distance / 0.3
            return CGPoint(x: 0.5 + 0.3 * cos(angle), y: 0.3 + 0.3 * sin(angle))
        }
        return CGPoint(x: 0.8, y: 0.3 + distance - arc)
    }

    /// An arc behind the rear wheel, from one side to the other.
    private func behind(_ fraction: Double) -> CGPoint {
        let angle = (160 - 140 * fraction) * Double.pi / 180
        return CGPoint(x: 0.5 + 0.24 * cos(angle), y: 0.74 + 0.2 * sin(angle))
    }
}

#Preview("Every step") {
    ScrollView {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 130))]) {
            ForEach([CaptureGuide.Stage.setup] + CaptureGuide.segments.map { .segment($0) }, id: \.self) { stage in
                if let guide = CornerGuide.step(stage) { CornerGuideView(guide: guide) }
            }
        }
    }
    .background(.gray)
}
