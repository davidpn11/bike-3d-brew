import simd
import XCTest
@testable import BikeCapture

/// The phone on a circle around the bike, facing it. Every photo goes to the counter as a camera transform, and neither count may go down.
struct LoopWalk {
    private(set) var counter = LoopCounter()
    var radius: Float
    var angle: Float = 0

    init(radius: Float = 1) {
        self.radius = radius
        photo()
    }

    static func camera(at angle: Float, radius: Float = 1, pan: Float = 0, pitch: Float = 0) -> simd_float4x4 {
        let turn = simd_quatf(angle: (angle + pan) * .pi / 180, axis: SIMD3<Float>(0, 1, 0)) * simd_quatf(angle: pitch * .pi / 180, axis: SIMD3<Float>(1, 0, 0))
        var camera = simd_float4x4(turn)
        camera.columns.3 = SIMD4(radius * sin(angle * .pi / 180), 1, radius * cos(angle * .pi / 180), 1)
        return camera
    }

    /// `pan` turns the phone off the bike without moving it; `pitch` -90 looks straight down.
    mutating func photo(pan: Float = 0, pitch: Float = 0) {
        let before = (counter.ended, counter.counted)
        counter.add(Self.camera(at: angle, radius: radius, pan: pan, pitch: pitch))
        XCTAssertGreaterThanOrEqual(counter.ended, before.0, "ended never goes down")
        XCTAssertGreaterThanOrEqual(counter.counted, before.1, "counted never goes down")
    }

    /// A photo every `step` degrees on the way to `stop`.
    mutating func walk(to stop: Float, step: Float = 5) {
        while angle != stop {
            angle += max(-step, min(step, stop - angle))
            photo()
        }
    }

    /// Walking there without stopping saves no photo on the way.
    mutating func hurry(to stop: Float) {
        angle = stop
        photo()
    }

    /// Looks back in place and forward again, a photo every 5°.
    mutating func lookBack(_ degrees: Float) {
        for pan in stride(from: Float(-5), through: -degrees, by: -5) { photo(pan: pan) }
        for pan in stride(from: 5 - degrees, through: 0, by: 5) { photo(pan: pan) }
    }
}

final class LoopCounterTests: XCTestCase {
    private func walked(radius: Float = 1, _ steps: (inout LoopWalk) -> Void) -> [Int] {
        var walk = LoopWalk(radius: radius)
        steps(&walk)
        return [walk.counter.ended, walk.counter.counted]
    }

    func testAFullCircleEitherWayIsALoop() {
        XCTAssertEqual(walked { $0.walk(to: 365) }, [1, 1])
        XCTAssertEqual(walked { $0.walk(to: -365) }, [1, 1], "the other way round")
        XCTAssertEqual(walked { $0.walk(to: 1085) }, [3, 3])
        XCTAssertEqual(walked { $0.walk(to: 715) }, [1, 2], "nearly twice round")
        XCTAssertEqual(walked { $0.walk(to: -730) }, [2, 2])
        XCTAssertEqual(walked(radius: 0.5) { $0.walk(to: 365) }, [1, 1], "close in")
        XCTAssertEqual(walked { $0.walk(to: 365); $0.radius = 0.75; $0.walk(to: 725); $0.radius = 0.5; $0.walk(to: 1085) }, [3, 3], "each loop a step closer")
        XCTAssertEqual(walked { $0.walk(to: 730, step: 30) }, [2, 2], "photos half a metre apart")
    }

    func testTheCShapeIsNoLoopAndTheReviewCountsALoopFrom300Degrees() {
        XCTAssertEqual(walked { $0.walk(to: 250) }, [0, 0], "alpha.7's walk around the front, from rear wheel to rear wheel")
        XCTAssertEqual(walked { $0.walk(to: 180); $0.walk(to: 0); $0.walk(to: 180) }, [0, 0], "there, back and there again")
        XCTAssertEqual(walked { $0.walk(to: 295) }, [0, 0])
        XCTAssertEqual(walked { $0.walk(to: 305) }, [0, 1], "a few steps short of where it began: the cues wait, the review counts it")
        XCTAssertEqual(walked { $0.walk(to: 305); $0.walk(to: 200) }, [0, 1], "walking back takes no loop away")
        XCTAssertEqual(walked { $0.walk(to: 365); $0.walk(to: 670) }, [1, 2])
    }

