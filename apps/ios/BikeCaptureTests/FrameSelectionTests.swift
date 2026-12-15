import simd
import XCTest
@testable import BikeCapture

final class FrameSelectionTests: XCTestCase {
    private func frame(_ time: Double, distance: Float = 0, degrees: Float = 0) -> FrameSelection {
        var transform = simd_float4x4(simd_quatf(angle: degrees * .pi / 180, axis: SIMD3<Float>(0, 1, 0)))
        transform.columns.3.x = distance
        return FrameSelection(time: time, transform: transform)
    }

    func testAutomaticFrameNeedsTrackingDepthAndEnoughMotion() {
        let first = frame(0)
        XCTAssertTrue(first.shouldSave(after: nil, trackingNormal: true, hasDepth: true))
        XCTAssertFalse(frame(0.49, distance: 0.1).shouldSave(after: first, trackingNormal: true, hasDepth: true))
        XCTAssertFalse(frame(2, distance: 0.01, degrees: 1).shouldSave(after: first, trackingNormal: true, hasDepth: true))
        XCTAssertTrue(frame(0.5, distance: 0.05).shouldSave(after: first, trackingNormal: true, hasDepth: true))
        XCTAssertTrue(frame(0.5, degrees: 4).shouldSave(after: first, trackingNormal: true, hasDepth: true))
    }

    func testSteadyMeansHandShakeNotWalking() {
        let previous = frame(0)
        XCTAssertTrue(frame(1.0 / 60, distance: 0.001, degrees: 0.05).isSteady(since: previous))
        XCTAssertFalse(frame(1.0 / 60, distance: 0.005).isSteady(since: previous), "walking at 0.3 m/s")
        XCTAssertFalse(frame(1.0 / 60, degrees: 0.3).isSteady(since: previous), "turning at 18°/s")
        XCTAssertFalse(frame(0, distance: 0).isSteady(since: previous), "no elapsed time")
    }
}

final class CloseUpHoldTests: XCTestCase {
    private func frame(_ time: Double, x: Float = 0) -> FrameSelection {
        var transform = matrix_identity_float4x4
        transform.columns.3.x = x
        return FrameSelection(time: time, transform: transform)
    }

    private func progress(_ state: CloseUpHold.State) -> Double {
        if case .holding(let progress) = state { progress } else { -1 }
    }

    func testRingFillsOverTheHoldAndToleratesTremorButNotDrift() {
        var hold = CloseUpHold()
        XCTAssertEqual(hold.update(frame(0), distance: 0.5), .holding(0))
        XCTAssertEqual(progress(hold.update(frame(0.3, x: 0.003), distance: 0.5)), 0.5, accuracy: 1e-9)
        XCTAssertEqual(hold.update(frame(0.6, x: -0.002), distance: nil), .holding(1), "no centre depth counts as in range")
        XCTAssertEqual(hold.update(frame(0.7, x: 0.08), distance: 0.5), .holding(0), "drifting 8 cm starts over")
        XCTAssertEqual(progress(hold.update(frame(1.0, x: 0.08), distance: 0.5)), 0.5, accuracy: 1e-9)
    }

    func testOutsideTheFocusBandEmptiesTheRing() {
        var hold = CloseUpHold()
        _ = hold.update(frame(0), distance: 0.5)
        XCTAssertEqual(hold.update(frame(0.3), distance: 0.35), .tooClose)
        XCTAssertEqual(hold.update(frame(0.4), distance: 0.5), .holding(0))
        XCTAssertEqual(hold.update(frame(0.5), distance: 0.8), .tooFar)
        XCTAssertEqual(hold.update(frame(0.6), distance: 0.4), .holding(0))
        hold.reset()
        XCTAssertEqual(hold.update(frame(0.9), distance: 0.7), .holding(0))
    }
}
