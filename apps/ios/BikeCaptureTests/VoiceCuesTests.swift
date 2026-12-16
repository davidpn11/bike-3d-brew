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
        XCTAssertTrue(cues.canPlay(.trackingLostCloseUp, at: 0, current: .partCockpit))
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
        XCTAssertEqual(VoiceCues.Clip.step(CaptureGuide.passes[3]), .passLow)
        XCTAssertNil(VoiceCues.Clip.step(nil))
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
        for item in CaptureGuide.segments {
            let guide = try XCTUnwrap(CornerGuide.step(.segment(item)), item.id)
            XCTAssertEqual(guide.caption.split(separator: "\n").count, 2, item.id)
            XCTAssertTrue(guide.label.hasPrefix(item.title), item.id)
            XCTAssertNotNil(VoiceCues.Clip.step(item), item.id)
            XCTAssertEqual(guide.move == .plus, !guide.parts.isEmpty, "close-ups highlight their part: \(item.id)")
        }
        XCTAssertEqual(CornerGuide.step(.setup)?.move, .horseshoe)
        XCTAssertNil(CornerGuide.step(.review))
    }

    @MainActor
    func testEveryGuideDraws() throws {
        for stage in [CaptureGuide.Stage.setup] + CaptureGuide.segments.map({ .segment($0) }) {
            let guide = try XCTUnwrap(CornerGuide.step(stage))
            let renderer = ImageRenderer(content: CornerGuideView(guide: guide))
            let image = try XCTUnwrap(renderer.uiImage, guide.caption)
            XCTAssertGreaterThan(image.size.width, 112, guide.caption)
        }
    }
}
