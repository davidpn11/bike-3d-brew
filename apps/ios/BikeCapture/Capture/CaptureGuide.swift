import Foundation
import simd

/// The recording's fixed order: setup, five passes, eight close-up parts, review. The guide knows the current segment,
/// counts the frames saved in each and keeps the checklist, which stays the overview and the manual override.
struct CaptureGuide {
    struct Item: Identifiable, Hashable {
        let id: String
        let title: String
        let detail: String
    }

    enum Stage: Hashable {
        case setup, segment(Item), review
    }

    static let setupTip = "A trainer or stand can anchor the rear wheel. Crop the stand out after rebuilding. Expect less coverage behind the bike."
    static let shootingTip = "Shade or overcast light, bike ≥ 1 m from walls, front wheel straight."
    static let rhythm = "Take a step, stop, and wait for the tap. Then the next step."
    static let closeUpMethod = "Hold the phone about half a metre from the part until the ring fills and you feel the tap. Then move about 10 cm and hold again."

    /// Passes 1 to 4 are walked in loops, each a step closer, so the whole bike gets close photos. `suggestedLoops` is what the app asks
    /// for, under `enoughLoops` the review shows a gap, and the voice announces up to loop `voicedLoops`. The tick stays manual at any count.
    static let suggestedLoops = 3
    static let enoughLoops = 2
    static let voicedLoops = 4
    static let loopsTip = "Three loops, each a step closer."

    static let passes = [
        Item(id: "orbit-hub", title: "Pass 1 · hub height",
             detail: "Phone at hub height, level. Start beside the rear wheel, step around the front, finish beside the rear wheel on the other side. \(loopsTip)"),
        Item(id: "orbit-saddle", title: "Pass 2 · saddle height", detail: "Phone at saddle height, level. Same walk around the front. \(loopsTip)"),
        Item(id: "orbit-top", title: "Pass 3 · high, looking down", detail: "Hold the phone above your head and tilt it down. Same walk. \(loopsTip)"),
        Item(id: "pass-low", title: "Pass 4 · low, looking up", detail: "Crouch, phone at knee height, tilted up. Flipping it lens-down is fine. The lenses sit about 10 cm lower. \(loopsTip)"),
        Item(id: "pass-rear", title: "Pass 5 · rear, if the stand allows", detail: "Behind the bike: rear wheel, seat stays and saddle. Skip it if a stand or wall is in the way."),
    ]

    /// Ordered so the walk stays short, starting on the drive side where the passes end.
    static let closeUps = [
        Item(id: "derailleur", title: "Rear derailleur", detail: "Cassette, mech and chain line, from the drive side at hub height."),
        Item(id: "crankset", title: "Crankset", detail: "Crank arm and chainring, from the drive side."),
        Item(id: "cockpit", title: "Cockpit", detail: "Bars, stem and levers, from above."),
        Item(id: "fork-crown", title: "Fork crown", detail: "Head tube and crown, from the front, then each side."),
        Item(id: "front-hub", title: "Front hub", detail: "Front axle and fork ends, low, from each side."),
        Item(id: "front-brake", title: "Front brake", detail: "Front rotor and caliper, from the brake side."),
        Item(id: "rear-brake", title: "Rear brake", detail: "Rear rotor and caliper, from the brake side."),
        Item(id: "rear-hub", title: "Rear hub", detail: "Rear axle and frame ends, low, from the brake side and from behind."),
    ]

    static let segments = passes + closeUps
    /// The rear pass is one arc behind the bike, not a loop.
    static let loopPasses = Array(passes.dropLast())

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

    /// Loops walked in a pass so far, the one in progress included once it has swept far enough. Nil for the rear pass and the close-ups.
    func loops(for item: Item) -> Int? { Self.loopPasses.contains(item) ? loopCounters[item.id]?.counted ?? 0 : nil }
    func hasFewLoops(_ item: Item) -> Bool { loops(for: item).map { $0 < Self.enoughLoops } ?? false }

    /// Loops that have ended. The cues follow this and not `loops`: a cue when the sweep is wide enough invites turning back before
    /// the rear of the bike is photographed.
    func endedLoops(for item: Item) -> Int? { Self.loopPasses.contains(item) ? loopCounters[item.id]?.ended ?? 0 : nil }

    /// The loop being walked: "Loop 1 of 3", "Loop 3 of 3, then tick the pass", "Loop 4, then tick the pass".
    func loopsLine(for item: Item) -> String? {
        endedLoops(for: item).map { ended in
            let loop = ended + 1, of = Self.suggestedLoops
            return loop < of ? "Loop \(loop) of \(of)" : loop == of ? "Loop \(loop) of \(of), then tick the pass" : "Loop \(loop), then tick the pass"
        }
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

    /// *Next part* or *Skip*: moves on. A close-up with enough photos is ticked; a pass is not.
    mutating func next(at time: Double) {
        guard let item = current else { return }
        if Self.closeUps.contains(item), frames(for: item) >= Self.closeUpMinimumPhotos { checked[item.id] = time }
        advance(at: time)
    }

    /// Counts a frame saved in `item`, and its `camera` transform toward the pass's loops. Returns true when it was the close-up's last
    /// photo: the part is ticked and the guide moved on.
    mutating func recordFrame(in item: Item, at time: Double, camera: simd_float4x4? = nil) -> Bool {
        frames[item.id, default: 0] += 1
        if let camera, Self.loopPasses.contains(item) { loopCounters[item.id, default: LoopCounter()].add(camera) }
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
