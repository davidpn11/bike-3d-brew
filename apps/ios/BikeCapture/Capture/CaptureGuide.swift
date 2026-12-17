import Foundation
import simd

/// The recording's fixed order: setup, four passes, eleven close-up parts, review. The guide knows the current segment,
/// counts the frames saved in each and keeps the checklist, which stays the overview and the manual override.
struct CaptureGuide {
    struct Item: Identifiable, Hashable {
        let id: String
        let title: String
        let detail: String
        /// Close-ups: the phone's move between photos.
        var direction = Direction.right
    }

    /// To the right, to the left where the walk turns back, or up: the cogs only show their gaps to a phone in line with them.
    enum Direction: String {
        case right, left, up
    }

    enum Stage: Hashable {
        case setup, segment(Item), review
    }

    static let setupTip = "Leave room to walk all the way round the bike. A small stand can hold it up. Crop the stand out after rebuilding."
    static let shootingTip = "Shade or overcast light, bike ≥ 1 m from walls, front wheel straight."
    static let rhythm = "Take a step and stop. At the tap, take the next step."
    static let closeUpMethod = "Phone about \(CloseUpHold.distanceLabel) from the part. Hold still for the tap, then move a little. \(closeUpPhotos) photos."

    /// Every pass is walked in loops, full circles around the bike, each a step closer, so the whole bike gets close photos.
    /// `suggestedLoops` is what the app asks for, under `enoughLoops` the review shows a gap, and the voice announces up to loop
    /// `voicedLoops`. The tick stays manual at any count.
    static let suggestedLoops = 3
    static let enoughLoops = 2
    static let voicedLoops = 4
    static let loopsTip = "Three loops, each a step closer."

    /// From the top down: arms up while they are fresh, the crouch last. The ids are older than this order and stay, as bundles carry them.
    static let passes = [
        Item(id: "orbit-top", title: "Pass 1 · high, looking down", detail: "Hold the phone above your head and tilt it down. Walk full circles around the bike. \(loopsTip)"),
        Item(id: "orbit-saddle", title: "Pass 2 · saddle height", detail: "Phone at saddle height, level. Full circles again. \(loopsTip)"),
        Item(id: "orbit-hub", title: "Pass 3 · hub height", detail: "Phone at hub height, level. Full circles again. \(loopsTip)"),
        Item(id: "pass-low", title: "Pass 4 · low, looking up", detail: "Crouch, phone at knee height, tilted up. Flipping it lens-down is fine. The lenses sit about 10 cm lower. Full circles again. \(loopsTip)"),
    ]

    /// One more walk around the bike: each part's arc starts where the one before ended. The second look at the cockpit and the head
    /// tube turn back. The head tube's arc is as wide as the others so its two ends see the logo behind the cables from both sides.
    static let closeUps = [
        closeUp("derailleur", "Rear derailleur", start: "behind the rear wheel, on the chain side"),
        closeUp("crankset", "Crankset", start: "beside the rear wheel, on the chain side"),
        closeUp("front-hub", "Front hub", start: "between the pedals and the front wheel, on the chain side"),
        closeUp("cockpit-top", "Cockpit from above", start: "beside the front wheel, on the chain side, phone high above the bars and tilted down"),
        closeUp("cockpit-front", "Cockpit from the front", start: "beside the front wheel, on the brake side, phone at bar height", direction: .left),
        closeUp("fork-crown", "Fork crown", start: "beside the front wheel, on the chain side, phone just above the tyre"),
        closeUp("head-tube", "Head tube", start: "beside the front wheel, on the brake side, phone just below the bars", direction: .left),
        closeUp("front-brake", "Front brake", start: "in front of the front wheel, on the brake side"),
        closeUp("rear-brake", "Rear brake", start: "between the pedals and the rear wheel, on the brake side"),
        closeUp("rear-hub", "Rear hub", start: "behind the rear wheel, on the brake side"),
        closeUp("cassette", "Cassette", start: "behind the rear wheel, on the chain side, phone at hub height", direction: .up),
    ]

    private static func closeUp(_ id: String, _ title: String, start: String, direction: Direction = .right) -> Item {
        let move = direction == .up ? "Raise it a little for each photo, up and over the wheel." : "Small steps to the \(direction.rawValue), around the part."
        return Item(id: id, title: title, detail: "Start \(start). \(move)", direction: direction)
    }

    static let segments = passes + closeUps

    /// Close-ups: a part ticks itself at `closeUpPhotos`; *Next part* ticks it from `closeUpMinimumPhotos`.
    static let closeUpPhotos = 5
    static let closeUpMinimumPhotos = 3

