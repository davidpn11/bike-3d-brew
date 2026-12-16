import XCTest
@testable import BikeCapture

final class CaptureGuideTests: XCTestCase {
    private let passes = CaptureGuide.passes
    private let parts = CaptureGuide.closeUps

    func testSegmentsRunPassesThenEightPartsWithStableIds() {
        XCTAssertEqual(passes.map(\.id), ["orbit-hub", "orbit-saddle", "orbit-top", "pass-low", "pass-rear"])
        XCTAssertEqual(parts.map(\.id), ["derailleur", "crankset", "cockpit", "fork-crown", "front-hub", "front-brake", "rear-brake", "rear-hub"])
        var guide = CaptureGuide()
        XCTAssertEqual(guide.stage, .setup)
        guide.start(at: 0)
        XCTAssertEqual(guide.current, passes[0])
        XCTAssertFalse(guide.isCloseUp)
        XCTAssertEqual(guide.total, 13)
    }

    func testTickingTheCurrentPassMovesOnAndSkipDoesNotTick() {
        var guide = CaptureGuide()
        guide.start(at: 0)
        for (index, pass) in passes.prefix(4).enumerated() {
            XCTAssertTrue(guide.recordFrame(in: pass, at: Double(index) * 10 + 1) == false)
            XCTAssertTrue(guide.toggle(pass, at: Double(index + 1) * 10))
        }
        XCTAssertEqual(guide.current, passes[4])
        guide.next(at: 45)
        XCTAssertFalse(guide.isDone(passes[4]))
        XCTAssertEqual(guide.current, parts[0])
        XCTAssertTrue(guide.isCloseUp)
        XCTAssertEqual(guide.completedPasses, 4)

        let saddle = guide.checklist[1]
        XCTAssertEqual(saddle.kind, "pass")
        XCTAssertEqual(saddle.pass, 2)
        XCTAssertEqual(saddle.startedAt, 10)
        XCTAssertEqual(saddle.checkedAt, 20)
        XCTAssertEqual(saddle.frames, 1)
        XCTAssertNil(guide.checklist[4].checkedAt)
        XCTAssertEqual(guide.checklist[4].startedAt, 40)
        XCTAssertNil(guide.checklist[4].frames)
    }

    func testAPartTicksItselfAtTheFifthPhoto() {
        var guide = CaptureGuide()
        guide.start(at: 0)
        guide.goBack(to: parts[0], at: 100)
        for photo in 1...4 { XCTAssertFalse(guide.recordFrame(in: parts[0], at: 100 + Double(photo))) }
        XCTAssertTrue(guide.recordFrame(in: parts[0], at: 106))
        XCTAssertEqual(guide.current, parts[1])
        let derailleur = guide.checklist[passes.count]
        XCTAssertEqual(derailleur.kind, "closeUp")
        XCTAssertNil(derailleur.pass)
        XCTAssertEqual(derailleur.startedAt, 100)
        XCTAssertEqual(derailleur.checkedAt, 106)
        XCTAssertEqual(derailleur.frames, 5)
        // A frame that lands after the part moved on still counts for it, but finishes nothing.
        XCTAssertFalse(guide.recordFrame(in: parts[0], at: 107))
        XCTAssertEqual(guide.frames(for: parts[0]), 6)
    }

    func testNextPartTicksFromThreePhotosAndTheReviewListsTheGaps() {
        var guide = CaptureGuide()
        guide.start(at: 0)
        for pass in passes { guide.toggle(pass, at: 1) }
        XCTAssertEqual(guide.current, parts[0])
        for _ in 1...3 { _ = guide.recordFrame(in: parts[0], at: 2) }
        guide.next(at: 3)
        XCTAssertTrue(guide.isDone(parts[0]))
        for _ in 1...2 { _ = guide.recordFrame(in: parts[1], at: 4) }
        guide.next(at: 5)
        XCTAssertFalse(guide.isDone(parts[1]))
        for part in parts.dropFirst(2) { guide.next(at: 6); XCTAssertNotEqual(guide.current, part) }
        XCTAssertEqual(guide.stage, .review)
        XCTAssertEqual(CaptureGuide.segments.filter { !guide.isDone($0) }.map(\.id), ["crankset", "cockpit", "fork-crown", "front-hub", "front-brake", "rear-brake", "rear-hub"])

        guide.goBack(to: parts[1], at: 10)
        for photo in 1...3 { _ = guide.recordFrame(in: parts[1], at: 10 + Double(photo)) }
        XCTAssertTrue(guide.isDone(parts[1]))
        XCTAssertEqual(guide.current, parts[2], "after a gap the guide carries on with the next part not done")
        XCTAssertEqual(guide.checklist[passes.count + 1].startedAt, 3, "a part keeps the time it first started")
    }

    func testUntickingAPassLeavesTheStageAndItsFrames() {
        var guide = CaptureGuide()
        guide.start(at: 0)
        _ = guide.recordFrame(in: passes[0], at: 1)
        guide.toggle(passes[0], at: 2)
        XCTAssertFalse(guide.toggle(passes[0], at: 3))
        XCTAssertFalse(guide.isDone(passes[0]))
        XCTAssertEqual(guide.current, passes[1])
        XCTAssertEqual(guide.frames(for: passes[0]), 1)
        XCTAssertFalse(guide.toggle(parts[3], at: 4), "ticking another item doesn't move the stage")
        XCTAssertEqual(guide.current, passes[1])
        XCTAssertEqual(guide.done, 1)
    }

    func testRecordsWithoutTickTimesStillDecode() throws {
        let json = #"{"id":"orbit-hub","label":"Pass 1","done":true,"pass":1}"#
        let item = try JSONDecoder().decode(BikeRecord.ChecklistItem.self, from: Data(json.utf8))
        XCTAssertEqual(item.pass, 1)
        XCTAssertNil(item.kind)
        XCTAssertNil(item.checkedAt)
    }
}
