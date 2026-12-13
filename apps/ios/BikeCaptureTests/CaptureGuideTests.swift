import XCTest
@testable import BikeCapture

final class CaptureGuideTests: XCTestCase {
    func testPassesCanBeCheckedOutOfOrderAndUncheckedWithoutCountingShotsTwice() {
        var guide = CaptureGuide()
        let hub = CaptureGuide.passes[0]
        let saddle = CaptureGuide.passes[1]
        let top = CaptureGuide.passes[2]

        guide.toggle(saddle, totalShots: 10)
        XCTAssertEqual(guide.nextPass, hub)
        XCTAssertEqual(guide.shotCount(for: saddle, totalShots: 15), 10)
        XCTAssertEqual(guide.shotCount(for: hub, totalShots: 15), 5)

        guide.toggle(hub, totalShots: 15)
        guide.toggle(saddle, totalShots: 20)
        XCTAssertEqual(guide.nextPass, saddle)
        XCTAssertNil(guide.checklist[1].pass)
        XCTAssertEqual(guide.shotCount(for: saddle, totalShots: 20), 15)
        XCTAssertEqual(guide.shotCount(for: hub, totalShots: 20), 5)

        guide.toggle(saddle, totalShots: 20)
        guide.toggle(top, totalShots: 30)
        XCTAssertEqual(guide.nextPass?.id, "pass-low")
        XCTAssertEqual(guide.checklist.prefix(3).map(\.pass), [1, 2, 3])
        XCTAssertEqual(guide.checklist.prefix(3).map(\.id), ["orbit-hub", "orbit-saddle", "orbit-top"])
        XCTAssertEqual(CaptureGuide.passes.prefix(3).compactMap { guide.shotCount(for: $0, totalShots: 35) }, [5, 15, 10])
    }

    func testAdditionalFramesDoNotCheckAnyRows() {
        let guide = CaptureGuide()
        XCTAssertEqual(guide.shotCount(for: CaptureGuide.passes[0], totalShots: 500), 500)
        XCTAssertEqual(guide.done, 0)
        XCTAssertFalse(guide.checklist.contains(where: \.done))
    }

    func testCloseUpCanBeCheckedAndUncheckedIndependently() {
        var guide = CaptureGuide()
        let fork = CaptureGuide.closeUps[0]
        guide.toggle(fork, totalShots: 10)
        XCTAssertTrue(guide.isDone(fork))
        XCTAssertEqual(guide.done, 1)
        XCTAssertEqual(guide.checklist[CaptureGuide.passes.count].pass, 1)
        XCTAssertEqual(guide.nextPass, CaptureGuide.passes[0])
        guide.toggle(fork, totalShots: 15)
        XCTAssertFalse(guide.isDone(fork))
        XCTAssertNil(guide.checklist[CaptureGuide.passes.count].pass)
        XCTAssertEqual(guide.done, 0)
    }

    func testLowAndRearPassesFollowTheHorseshoePassesWithStableIds() {
        XCTAssertEqual(CaptureGuide.passes.map(\.id), ["orbit-hub", "orbit-saddle", "orbit-top", "pass-low", "pass-rear"])
        var guide = CaptureGuide()
        for item in CaptureGuide.passes.prefix(3) { guide.toggle(item, totalShots: 10) }
        XCTAssertEqual(guide.nextPass?.id, "pass-low")
        XCTAssertEqual(VoiceCues.Clip.pass(guide.nextPass), .passLow)
        guide.toggle(CaptureGuide.passes[3], totalShots: 20)
        XCTAssertEqual(VoiceCues.Clip.pass(guide.nextPass), .passRear)
        guide.toggle(CaptureGuide.passes[4], totalShots: 30)
        XCTAssertNil(guide.nextPass)
        XCTAssertEqual(VoiceCues.Clip.pass(nil), .allPassesDone)
        XCTAssertEqual(guide.checklist.prefix(5).map(\.pass), [1, 2, 3, 4, 5])
        XCTAssertEqual(guide.total, CaptureGuide.passes.count + CaptureGuide.closeUps.count)
    }
}
