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

    func testTicksClaimTheFramesSinceTheLastTickAndTagThem() throws {
        var guide = CaptureGuide()
        let hub = CaptureGuide.passes[0]
        let derailleur = try XCTUnwrap(CaptureGuide.closeUps.first { $0.id == "derailleur" })
        guide.toggle(hub, totalShots: 3, at: 40)
        guide.toggle(derailleur, totalShots: 5, at: 52.5)

        let pass = guide.checklist[0]
        XCTAssertEqual(pass.kind, "pass")
        XCTAssertEqual(pass.startedAt, 0)
        XCTAssertEqual(pass.checkedAt, 40)
        XCTAssertEqual(pass.frames, 3)
        let closeUp = try XCTUnwrap(guide.checklist.first { $0.id == "derailleur" })
        XCTAssertEqual(closeUp.kind, "closeUp")
        XCTAssertEqual(closeUp.startedAt, 40)
        XCTAssertEqual(closeUp.checkedAt, 52.5)
        XCTAssertEqual(closeUp.frames, 2)
        XCTAssertNil(guide.checklist[1].checkedAt)
        XCTAssertNil(guide.checklist[1].frames)
        XCTAssertEqual(guide.checklist[1].kind, "pass")

        let samples = (1...6).map { PosesFile.Sample(sample: $0, transform: []) }
        let tagged = guide.tagged(samples)
        XCTAssertEqual(tagged.map(\.segment), ["orbit-hub", "orbit-hub", "orbit-hub", "derailleur", "derailleur", nil])
        XCTAssertEqual(tagged.map(\.closeUp), [nil, nil, nil, true, true, nil])

        // Unchecking releases the frames to the next tick, which starts at the tick still standing.
        guide.toggle(derailleur, totalShots: 6, at: 60)
        guide.toggle(CaptureGuide.passes[1], totalShots: 6, at: 70)
        XCTAssertEqual(guide.checklist[1].startedAt, 40)
        XCTAssertEqual(guide.checklist[1].frames, 3)
        XCTAssertNil(guide.tagged(samples)[3].closeUp)
    }

    func testRecordsWithoutTickTimesStillDecode() throws {
        let json = #"{"id":"orbit-hub","label":"Pass 1","done":true,"pass":1}"#
        let item = try JSONDecoder().decode(BikeRecord.ChecklistItem.self, from: Data(json.utf8))
        XCTAssertEqual(item.pass, 1)
        XCTAssertNil(item.kind)
        XCTAssertNil(item.checkedAt)
    }
}