    static let reflectiveTips = [
        "Shiny paint or chrome: a light dulling or scanning spray (if the owner allows it) gives reconstruction texture to lock on to.",
        "A polarizing filter clipped over the lens cuts reflections; keep it at the same angle for the whole capture.",
        "Avoid direct sun and spotlights: overcast daylight or a softbox reflects the least.",
    ]

    /// ARKit tracks the camera against the room, so the bike must not move:
    /// a turntable spinning it would look like a moving scene and break tracking.
    static let turntableNote = "No turntable: the bike must stay still while you walk around it. Do not flip it between passes."

    private(set) var stage = Stage.setup
    // Seconds since the recording started, the clock of poses.json `time`.
    private var started: [String: Double] = [:]
    private var checked: [String: Double] = [:]
    private var frames: [String: Int] = [:]
    private var loopCounters: [String: LoopCounter] = [:]

    var current: Item? {
        if case .segment(let item) = stage { item } else { nil }
    }

    var isCloseUp: Bool { current.map(Self.closeUps.contains) ?? false }
    var completedPasses: Int { Self.passes.filter(isDone).count }
    var done: Int { checked.count }
    var total: Int { Self.segments.count }

    func isDone(_ item: Item) -> Bool { checked[item.id] != nil }
    func frames(for item: Item) -> Int { frames[item.id, default: 0] }

    /// Loops walked in a pass so far, the one in progress included once it is nearly full. Nil for the close-ups.
    func loops(for item: Item) -> Int? { Self.passes.contains(item) ? loopCounters[item.id]?.counted ?? 0 : nil }
    func hasFewLoops(_ item: Item) -> Bool { loops(for: item).map { $0 < Self.enoughLoops } ?? false }

    /// Loops that have ended, back where they began. The cues follow this and not `loops`, so "Loop two" comes at the full circle.
    func endedLoops(for item: Item) -> Int? { Self.passes.contains(item) ? loopCounters[item.id]?.ended ?? 0 : nil }

    /// The loop being walked: "Loop 1 of 3", "Loop 3 of 3, then tick the pass", "Loop 4, then tick the pass".
    func loopsLine(for item: Item) -> String? {
        endedLoops(for: item).map { ended in
            let loop = ended + 1, of = Self.suggestedLoops
            return loop < of ? "Loop \(loop) of \(of)" : loop == of ? "Loop \(loop) of \(of), then tick the pass" : "Loop \(loop), then tick the pass"
        }
    }

    /// A close-up's move between photos: "Small step to the right".
    static func move(for item: Item) -> String { item.direction == .up ? "Raise the phone a little" : "Small step to the \(item.direction.rawValue)" }

    /// The photo a close-up waits for. The first says how far and where to start, the others the move from the photo before.
    func photoLine(for item: Item) -> String {
        let photo = min(frames(for: item) + 1, Self.closeUpPhotos)
        let line = "Photo \(photo) of \(Self.closeUpPhotos) · "
        return photo == 1 ? "\(line)about \(CloseUpHold.distanceLabel) away\n\(item.detail)" : line + Self.move(for: item).lowercased()
    }

    /// Start recording, or carry on from the review: the first segment not done.
    mutating func start(at time: Double) {
        stage = .setup
        advance(at: time)
    }

    /// Ticks or unticks an item. Ticking the current segment moves on, and returns true.
    @discardableResult
    mutating func toggle(_ item: Item, at time: Double) -> Bool {
        if checked.removeValue(forKey: item.id) != nil { return false }
        checked[item.id] = time
        guard item == current else { return false }
        advance(at: time)
        return true
    }

    /// *Next part*: moves on. A close-up with enough photos is ticked; a pass is not.
    mutating func next(at time: Double) {
        guard let item = current else { return }
        if Self.closeUps.contains(item), frames(for: item) >= Self.closeUpMinimumPhotos { checked[item.id] = time }
        advance(at: time)
    }

    /// Counts a frame saved in `item`, and its `camera` transform toward the pass's loops. Returns true when it was the close-up's last
    /// photo: the part is ticked and the guide moved on.
    mutating func recordFrame(in item: Item, at time: Double, camera: simd_float4x4? = nil) -> Bool {
        frames[item.id, default: 0] += 1
        if let camera, Self.passes.contains(item) { loopCounters[item.id, default: LoopCounter()].add(camera) }
        guard item == current, Self.closeUps.contains(item), frames(for: item) >= Self.closeUpPhotos, !isDone(item) else { return false }
        checked[item.id] = time
        advance(at: time)
        return true
    }

