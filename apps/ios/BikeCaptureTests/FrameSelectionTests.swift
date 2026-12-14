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
        XCTAssertTrue(first.shouldSave(after: nil, trackingNormal: true, hasDepth: true, shutter: false))
        XCTAssertFalse(frame(0.49, distance: 0.1).shouldSave(after: first, trackingNormal: true, hasDepth: true, shutter: false))
        XCTAssertFalse(frame(2, distance: 0.01, degrees: 1).shouldSave(after: first, trackingNormal: true, hasDepth: true, shutter: false))
        XCTAssertTrue(frame(0.5, distance: 0.05).shouldSave(after: first, trackingNormal: true, hasDepth: true, shutter: false))
        XCTAssertTrue(frame(0.5, degrees: 4).shouldSave(after: first, trackingNormal: true, hasDepth: true, shutter: false))
    }

    func testSteadyMeansHandShakeNotWalking() {
        let previous = frame(0)
        XCTAssertTrue(frame(1.0 / 60, distance: 0.001, degrees: 0.05).isSteady(since: previous))
        XCTAssertFalse(frame(1.0 / 60, distance: 0.005).isSteady(since: previous), "walking at 0.3 m/s")
        XCTAssertFalse(frame(1.0 / 60, degrees: 0.3).isSteady(since: previous), "turning at 18°/s")
        XCTAssertFalse(frame(0, distance: 0).isSteady(since: previous), "no elapsed time")
    }

    func testShutterBypassesMotionAndCadenceButRequiresTrackingAndDepth() {
        let first = frame(0)
        let next = frame(0.1)
        XCTAssertTrue(next.shouldSave(after: first, trackingNormal: true, hasDepth: true, shutter: true))
        XCTAssertFalse(next.shouldSave(after: first, trackingNormal: false, hasDepth: true, shutter: true))
        XCTAssertFalse(next.shouldSave(after: first, trackingNormal: true, hasDepth: false, shutter: true))
    }
}

final class CloseUpCheckTests: XCTestCase {
    func testFarEnoughOrUnknownDistanceSaves() {
        XCTAssertEqual(CloseUpCheck.decide(distance: 0.4, warnedAt: nil, now: 10), .save)
        XCTAssertEqual(CloseUpCheck.decide(distance: 1.2, warnedAt: nil, now: 10), .save)
        XCTAssertEqual(CloseUpCheck.decide(distance: nil, warnedAt: nil, now: 10), .save)
    }

    func testTooCloseWarnsThenAnotherTapWithinWindowSaves() {
        XCTAssertEqual(CloseUpCheck.decide(distance: 0.25, warnedAt: nil, now: 10), .warn)
        XCTAssertEqual(CloseUpCheck.decide(distance: 0.25, warnedAt: 10, now: 12), .save)
        XCTAssertEqual(CloseUpCheck.decide(distance: 0.25, warnedAt: 10, now: 15.01), .warn)
    }
}
