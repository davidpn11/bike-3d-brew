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

    func testThereAndBackEachSweepIsALoopThatEndsOnTheWayBack() {
        XCTAssertEqual(walked { $0.walk(to: 180); $0.walk(to: 0); $0.walk(to: 180) }, [2, 3])
        XCTAssertEqual(walked { $0.walk(to: 250); $0.walk(to: 0); $0.walk(to: 250); $0.walk(to: 0) }, [3, 4])
        XCTAssertEqual(walked { $0.walk(to: 177); $0.walk(to: 0) }, [1, 2])
        XCTAssertEqual(walked { $0.walk(to: -177); $0.walk(to: 0) }, [1, 2], "starting the other way round")
        XCTAssertEqual(walked { $0.walk(to: 130); $0.walk(to: 0); $0.walk(to: 130) }, [2, 3], "a tight space")
        XCTAssertEqual(walked(radius: 0.5) { $0.walk(to: 200); $0.walk(to: 0) }, [1, 2], "close in, the way back takes more of the arc to show")
        XCTAssertEqual(walked { $0.walk(to: 200); $0.radius = 0.75; $0.walk(to: 0); $0.radius = 0.5; $0.walk(to: 200) }, [2, 3], "each loop a step closer")
    }

    func testAnArcCountsOnceItIsWideEnoughButEndsNothing() {
        XCTAssertEqual(walked { $0.walk(to: 110) }, [0, 0])
        XCTAssertEqual(walked { $0.walk(to: 130) }, [0, 1])
        XCTAssertEqual(walked { $0.walk(to: 250) }, [0, 1], "the cues wait for the turn, so the rear of the bike gets its photos")
        XCTAssertEqual(walked { $0.walk(to: 110); $0.walk(to: 0); $0.walk(to: 110) }, [0, 0], "a narrow arc is no loop")
    }

    func testAFullTurnOneWayEndsALoop() {
        XCTAssertEqual(walked { $0.walk(to: 715) }, [1, 2], "a free-standing bike walked in circles, nearly twice round")
        XCTAssertEqual(walked { $0.walk(to: -730) }, [2, 2])
    }

    func testAStretchWithoutPhotosIsNoSweep() {
        XCTAssertEqual(walked { $0.walk(to: 180); $0.hurry(to: 0); $0.walk(to: 180); $0.hurry(to: 0); $0.walk(to: 180) }, [2, 3],
                       "the same way three times, hurrying back to the start")
        XCTAssertEqual(walked { $0.walk(to: 250); $0.hurry(to: 0); $0.walk(to: 250) }, [1, 2])
        XCTAssertEqual(walked { $0.walk(to: 110); $0.hurry(to: 0); $0.walk(to: 110) }, [0, 0], "the way back doesn't widen a narrow arc")
        XCTAssertEqual(walked { $0.walk(to: 210, step: 30) }, [0, 1], "photos half a metre apart still sweep")
    }

    func testLookingBackDoesNotEndALoop() {
        XCTAssertEqual(walked { $0.walk(to: 160); $0.lookBack(70); $0.walk(to: 220) }, [0, 1], "70° back in place, then on")
        XCTAssertEqual(walked { $0.walk(to: 150); $0.walk(to: 127); $0.walk(to: 200) }, [0, 1], "0.4 m back on foot to redo a part, then on")
        XCTAssertEqual(walked {
            $0.walk(to: 150)
            for k in 1...12 {
                $0.angle += 5
                $0.photo(pan: -60 * sin(.pi * Float(k) / 12))
            }
            $0.walk(to: 250)
        }, [0, 1], "60° back while walking on")
        XCTAssertEqual(walked { $0.walk(to: 180); $0.lookBack(70); $0.walk(to: 0) }, [1, 2], "the walk back after it still ends the loop")
    }

    func testTurningInPlaceIsNoLoop() {
        XCTAssertEqual(walked { for pan in stride(from: Float(5), through: 130, by: 5) { $0.photo(pan: pan) } }, [0, 0])
        XCTAssertEqual(walked { for pan in stride(from: Float(5), through: 720, by: 5) { $0.photo(pan: pan) } }, [0, 0], "twice round")
    }

    /// Along one side of a 1.8 m bike, round its front and along the other side, `distance` from it and facing it all the way.
    private func hug(_ distance: Float) -> [(heading: Float, position: SIMD2<Float>)] {
        var path: [(heading: Float, position: SIMD2<Float>)] = []
        for k in 0...18 { path.append((180, SIMD2(Float(k) / 10 - 0.9, distance))) }
        for k in 1...17 {
            let angle = Float(k) * 10 * .pi / 180
            path.append((180 + Float(k) * 10, SIMD2(0.9 + distance * sin(angle), distance * cos(angle))))
        }
        for k in 0...18 { path.append((0, SIMD2(0.9 - Float(k) / 10, -distance))) }
        return path
    }

    func testHuggingTheBikeALoopEndsOnTheWayBackAlongItsSide() {
        // The phone faces the same way all along a side, so only walking sideways shows the way back there.
        let walks = [(hug(0.5) + hug(0.5).reversed() + hug(0.5), [2, 3]), (hug(0.3) + hug(0.3).reversed(), [1, 2])]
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
        walk.walk(to: 100)
        // Its heading is noise: level, the same photo would widen the sweep to 190°.
        walk.photo(pan: 90, pitch: -80)
        XCTAssertEqual(walk.counter.counted, 0)
        walk.walk(to: 110)
        XCTAssertEqual(walk.counter.counted, 0)
        walk.walk(to: 130)
        XCTAssertEqual(walk.counter.counted, 1)

        var level = LoopWalk()
        level.walk(to: 100)
        level.photo(pan: 90, pitch: -35)
        XCTAssertEqual(level.counter.counted, 1, "tilted like pass 3, it counts")
    }
}
