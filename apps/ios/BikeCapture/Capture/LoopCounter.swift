import simd

/// Counts the loops of one pass from the camera poses of its saved photos, with no knowledge of where the bike is. The direction the
/// phone faces says whether a loop is big enough. That takes a sweep of 120° with half a metre walked sideways, so turning in place
/// is no loop. Walking sideways says when a loop ends, because facing the bike you walk to one side on the way round and to the
/// other side on the way back. A loop ends once the phone is 0.8 m back from its far end. It also ends after a full turn in one
/// direction (a free-standing bike walked in circles) and at a stretch walked without saving a photo.
struct LoopCounter {
    static let sweep: Float = 120
    static let fullTurn: Float = 360
    /// A heading step over this between two photos is a stretch that saved none, because the phone wasn't steady on the way.
    static let gap: Float = 100
    /// Metres between two photos. A longer step is a tracking jump or a walk that saved no photo, so it adds no sideways walking.
    static let jump: Float = 1
    /// Metres walked sideways before a sweep is a loop.
    static let travel: Float = 0.5
    /// Metres walked sideways back from the far end. Under this it is a step back to redo a part, and the loop goes on.
    static let walkBack: Float = 0.8

    /// Loops that have ended. Never goes down.
    private(set) var ended = 0
    /// Degrees turned and metres walked sideways since the first photo.
    private var turned: Float = 0, side: Float = 0
    /// The loop in progress, as the range of each.
    private var low: Float = 0, high: Float = 0, sideLow: Float = 0, sideHigh: Float = 0
    /// Which side the walk extended last, and how far the phone had turned then. Walking back is measured from there.
    private var farIsHigh = true
    private var farTurned: Float = 0
    private var last: (heading: Float, position: SIMD2<Float>)?

    private var sized: Bool { high - low >= Self.sweep && sideHigh - sideLow >= Self.travel }

    /// Ended loops, plus the one in progress once it is big enough. Never goes down.
    var counted: Int { ended + (sized ? 1 : 0) }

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
        turned += step
        if abs(step) > Self.gap {
            // No photos on the way, so no sweep. The loop so far counts if it was one, and the next starts here.
            if sized { ended += 1 }
            startLoop()
            return
        }
        let moved = position - previous.position
        if simd_length(moved) <= Self.jump {
            // Sideways is across the direction the phone faced halfway between the two photos.
            let facing = (previous.heading + step / 2) * .pi / 180
            side += moved.x * cos(facing) - moved.y * sin(facing)
        }
        (low, high) = (min(low, turned), max(high, turned))
        if side > sideHigh {
            (sideHigh, farIsHigh, farTurned) = (side, true, turned)
        } else if side < sideLow {
            (sideLow, farIsHigh, farTurned) = (side, false, turned)
        }
        let far = farIsHigh ? sideHigh : sideLow
        if sized, high - low >= Self.fullTurn {
            ended += 1
            startLoop()
        } else if sized, abs(side - far) >= Self.walkBack {
            // The next loop starts at the far end, so the way back counts in full.
            ended += 1
            (low, high, farTurned) = (min(turned, farTurned), max(turned, farTurned), turned)
            (sideLow, sideHigh, farIsHigh) = (min(side, far), max(side, far), side > far)
        }
    }

    private mutating func startLoop() {
        (low, high, sideLow, sideHigh, farIsHigh, farTurned) = (turned, turned, side, side, true, turned)
    }
}
