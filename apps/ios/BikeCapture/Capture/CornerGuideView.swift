import SwiftUI

/// What the corner guide shows for one step: the move on a side or top-down bike, the part, a two-line caption.
/// Points are in a unit square, y down.
struct CornerGuide: Equatable {
    enum Move: Equatable {
        /// Top-down: a dot walks a full circle around the bike.
        case circle
        /// Side view: the phone at a height, tilted (degrees, positive = top toward the bike, looking down), aimed at a point.
        case pass(height: Double, tilt: Double, target: CGPoint)
        /// Top-down: the phone stops for each photo on an arc around the part, from one angle to the other. Degrees on screen:
        /// 0 is the chain side, 90 behind the bike, -90 in front of it. `label` is where the distance is written.
        /// With `side` the arc is on the side view, where 180 is behind the bike and 270 above the part.
        case arc(from: Double, to: Double, label: CGPoint, side: Bool)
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

    /// The arc's radius in the drawing. It stands for the 60 cm between phone and part.
    static let arcRadius = 0.22

    /// Top-down, front wheel up, chain side right. Every arc is 100° around its part, so the five photos are 25° apart, which at
    /// 60 cm is a small step of 26 cm. Stepping right, the angle goes down. `height` is the caption's first line: a view from above
    /// can't show how high the phone is, and four of the arcs are in front of the bike. The cassette's arc is on the side view and
    /// goes up: every photo on it is in line with the cogs, the only direction that shows the gaps between them.
    private static let arcs: [String: (part: CGPoint, from: Double, to: Double, label: CGPoint, height: String)] = [
        "derailleur": (CGPoint(x: 0.53, y: 0.72), 90, -10, CGPoint(x: 0.36, y: 0.92), "Phone at hub height"),
        "crankset": (CGPoint(x: 0.53, y: 0.56), 50, -50, CGPoint(x: 0.64, y: 0.84), "Phone at hub height"),
        "front-hub": (CGPoint(x: 0.5, y: 0.29), 50, -50, CGPoint(x: 0.69, y: 0.57), "Phone at hub height"),
        "cockpit-top": (CGPoint(x: 0.5, y: 0.34), -40, -140, CGPoint(x: 0.75, y: 0.31), "Above, tilted down"),
        "cockpit-front": (CGPoint(x: 0.5, y: 0.34), -140, -40, CGPoint(x: 0.25, y: 0.31), "Phone at bar height"),
        "fork-crown": (CGPoint(x: 0.5, y: 0.31), -40, -140, CGPoint(x: 0.75, y: 0.28), "Just above the tyre"),
        "head-tube": (CGPoint(x: 0.5, y: 0.36), -140, -40, CGPoint(x: 0.25, y: 0.33), "Just below the bars"),
        "front-brake": (CGPoint(x: 0.47, y: 0.29), 230, 130, CGPoint(x: 0.52, y: 0.07), "Phone at hub height"),
        "rear-brake": (CGPoint(x: 0.47, y: 0.71), 230, 130, CGPoint(x: 0.23, y: 0.45), "Phone at hub height"),
        "rear-hub": (CGPoint(x: 0.5, y: 0.71), 140, 40, CGPoint(x: 0.25, y: 0.73), "Phone at hub height"),
        "cassette": (rearHub, 180, 280, CGPoint(x: 0.1, y: 0.92), "Look along the cogs"),
    ]

