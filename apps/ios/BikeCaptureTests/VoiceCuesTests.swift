import AVFAudio
import SwiftUI
import XCTest
@testable import BikeCapture

final class VoiceCuesTests: XCTestCase {
    func testSameClipHasSixSecondCooldown() {
        var cues = VoiceCues()
        XCTAssertTrue(cues.canPlay(.holdStill, at: 1, current: nil))
        cues.markPlayed(.holdStill, at: 1)
        XCTAssertFalse(cues.canPlay(.holdStill, at: 6.99, current: nil))
        XCTAssertTrue(cues.canPlay(.holdStill, at: 7, current: nil))
        XCTAssertTrue(cues.canPlay(.moveBack, at: 2, current: nil))
    }

    func testOnlyHigherPriorityClipsCanInterrupt() {
        let cues = VoiceCues()
        XCTAssertFalse(cues.canPlay(.moveBack, at: 0, current: .holdStill))
        XCTAssertFalse(cues.canPlay(.holdStill, at: 0, current: .passHub))
        XCTAssertFalse(cues.canPlay(.takeStep, at: 0, current: .passTop), "\"Take a step\" waits for the step's clip")
        XCTAssertTrue(cues.canPlay(.trackingLostCloseUp, at: 0, current: .partCockpitTop))
        XCTAssertTrue(cues.canPlay(.trackingLost, at: 0, current: .passHub))
        XCTAssertTrue(cues.canPlay(.stop, at: 0, current: .trackingLost))
        XCTAssertFalse(cues.canPlay(.trackingBack, at: 0, current: .stop))
        XCTAssertFalse(cues.canPlay(.turnToPortrait, at: 0, current: .passLow), "the portrait cue waits for the step's clip")
        XCTAssertTrue(cues.canPlay(.trackingLost, at: 0, current: .turnToPortrait))
    }

    func testLoopClipsAnnounceLoopsTwoToFourAndSitBetweenTheHintsAndTheStepClips() {
        XCTAssertEqual((0...5).map(VoiceCues.Clip.loop), [nil, nil, .loopTwo, .loopThree, .loopFour, nil], "loop one has the pass's own clip")
        XCTAssertEqual(VoiceCues.Clip.loop(CaptureGuide.voicedLoops), .loopFour)
        let cues = VoiceCues()
        XCTAssertTrue(cues.canPlay(.loopTwo, at: 0, current: .moveBack), "a hint can't swallow a loop")
        XCTAssertFalse(cues.canPlay(.moveBack, at: 0, current: .loopTwo))
        XCTAssertFalse(cues.canPlay(.loopTwo, at: 0, current: .trackingBack), "tried again on the next photo")
        XCTAssertTrue(cues.canPlay(.passDone, at: 0, current: .loopFour), "ticking while \"Tick the pass after this one\" still talks")
        XCTAssertTrue(cues.canPlay(.passSaddle, at: 0, current: .loopThree))
    }

    func testTooCloseWarningIsLowPriorityAndEverySegmentHasItsOwnClip() {
        let cues = VoiceCues()
        XCTAssertFalse(cues.canPlay(.tooCloseForFocus, at: 0, current: .partCrankset))
        XCTAssertTrue(cues.canPlay(.partCrankset, at: 0, current: .tooCloseForFocus))
        let clips = CaptureGuide.segments.compactMap(VoiceCues.Clip.step)
        XCTAssertEqual(clips.count, CaptureGuide.segments.count)
        XCTAssertEqual(Set(clips).count, clips.count)
        XCTAssertEqual(CaptureGuide.passes.map(VoiceCues.Clip.step), [.passTop, .passSaddle, .passHub, .passLow], "pass one is the high pass")
        XCTAssertEqual(CaptureGuide.closeUps.count, 11)
        XCTAssertNil(VoiceCues.Clip.step(nil))
    }

    func testACloseUpsMoveHasItsClipAndIsAHint() {
        XCTAssertEqual(CaptureGuide.closeUps.map(VoiceCues.Clip.move),
                       [.stepRight, .stepRight, .stepRight, .stepRight, .stepLeft, .stepRight, .stepLeft, .stepRight, .stepRight, .stepRight, .raisePhone])
        let cues = VoiceCues()
        XCTAssertFalse(cues.canPlay(.stepRight, at: 0, current: .partDerailleur), "the move waits for the part's clip")
        XCTAssertFalse(cues.canPlay(.raisePhone, at: 0, current: .partCassette))
        XCTAssertTrue(cues.canPlay(.partDone, at: 0, current: .stepLeft))
        XCTAssertTrue(cues.canPlay(.loopTwo, at: 0, current: .takeStep), "\"Take a step\" can't swallow a loop")
    }

    @MainActor
    func testTheTickIsAShortSoundMadeInCode() throws {
        let player = try AVAudioPlayer(data: CaptureSpeech.tick)
        XCTAssertEqual(player.duration, 0.04, accuracy: 0.001)
        XCTAssertEqual(player.numberOfChannels, 1)
    }

