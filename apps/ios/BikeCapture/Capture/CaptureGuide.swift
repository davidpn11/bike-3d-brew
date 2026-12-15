import Foundation

/// The manual capture checklist. Until the recording has segments, a tick closes one: it claims every frame saved since the
/// earlier ticks that no other ticked item holds, and those frames get its id as their segment.
struct CaptureGuide {
    struct Item: Identifiable, Hashable {
        let id: String
        let title: String
        let detail: String
    }

    static let horseshoePath = "Start beside the rear wheel on one side, walk slowly around the front, finish beside the rear wheel on the other side."
    static let setupTip = "A trainer or stand can anchor the rear wheel. Crop the stand out after rebuilding. Expect less coverage behind the bike."
    static let shootingTip = "Shade or overcast light, bike ≥ 1 m from walls, front wheel straight."
    static let passesDone = "All passes done. Do the close-ups, or tap Finish."

    static let passes = [
        Item(id: "orbit-hub", title: "Pass 1 · hub height", detail: horseshoePath),
        Item(id: "orbit-saddle", title: "Pass 2 · saddle height", detail: horseshoePath),
        Item(id: "orbit-top", title: "Pass 3 · high, looking down", detail: horseshoePath),
        Item(id: "pass-low", title: "Low pass · crouch, look up at the underside",
             detail: "Crouch and aim up at the down tube, bottom bracket and underside of the frame. Same horseshoe, slowly."),
        Item(id: "pass-rear", title: "Rear pass · behind the bike, if the stand allows",
             detail: "Stand behind the bike and cover the rear wheel, seat stays and saddle. Skip it if a stand or wall is in the way."),
    ]

    static let closeUps = [
        Item(id: "fork-crown", title: "Fork crown", detail: "Head tube, crown and brake from both sides."),
        Item(id: "dropouts", title: "Dropouts", detail: "Front and rear axles, thru-axle levers."),
        Item(id: "derailleur", title: "Rear derailleur", detail: "Cassette, mech and chain line from the drive side."),
        Item(id: "cockpit", title: "Cockpit", detail: "Bars, stem, levers and computer mount from above."),
    ]

    static let reflectiveTips = [
        "Shiny paint or chrome: a light dulling or scanning spray (if the owner allows it) gives reconstruction texture to lock on to.",
        "A polarizing filter clipped over the lens cuts reflections; keep it at the same angle for the whole capture.",
        "Avoid direct sun and spotlights: overcast daylight or a softbox reflects the least.",
    ]

    /// ARKit tracks the camera against the room, so the bike must not move:
    /// a turntable spinning it would look like a moving scene and break tracking.
    static let turntableNote = "No turntable: the bike must stay still while you walk around it. Do not flip it between passes."

    /// A checked item: the frames (sample numbers) it claimed and when, in seconds since the recording started.
    private struct Tick {
        var frames: IndexSet
        var startedAt: Double
        var checkedAt: Double
    }

    private var ticks: [String: Tick] = [:]
    private var closeUpPasses: [String: Int] = [:]

    var completedPasses: Int { Self.passes.filter(isDone).count }
    var done: Int { ticks.count }
    var total: Int { Self.passes.count + Self.closeUps.count }
    private var nextPassIndex: Int? { Self.passes.firstIndex { !isDone($0) } }
    var nextPass: Item? { nextPassIndex.map { Self.passes[$0] } }

    func isDone(_ item: Item) -> Bool {
        ticks[item.id] != nil
    }

    mutating func toggle(_ item: Item, totalShots: Int, at time: Double = 0) {
        if ticks.removeValue(forKey: item.id) != nil {
            closeUpPasses[item.id] = nil
            return
        }
        if !Self.passes.contains(item) {
            closeUpPasses[item.id] = (nextPassIndex ?? Self.passes.count) + 1
        }
        // The segment starts at the latest tick still standing.
        ticks[item.id] = Tick(frames: unassignedShots(totalShots: totalShots), startedAt: ticks.values.map(\.checkedAt).max() ?? 0, checkedAt: time)
    }

    func shotCount(for item: Item, totalShots: Int) -> Int? {
        if item == nextPass { return unassignedShots(totalShots: totalShots).count }
        return ticks[item.id]?.frames.count
    }

    var checklist: [BikeRecord.ChecklistItem] {
        let passes = Self.passes.enumerated().map { index, item in
            checklistItem(item, kind: "pass", pass: isDone(item) ? index + 1 : nil)
        }
        let closeUps = Self.closeUps.map { item in
            checklistItem(item, kind: "closeUp", pass: closeUpPasses[item.id])
        }
        return passes + closeUps
    }

    /// The poses with each frame's segment, and `closeUp` on the frames a close-up claimed.
    func tagged(_ samples: [PosesFile.Sample]) -> [PosesFile.Sample] {
        let closeUps = Set(Self.closeUps.map(\.id))
        return samples.map { sample in
            var sample = sample
            sample.segment = ticks.first { $0.value.frames.contains(sample.sample) }?.key
            sample.closeUp = closeUps.contains(sample.segment ?? "") ? true : nil
            return sample
        }
    }

    private func checklistItem(_ item: Item, kind: String, pass: Int?) -> BikeRecord.ChecklistItem {
        let tick = ticks[item.id]
        return BikeRecord.ChecklistItem(id: item.id, label: item.title, done: tick != nil, pass: pass, kind: kind,
                                        startedAt: tick?.startedAt, checkedAt: tick?.checkedAt, frames: tick?.frames.count)
    }

    private func unassignedShots(totalShots: Int) -> IndexSet {
        // Unchecking an item releases its frames back to the running count.
        ticks.values.reduce(into: IndexSet(integersIn: 1..<max(1, totalShots + 1))) { $0.subtract($1.frames) }
    }
}