    mutating func review() { stage = .review }

    /// From the review: record a gap again. A pass ticked with too few loops is unticked, so its button ticks it again.
    mutating func goBack(to item: Item, at time: Double) {
        checked[item.id] = nil
        begin(item, at: time)
    }

    var checklist: [BikeRecord.ChecklistItem] {
        Self.segments.enumerated().map { index, item in
            let pass = index < Self.passes.count
            return BikeRecord.ChecklistItem(id: item.id, label: item.title, done: isDone(item), pass: pass && isDone(item) ? index + 1 : nil,
                                            kind: pass ? "pass" : "closeUp", startedAt: started[item.id], checkedAt: checked[item.id],
                                            frames: frames[item.id])
        }
    }

    private mutating func advance(at time: Double) {
        let after = current.flatMap { Self.segments.firstIndex(of: $0) }.map { $0 + 1 } ?? 0
        if let next = Self.segments[after...].first(where: { !isDone($0) }) {
            begin(next, at: time)
        } else {
            stage = .review
        }
    }

    private mutating func begin(_ item: Item, at time: Double) {
        stage = .segment(item)
        if started[item.id] == nil { started[item.id] = time }
    }
}

/// Close-ups: a photo once the phone has held still for `seconds` inside the band where the lens focuses.
struct CloseUpHold {
    /// alpha.0's soft close-ups were at 0.2–0.35 m; over 0.7 m a frame is another pass frame.
    static let range: ClosedRange<Float> = 0.4...0.7
    static let seconds = 0.6
    /// What the app asks for, inside `range` and away from its near edge, where alpha.7's photos crowded. Two feet are 0.61 m.
    static let distance: Float = 0.6
    static let distanceLabel = "2 feet (60 cm)"
    static let shortDistanceLabel = "2 ft"

    enum State: Equatable {
        case tooClose, tooFar
        /// 0 to 1; the photo is due at 1.
        case holding(Double)
    }

    private var anchor: FrameSelection?

    /// `distance` is the LiDAR median at the image centre; nil (glossy parts give no depth) counts as in range.
    mutating func update(_ frame: FrameSelection, distance: Float?) -> State {
        if let distance, distance < Self.range.lowerBound {
            anchor = nil
            return .tooClose
        }
        if let distance, distance > Self.range.upperBound {
            anchor = nil
            return .tooFar
        }
        // Today's steadiness thresholds, averaged over the hold: hand tremor between two stream frames doesn't empty the ring, drifting does.
        if let anchor, frame.distance(from: anchor) <= FrameSelection.steadyMetersPerSecond * Float(Self.seconds),
           frame.angle(from: anchor) <= FrameSelection.steadyRadiansPerSecond * Float(Self.seconds) {
            return .holding(min(1, (frame.time - anchor.time) / Self.seconds))
        }
        anchor = frame
        return .holding(0)
    }

    mutating func reset() { anchor = nil }
}

/// Nobody stands still without a photo. When the phone has stayed in one place for `seconds` and nothing was saved, a photo is
/// taken whatever the other rules say: the 4 cm between two photos, the close-up's focus band and its ring.
struct StillPhoto {
    /// Longer than the 1.4 s between two pass photos in the alpha.7 recording (the median), so the usual step and stop comes first.
    static let seconds = 2.0
    /// Fallback photos in one place before the phone has to move. A phone left on a table stops here, and with the photo that
    /// began the stop it makes four, one short of a close-up's five, so no part fills from one place.
    static let limit = 3
    /// In one place: slower than the steadiness limits, taken over the wait. 20 cm and 11.5°, so a shaky hold still counts.
    static let meters = FrameSelection.steadyMetersPerSecond * Float(seconds)
    static let radians = FrameSelection.steadyRadiansPerSecond * Float(seconds)

    private var anchor: FrameSelection?
    private var taken = 0

    /// Whether a fallback photo is due at `frame`. `moved` is the usual rule, 4 cm or 3° from the last photo: it makes a new place.
    mutating func isDue(_ frame: FrameSelection, moved: Bool) -> Bool {
        if moved { taken = 0 }
        guard let anchor, frame.distance(from: anchor) <= Self.meters, frame.angle(from: anchor) <= Self.radians else {
            anchor = frame
            return false
        }
        return frame.time - anchor.time >= Self.seconds && taken < Self.limit
    }

    /// A photo was saved at `frame`, and the wait starts again.
    mutating func saved(_ frame: FrameSelection, fallback: Bool) {
        anchor = frame
        if fallback { taken += 1 }
    }

    mutating func reset() { anchor = nil }
}
