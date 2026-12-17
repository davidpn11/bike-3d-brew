import simd

/// Counts the loops of one pass from the camera poses of its saved photos, with no knowledge of where the bike is. A loop is a full
/// circle around the bike: the direction the phone faces turns 360° one way while the phone walks sideways around what it faces.
/// Turning on the spot is no loop. The phone walks nowhere then, or the wrong way round when it is held out.
struct LoopCounter {
    static let fullTurn: Float = 360
    /// The review counts a loop in progress from here, so a last loop that stops a few steps short of where it began is no gap.
    static let nearlyFull: Float = 300
    /// A heading step over this between two photos is a stretch that saved none. It adds no turn, so a loop is 360° with photos.
    static let gap: Float = 100
    /// Metres between two photos. A longer step is a tracking jump or a walk that saved no photo, so it adds no sideways walking.
    static let jump: Float = 1
    /// Metres walked sideways before a full turn is a loop: alpha.7's 0.5 m for each 120°.
    static let travel: Float = 1.5

    /// Loops that have ended. Never goes down.
    private(set) var ended = 0
    /// Ended loops, plus the one in progress once it is nearly full. Never goes down.
    private(set) var counted = 0
    /// Degrees turned and metres walked sideways in the loop in progress.
    private var turned: Float = 0, side: Float = 0
    private var last: (heading: Float, position: SIMD2<Float>)?

    /// A saved photo's camera transform. The camera looks along its own -z.
    mutating func add(_ transform: simd_float4x4) {
        let forward = -transform.columns.2
        // Looking nearly straight down or up, the photo has no heading.
        guard simd_length(SIMD2(forward.x, forward.z)) >= 0.4 else { return }
        add(heading: atan2(forward.x, forward.z) * 180 / .pi, position: SIMD2(transform.columns.3.x, transform.columns.3.z))
    }

    /// `position` is x and z, in the floor plane.
    mutating func add(heading: Float, position: SIMD2<Float>) {
        defer { last = (heading, position) }
        guard let previous = last else { return }
        // The step from the last photo, wrapped to ±180°.
        var step = (heading - previous.heading + 180).truncatingRemainder(dividingBy: 360)
        if step < 0 { step += 360 }
        step -= 180
        guard abs(step) <= Self.gap else { return }
        turned += step
        let moved = position - previous.position
        if simd_length(moved) <= Self.jump {
            // Sideways is across the direction the phone faced halfway between the two photos.
            let facing = (previous.heading + step / 2) * .pi / 180
            side += moved.x * cos(facing) - moved.y * sin(facing)
        }
        // Around the bike the phone turns one way and walks the other. Turned on the spot at arm's length it walks the same way.
        let walked = (turned > 0 ? -side : side) >= Self.travel
        if walked, abs(turned) >= Self.nearlyFull { counted = max(counted, ended + 1) }
        guard abs(turned) >= Self.fullTurn else { return }
        // A full turn without the walk was made on the spot and counts nothing.
        if walked { ended += 1 }
        (turned, side) = (turned.truncatingRemainder(dividingBy: Self.fullTurn), 0)
    }
}