    @MainActor
    func testAllClipsAreBundledAndDecodable() throws {
        for clip in VoiceCues.Clip.allCases {
            let url = try XCTUnwrap(Bundle.main.url(forResource: clip.rawValue, withExtension: "m4a", subdirectory: "Voice"))
            let player = try AVAudioPlayer(contentsOf: url)
            XCTAssertGreaterThan(player.duration, 0, clip.rawValue)
        }
    }

    func testEverySegmentHasAGuideACaptionAndAVoiceClip() throws {
        var heights: [String: String] = [:]
        for item in CaptureGuide.segments {
            let guide = try XCTUnwrap(CornerGuide.step(.segment(item)), item.id)
            XCTAssertEqual(guide.caption.split(separator: "\n").count, 2, item.id)
            XCTAssertTrue(guide.label.hasPrefix(item.title), item.id)
            XCTAssertNotNil(VoiceCues.Clip.step(item), item.id)
            guard case .arc(let from, let to, _, let side) = guide.move else {
                XCTAssertTrue(CaptureGuide.passes.contains(item) && guide.parts.isEmpty, item.id)
                continue
            }
            XCTAssertTrue(CaptureGuide.closeUps.contains(item), item.id)
            XCTAssertEqual(guide.parts.count, 1, "close-ups highlight their part: \(item.id)")
            XCTAssertEqual(abs(to - from), 100, "five photos 25° apart: \(item.id)")
            XCTAssertEqual(to > from, item.direction != .right, "stepping right, the angle on screen goes down: \(item.id)")
            XCTAssertEqual(side, item.direction == .up, "only an arc that goes up is drawn on the side view: \(item.id)")
            let lines = guide.caption.components(separatedBy: "\n")
            heights[item.id] = lines[0]
            XCTAssertEqual(lines[1], side ? "5 photos, move up" : "5 photos, step \(item.direction.rawValue)", item.id)
            XCTAssertTrue(guide.label.contains("\(lines[0]). ") && guide.label.hasSuffix(CaptureGuide.closeUpMethod), "VoiceOver hears the height too: \(item.id)")
        }
        // The drawing is from above, so only the caption tells the two looks at the cockpit, the fork crown and the head tube apart.
        XCTAssertEqual(heights, [
            "derailleur": "Phone at hub height", "crankset": "Phone at hub height", "front-hub": "Phone at hub height",
            "cockpit-top": "Above, tilted down", "cockpit-front": "Phone at bar height", "fork-crown": "Just above the tyre",
            "head-tube": "Just below the bars", "front-brake": "Phone at hub height", "rear-brake": "Phone at hub height",
            "rear-hub": "Phone at hub height", "cassette": "Look along the cogs",
        ])
        XCTAssertEqual(CornerGuide.step(.setup)?.move, .circle)
        XCTAssertNil(CornerGuide.step(.review))
    }

    private var guides: [CornerGuide] { ([CaptureGuide.Stage.setup] + CaptureGuide.segments.map { .segment($0) }).compactMap(CornerGuide.step) }

    @MainActor
    func testEveryGuideDraws() throws {
        XCTAssertEqual(guides.count, 16)
        for guide in guides {
            let renderer = ImageRenderer(content: CornerGuideView(guide: guide))
            let image = try XCTUnwrap(renderer.uiImage, guide.caption)
            XCTAssertGreaterThan(image.size.width, 112, guide.caption)
        }
        // To look at the drawings: `TEST_RUNNER_GUIDE_PNG_DIR=/a/folder xcodebuild test …` writes them there as three sheets.
        guard let folder = ProcessInfo.processInfo.environment["GUIDE_PNG_DIR"] else { return }
        try write("cards", to: folder) { CornerGuideView(guide: $0) }
        for (name, time) in [("stills", nil), ("moving", 1.9)] as [(String, Double?)] {
            try write(name, to: folder) { guide in
                VStack {
                    Canvas { context, size in GuideDrawing(guide: guide, size: size.width, time: time).draw(in: &context) }
                        .frame(width: 280, height: 280)
                        .background(.white)
                    Text(guide.label).font(.caption2).frame(width: 280)
                }
            }
        }
    }

    @MainActor
    private func write(_ name: String, to folder: String, @ViewBuilder cell: @escaping (CornerGuide) -> some View) throws {
        let guides = guides
        let rows = stride(from: 0, to: guides.count, by: 5).map { Array(guides[$0..<min($0 + 5, guides.count)]) }
        let sheet = VStack(alignment: .leading, spacing: 8) {
            ForEach(rows.indices, id: \.self) { row in
                HStack(alignment: .top, spacing: 8) {
                    ForEach(rows[row].indices, id: \.self) { cell(rows[row][$0]) }
                }
            }
        }
        .padding(8)
        .background(Color(white: 0.8))
        let renderer = ImageRenderer(content: sheet)
        renderer.scale = 2
        try XCTUnwrap(renderer.uiImage?.pngData()).write(to: URL(fileURLWithPath: folder).appending(path: "\(name).png"))
    }
}
