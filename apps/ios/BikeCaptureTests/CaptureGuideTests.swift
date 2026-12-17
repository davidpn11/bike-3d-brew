import XCTest
@testable import BikeCapture

final class CaptureGuideTests: XCTestCase {
    private let passes = CaptureGuide.passes
    private let parts = CaptureGuide.closeUps

    func testSegmentsRunFourPassesFromTheTopDownThenElevenPartsWithStableIds() {
        XCTAssertEqual(passes.map(\.id), ["orbit-top", "orbit-saddle", "orbit-hub", "pass-low"], "the ids are older than the order")
        XCTAssertEqual(passes.map(\.title), ["Pass 1 · high, looking down", "Pass 2 · saddle height", "Pass 3 · hub height", "Pass 4 · low, looking up"])
        XCTAssertEqual(parts.map(\.id), ["derailleur", "crankset", "front-hub", "cockpit-top", "cockpit-front", "fork-crown", "head-tube", "front-brake", "rear-brake", "rear-hub", "cassette"])
        var guide = CaptureGuide()
        XCTAssertEqual(guide.stage, .setup)
        guide.start(at: 0)
        XCTAssertEqual(guide.current, passes[0])
        XCTAssertFalse(guide.isCloseUp)
        XCTAssertEqual(guide.total, 15)
    }

