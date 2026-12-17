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

final class StillPhotoTests: XCTestCase {
    private func frame(_ time: Double, x: Float = 0, degrees: Float = 0) -> FrameSelection {
        var transform = simd_float4x4(simd_quatf(angle: degrees * .pi / 180, axis: SIMD3<Float>(0, 1, 0)))
        transform.columns.3.x = x
        return FrameSelection(time: time, transform: transform)
    }

    func testAStillPhoneGetsAPhotoAfterTwoSecondsWhateverTheMovementRuleSays() {
        XCTAssertEqual(StillPhoto.seconds, 2)
        var still = StillPhoto()
        XCTAssertFalse(still.isDue(frame(0), moved: true), "the wait begins")
        still.saved(frame(0), fallback: false)
        XCTAssertFalse(frame(1.9, x: 0.01).shouldSave(after: frame(0), trackingNormal: true, hasDepth: true), "1 cm on, the usual rule saves nothing")
        XCTAssertFalse(still.isDue(frame(1.9, x: 0.01), moved: false))
        XCTAssertTrue(still.isDue(frame(2, x: 0.01), moved: false), "2 s in one place")
        XCTAssertTrue(still.isDue(frame(2.1, x: 0.01), moved: false), "it stays due until the phone is steady enough for the photo")
        still.saved(frame(2.1, x: 0.01), fallback: true)
        XCTAssertFalse(still.isDue(frame(4, x: 0.01), moved: false), "the wait starts again at each photo")
        XCTAssertTrue(still.isDue(frame(4.5, x: 0.01), moved: false))
    }

    func testItStopsAfterThreeInOnePlaceUntilThePhoneMoves() {
        XCTAssertEqual(StillPhoto.limit, 3)
        XCTAssertLessThan(1 + StillPhoto.limit, CaptureGuide.closeUpPhotos, "one place can't fill a close-up")
        var still = StillPhoto()
        still.saved(frame(0), fallback: false)
        for photo in 1...3 {
            XCTAssertTrue(still.isDue(frame(Double(photo) * 2), moved: false), "\(photo)")
            still.saved(frame(Double(photo) * 2), fallback: true)
        }
        XCTAssertFalse(still.isDue(frame(600), moved: false), "a phone left on a table for ten minutes saves 3 more photos, not 300")

        XCTAssertFalse(still.isDue(frame(601, x: 0.3), moved: true), "a step makes a new place and a new wait")
        XCTAssertTrue(still.isDue(frame(603, x: 0.3), moved: true), "as in a close-up outside the focus band, where the usual rule saves nothing")
        for photo in 0...2 {
            XCTAssertTrue(still.isDue(frame(603 + Double(photo) * 2, x: 0.3), moved: photo == 0), "\(photo)")
            still.saved(frame(603 + Double(photo) * 2, x: 0.3), fallback: true)
        }
        XCTAssertFalse(still.isDue(frame(609, x: 0.3), moved: false), "three there too")
    }

    func testMovingOnOrAPauseStartsTheWaitAgainAndAShakyHoldDoesNot() {
        var still = StillPhoto()
        still.saved(frame(0), fallback: false)
        XCTAssertFalse(still.isDue(frame(1.5, x: 0.25), moved: true), "a small step of 25 cm is another place")
        XCTAssertFalse(still.isDue(frame(3, x: 0.27), moved: true))
        XCTAssertTrue(still.isDue(frame(3.5, x: 0.4, degrees: 10), moved: true), "15 cm and 10° of sway is still one place")
        XCTAssertFalse(still.isDue(frame(3.6, x: 0.27, degrees: 15), moved: true), "turned 15° away is not")
        still.reset()
        XCTAssertFalse(still.isDue(frame(10, x: 0.27, degrees: 15), moved: true), "after an intro or lost tracking the wait begins again")
        XCTAssertTrue(still.isDue(frame(12, x: 0.27, degrees: 15), moved: true))
    }
}