    static func step(_ stage: CaptureGuide.Stage) -> CornerGuide? {
        switch stage {
        case .setup:
            return CornerGuide(move: .circle, caption: "Full circles\nAround the bike",
                               label: "Setup. Every pass is walked in full circles around the bike. \(CaptureGuide.loopsTip)")
        case .review:
            return nil
        case .segment(let item):
            let label = "\(item.title). \(item.detail)"
            switch item.id {
            case "orbit-top": return CornerGuide(move: .pass(height: 0.12, tilt: 35, target: topTube), caption: "Above your head\nTilt it down", label: label)
            case "orbit-saddle": return CornerGuide(move: .pass(height: 0.37, tilt: 0, target: saddle), caption: "Saddle height\nLevel · step, stop", label: label)
            case "orbit-hub": return CornerGuide(move: .pass(height: 0.68, tilt: 0, target: rearHub), caption: "Hub height\nLevel · step, stop", label: label)
            case "pass-low": return CornerGuide(move: .pass(height: 0.84, tilt: -25, target: bottomBracket), caption: "Knee height, tilt up\nLens-down is fine", label: label)
            default:
                guard let arc = arcs[item.id] else { return nil }
                let up = item.direction == .up
                let move = up ? "move up" : "step \(item.direction.rawValue)"
                return CornerGuide(move: .arc(from: arc.from, to: arc.to, label: arc.label, side: up), parts: [arc.part],
                                   caption: "\(arc.height)\n\(CaptureGuide.closeUpPhotos) photos, \(move)",
                                   label: "\(label) \(arc.height). \(CaptureGuide.closeUpMethod)")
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
struct GuideDrawing {
    let guide: CornerGuide
    let size: CGFloat
    let time: Double?

    private var line: CGFloat { max(1.2, size * 0.014) }
    private let ink = GraphicsContext.Shading.color(.primary)
    private let accent = GraphicsContext.Shading.color(.orange)

    func draw(in context: inout GraphicsContext) {
        switch guide.move {
        case .circle: drawCircle(&context)
        case .pass(let height, let tilt, let target): drawPass(&context, height: height, tilt: tilt, target: target)
        case .arc(let from, let to, let label, let side): drawArc(&context, from: from, to: to, label: label, side: side)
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
    }

    private func drawPhone(_ context: inout GraphicsContext, at center: CGPoint, tilt: Double) {
        var phone = context
        phone.translateBy(x: center.x, y: center.y)
        phone.rotate(by: .degrees(tilt))
        phone.fill(Path(roundedRect: CGRect(x: -0.03 * size, y: -0.055 * size, width: 0.06 * size, height: 0.11 * size), cornerRadius: 0.012 * size), with: accent)
        // The lens near the top, so a phone held lens-down reads as one.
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
        // The low pass also works lens-down: the same lean, flipped, small in the corner.
        if tilt < 0 { drawPhone(&context, at: p(0.9, 0.12), tilt: tilt + 180) }
    }

    // MARK: Top-down

    /// From above, front wheel up. The chainring marks the chain side, on the right.
    private func drawTopBike(_ context: inout GraphicsContext) {
        var bike = Path()
        bike.addLines([p(0.5, 0.34), p(0.5, 0.66)])
        bike.addLines([p(0.41, 0.34), p(0.59, 0.34)])
        bike.addLines([p(0.535, 0.5), p(0.535, 0.6)])
        stroke(bike, &context)
        var wheels = Path()
        wheels.addLines([p(0.5, 0.2), p(0.5, 0.38)])
        wheels.addLines([p(0.5, 0.62), p(0.5, 0.8)])
        stroke(wheels, &context, width: line * 2.6)
    }

    /// The dashed route up to `end`. The arrowhead there gives the direction, also in the still.
    private func drawRoute(_ context: inout GraphicsContext, path: (Double) -> CGPoint, end: Double) {
        var route = Path()
        route.move(to: p(path(0)))
        for index in 1...48 { route.addLine(to: p(path(end * Double(index) / 48))) }
        stroke(route, &context, shading: accent, dash: [line * 1.5, line * 2.5])
        let tip = p(path(end)), before = p(path(end * 0.97))
        let angle = atan2(tip.y - before.y, tip.x - before.x)
        var head = Path()
        for side in [-1.0, 1.0] {
            head.addLines([tip, CGPoint(x: tip.x - cos(angle + side * 0.5) * 0.05 * size, y: tip.y - sin(angle + side * 0.5) * 0.05 * size)])
        }
        stroke(head, &context, shading: accent)
    }

    /// Step and stop: the dot takes `steps` steps along the path. Each moves for 60% of its slot, then pulses like the tap.
    /// With `stopsFirst` it begins with a stop, so 4 steps make 5 stops.
    private func drawWalker(_ context: inout GraphicsContext, path: (Double) -> CGPoint, steps: Int, stopsFirst: Bool = false) {
        var fraction = 0.0
        if let time {
            let first = stopsFirst ? 1 : 0
            let slot = CornerGuide.loop / Double(steps + first)
            let index = min(steps + first - 1, Int(time / slot))
            let local = (time - Double(index) * slot) / slot
            fraction = index < first ? 0 : (Double(index - first) + ease(min(1, local / 0.6))) / Double(steps)
            if local > 0.6 {
                var pulse = context
                pulse.opacity = 1 - (local - 0.6) / 0.4
                stroke(circle(p(path(fraction)), 0.03 + 0.04 * (local - 0.6) / 0.4), &pulse, shading: accent)
            }
        }
        context.fill(circle(p(path(fraction)), 0.028), with: accent)
    }

    private func drawCircle(_ context: inout GraphicsContext) {
        drawTopBike(&context)
        // Once round, from behind the bike. The route stops short of where it began, so the arrowhead reads.
        let path = { (fraction: Double) in
            let angle = (0.25 + fraction) * 2 * Double.pi
            return CGPoint(x: 0.5 + 0.3 * cos(angle), y: 0.5 + 0.42 * sin(angle))
        }
        drawRoute(&context, path: path, end: 0.94)
        drawWalker(&context, path: path, steps: 8)
    }

    private func drawArc(_ context: inout GraphicsContext, from: Double, to: Double, label: CGPoint, side: Bool) {
        if side { drawSideBike(&context) } else { drawTopBike(&context) }
        guard let part = guide.parts.first else { return }
        // The part also gets a thicker stroke, so it doesn't rely on colour alone.
        stroke(circle(p(part), 0.045), &context, shading: accent, width: line * 2.4)
        // Typed, and in Double throughout: Xcode 26's compiler gives up on this closure when it mixes CGFloat and Double.
        let path: (Double) -> CGPoint = { fraction in
            let angle = (from + (to - from) * fraction) * Double.pi / 180
            let x = Double(part.x) + CornerGuide.arcRadius * cos(angle)
            let y = Double(part.y) + CornerGuide.arcRadius * sin(angle)
            return CGPoint(x: x, y: y)
        }
        // The distance, from the first stop to the part.
        stroke(Path { $0.addLines([p(path(0)), p(part)]) }, &context, dash: [line * 2, line * 2])
        context.draw(Text(CloseUpHold.shortDistanceLabel).font(.system(size: size * 0.09, weight: .semibold)), at: p(label))
        // The route runs on past the last stop, so the arrowhead stays clear of it.
        drawRoute(&context, path: path, end: 1.14)
        let steps = CaptureGuide.closeUpPhotos - 1
        // A mark for each photo.
        for stop in 0...steps { context.fill(circle(p(path(Double(stop) / Double(steps))), 0.017), with: accent) }
        drawWalker(&context, path: path, steps: steps, stopsFirst: true)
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