    func testTickingTheCurrentPassMovesOnAndTheFourthLeadsToTheCloseUps() {
        var guide = CaptureGuide()
        guide.start(at: 0)
        for (index, pass) in passes.enumerated() {
            XCTAssertFalse(guide.recordFrame(in: pass, at: Double(index) * 10 + 1))
            XCTAssertTrue(guide.toggle(pass, at: Double(index + 1) * 10))
        }
        XCTAssertEqual(guide.current, parts[0], "no rear pass: the close-ups follow pass 4")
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
        XCTAssertEqual(CaptureGuide.segments.filter { !guide.isDone($0) }.map(\.id), ["crankset", "front-hub", "cockpit-top", "cockpit-front", "fork-crown", "head-tube", "front-brake", "rear-brake", "rear-hub", "cassette"])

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

    func testEveryCloseUpSaysWhereToStartHowFarAndWhichWay() throws {
        XCTAssertTrue(CloseUpHold.range.contains(CloseUpHold.distance))
        XCTAssertTrue(CloseUpHold.range.contains(2 * 0.3048), "two feet are inside the band where the ring fills")
        XCTAssertFalse(CloseUpHold.range.contains(0.3048), "one foot is not")
        XCTAssertEqual(CloseUpHold.distanceLabel, "2 feet (\(Int(CloseUpHold.distance * 100)) cm)")
        XCTAssertTrue(CaptureGuide.closeUpMethod.contains(CloseUpHold.distanceLabel))
        XCTAssertTrue(CaptureGuide.closeUpMethod.contains("\(CaptureGuide.closeUpPhotos) photos"))
        for part in parts {
            XCTAssertTrue(part.detail.hasPrefix("Start "), part.id)
            XCTAssertNotEqual(part.detail.contains("chain side"), part.detail.contains("brake side"), "one side of the bike: \(part.id)")
            guard part.direction != .up else { continue }
            XCTAssertTrue(part.detail.contains("Small steps to the \(part.direction.rawValue)"), part.id)
            XCTAssertEqual(CaptureGuide.move(for: part), "Small step to the \(part.direction.rawValue)")
        }
        XCTAssertEqual(parts.filter { $0.direction == .left }.map(\.id), ["cockpit-front", "head-tube"], "the walk turns back twice, in front of the bike")
        let cassette = try XCTUnwrap(parts.last)
        XCTAssertEqual(parts.filter { $0.direction == .up }, [cassette], "only the cassette is taken in line with its cogs, going up")
        XCTAssertTrue(cassette.detail.hasSuffix("Raise it a little for each photo, up and over the wheel."))
        XCTAssertEqual(CaptureGuide.move(for: cassette), "Raise the phone a little")
    }

    func testTheCloseUpHintNamesThePhotoBeingTakenAndItsMove() {
        var guide = CaptureGuide()
        guide.start(at: 0)
        guide.goBack(to: parts[0], at: 1)
        XCTAssertEqual(guide.photoLine(for: parts[0]),
                       "Photo 1 of 5 · about 2 feet (60 cm) away\nStart behind the rear wheel, on the chain side. Small steps to the right, around the part.")
        _ = guide.recordFrame(in: parts[0], at: 2)
        XCTAssertEqual(guide.photoLine(for: parts[0]), "Photo 2 of 5 · small step to the right")
        for _ in 1...3 { _ = guide.recordFrame(in: parts[0], at: 3) }
        XCTAssertEqual(guide.photoLine(for: parts[0]), "Photo 5 of 5 · small step to the right")
        XCTAssertTrue(guide.recordFrame(in: parts[0], at: 4))
        XCTAssertEqual(guide.photoLine(for: parts[0]), "Photo 5 of 5 · small step to the right", "a late frame names no sixth photo")
        _ = guide.recordFrame(in: parts[4], at: 5)
        XCTAssertEqual(guide.photoLine(for: parts[4]), "Photo 2 of 5 · small step to the left")
        _ = guide.recordFrame(in: parts[10], at: 6)
        XCTAssertEqual(guide.photoLine(for: parts[10]), "Photo 2 of 5 · raise the phone a little")
    }

    /// The phone walks round the bike from `from` turns to `to` turns, a photo every 5°.
    private func walk(_ guide: inout CaptureGuide, _ item: CaptureGuide.Item, from: Float = 0, to: Float) {
        for step in Int(from * 72)...Int(to * 72) { _ = guide.recordFrame(in: item, at: 1, camera: LoopWalk.camera(at: Float(step) * 5)) }
    }

    func testEveryPassCountsFullCirclesAndTheLineNamesTheLoopBeingWalked() {
        XCTAssertEqual([CaptureGuide.enoughLoops, CaptureGuide.suggestedLoops, CaptureGuide.voicedLoops], [2, 3, 4])
        for pass in passes {
            XCTAssertTrue(pass.detail.hasSuffix(CaptureGuide.loopsTip), pass.id)
            XCTAssertTrue(pass.detail.localizedCaseInsensitiveContains("full circles"), pass.id)
        }
        var guide = CaptureGuide()
        guide.start(at: 0)
        XCTAssertEqual(guide.loopsLine(for: passes[0]), "Loop 1 of 3")
        XCTAssertEqual(guide.loops(for: passes[0]), 0)
        XCTAssertNil(guide.loopsLine(for: parts[0]))

        walk(&guide, passes[0], to: 0.75)
        XCTAssertEqual(guide.loops(for: passes[0]), 0, "three quarters round, alpha.7's C shape, is no loop")
        walk(&guide, passes[0], from: 0.75, to: 0.9)
        XCTAssertEqual(guide.loopsLine(for: passes[0]), "Loop 1 of 3", "the line and the voice wait for the full circle")
        XCTAssertEqual(guide.endedLoops(for: passes[0]), 0)
        XCTAssertEqual(guide.loops(for: passes[0]), 1, "the review counts a loop that is nearly round")
        XCTAssertTrue(guide.hasFewLoops(passes[0]))
        walk(&guide, passes[1], to: 1.9)
        XCTAssertEqual(guide.loopsLine(for: passes[1]), "Loop 2 of 3")
        XCTAssertEqual(guide.loops(for: passes[1]), 2)
        XCTAssertFalse(guide.hasFewLoops(passes[1]))
        walk(&guide, passes[2], to: 2.05)
        XCTAssertEqual(guide.loopsLine(for: passes[2]), "Loop 3 of 3, then tick the pass")
        XCTAssertEqual(guide.loops(for: passes[2]), 2)
        walk(&guide, passes[3], to: 3.05)
        XCTAssertEqual(guide.loopsLine(for: passes[3]), "Loop 4, then tick the pass")
        walk(&guide, passes[3], from: 3.05, to: 5.05)
        XCTAssertEqual(guide.loopsLine(for: passes[3]), "Loop 6, then tick the pass")
        XCTAssertEqual(guide.endedLoops(for: passes[3]), 5)
        XCTAssertEqual(guide.loops(for: passes[0]), 1, "each pass has its own count")

        walk(&guide, parts[0], to: 3)
        XCTAssertNil(guide.loops(for: parts[0]))
        XCTAssertNil(guide.endedLoops(for: parts[0]))
        XCTAssertFalse(guide.hasFewLoops(parts[0]), "no loops are asked of a close-up")
    }

    func testGoingBackToATickedPassKeepsItsLoopsAndUnticksIt() {
        var guide = CaptureGuide()
        guide.start(at: 0)
        walk(&guide, passes[0], to: 0.9)
        XCTAssertTrue(guide.toggle(passes[0], at: 2), "the tick works with any number of loops")
        guide.review()
        XCTAssertTrue(guide.isDone(passes[0]) && guide.hasFewLoops(passes[0]), "the review shows it as a gap")
        guide.goBack(to: passes[0], at: 3)
        XCTAssertEqual(guide.current, passes[0])
        XCTAssertEqual(guide.loops(for: passes[0]), 1)
        XCTAssertFalse(guide.isDone(passes[0]))
        walk(&guide, passes[0], from: 0.9, to: 1.9)
        XCTAssertEqual(guide.loops(for: passes[0]), 2, "the walk carries on from where the pass stopped")
        XCTAssertEqual(guide.loopsLine(for: passes[0]), "Loop 2 of 3")
        XCTAssertTrue(guide.toggle(passes[0], at: 5), "one tap ticks it again and moves on")
        XCTAssertEqual(guide.current, passes[1])
        XCTAssertEqual(guide.checklist[0].startedAt, 0)
        XCTAssertEqual(guide.checklist[0].checkedAt, 5)
    }

    func testRecordsWithoutTickTimesStillDecode() throws {
        let json = #"{"id":"orbit-hub","label":"Pass 1","done":true,"pass":1}"#
        let item = try JSONDecoder().decode(BikeRecord.ChecklistItem.self, from: Data(json.utf8))
        XCTAssertEqual(item.pass, 1)
        XCTAssertNil(item.kind)
        XCTAssertNil(item.checkedAt)
    }
}