    func testAStretchWithoutPhotosAddsNoTurn() {
        XCTAssertEqual(walked { $0.walk(to: 180); $0.hurry(to: 300); $0.walk(to: 365) }, [0, 0], "120° hurried, so only 245° have photos")
        XCTAssertEqual(walked { $0.walk(to: 180); $0.hurry(to: 300); $0.walk(to: 485) }, [1, 1], "the loop ends once 360° have them")
        XCTAssertEqual(walked { $0.walk(to: 180); $0.hurry(to: 270); $0.walk(to: 365) }, [1, 1], "a stretch of 90° still turns")
    }

    func testLookingBackDoesNotEndOrUndoALoop() {
        XCTAssertEqual(walked { $0.walk(to: 160); $0.lookBack(70); $0.walk(to: 365) }, [1, 1], "70° back in place, then on")
        XCTAssertEqual(walked { $0.walk(to: 150); $0.walk(to: 127); $0.walk(to: 365) }, [1, 1], "0.4 m back on foot to redo a part, then on")
        XCTAssertEqual(walked { $0.walk(to: 310); $0.lookBack(70) }, [0, 1])
    }

    func testTurningOnTheSpotIsNoLoop() {
        let spin = { (walk: inout LoopWalk) in for pan in stride(from: Float(5), through: 720, by: 5) { walk.photo(pan: pan) } }
        XCTAssertEqual(walked(spin), [0, 0], "twice round with the phone on the body's axis")
        XCTAssertEqual(walked { spin(&$0); $0.walk(to: 365) }, [1, 1], "and the turns are not kept for the walk that follows")

        // Held out 0.4 m, the phone walks 2.5 m in a full turn, but the same way it turns. Around a bike it walks the other way.
        var counter = LoopCounter()
        for degrees in stride(from: Float(0), through: 720, by: 5) {
            let angle = degrees * .pi / 180
            counter.add(heading: degrees, position: SIMD2(0.4 * sin(angle), 0.4 * cos(angle)))
        }
        XCTAssertEqual([counter.ended, counter.counted], [0, 0])
    }

    /// Once round a 1.8 m bike, `distance` from it and facing it all the way: along one side, round the front, along the other
    /// side and round the rear.
    private func hug(_ distance: Float, rear: Bool = true) -> [(heading: Float, position: SIMD2<Float>)] {
        var path: [(heading: Float, position: SIMD2<Float>)] = []
        for k in 0...18 { path.append((180, SIMD2(Float(k) / 10 - 0.9, distance))) }
        for k in 1...17 {
            let angle = Float(k) * 10 * .pi / 180
            path.append((180 + Float(k) * 10, SIMD2(0.9 + distance * sin(angle), distance * cos(angle))))
        }
        for k in 0...18 { path.append((0, SIMD2(0.9 - Float(k) / 10, -distance))) }
        guard rear else { return path }
        for k in 1...17 {
            let angle = Float(k) * 10 * .pi / 180
            path.append((Float(k) * 10, SIMD2(-0.9 - distance * sin(angle), -distance * cos(angle))))
        }
        return path
    }

    func testHuggingTheBikeALoopEndsBackWhereItBegan() {
        // The phone faces the same way all along a side, and turns only at the two ends.
        let walks = [(hug(0.5) + hug(0.5) + hug(0.5).prefix(1), [2, 2]), (hug(0.3) + hug(0.3).prefix(1), [1, 1]),
                     (hug(0.3, rear: false) + hug(0.3, rear: false).reversed(), [0, 0])]
        for (path, counts) in walks {
            var counter = LoopCounter()
            for photo in path {
                let before = (counter.ended, counter.counted)
                counter.add(heading: photo.heading, position: photo.position)
                XCTAssert(counter.ended >= before.0 && counter.counted >= before.1, "neither count goes down")
            }
            XCTAssertEqual([counter.ended, counter.counted], counts)
        }
    }

    func testAPhotoLookingDownChangesNothing() {
        var walk = LoopWalk()
        walk.walk(to: 290)
        // Its heading is noise: level, the same photo would take the turn past 300°.
        walk.photo(pan: 90, pitch: -80)
        XCTAssertEqual(walk.counter.counted, 0)
        walk.walk(to: 295)
        XCTAssertEqual(walk.counter.counted, 0)
        walk.walk(to: 305)
        XCTAssertEqual(walk.counter.counted, 1)

        var level = LoopWalk()
        level.walk(to: 290)
        level.photo(pan: 90, pitch: -35)
        XCTAssertEqual(level.counter.counted, 1, "tilted like pass 1, it counts")
    }
}
