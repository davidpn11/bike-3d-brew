import AVFAudio
import XCTest
@testable import BikeCapture

final class VoiceCuesTests: XCTestCase {
    func testSameClipHasSixSecondCooldown() {
        var cues = VoiceCues()
        XCTAssertTrue(cues.canPlay(.slowDown, at: 1, current: nil))
        cues.markPlayed(.slowDown, at: 1)
        XCTAssertFalse(cues.canPlay(.slowDown, at: 6.99, current: nil))
        XCTAssertTrue(cues.canPlay(.slowDown, at: 7, current: nil))
        XCTAssertTrue(cues.canPlay(.moveBack, at: 2, current: nil))
    }

    func testOnlyHigherPriorityClipsCanInterrupt() {
        let cues = VoiceCues()
        XCTAssertFalse(cues.canPlay(.moveBack, at: 0, current: .slowDown))
        XCTAssertFalse(cues.canPlay(.slowDown, at: 0, current: .passHub))
        XCTAssertTrue(cues.canPlay(.trackingLost, at: 0, current: .passHub))
        XCTAssertTrue(cues.canPlay(.stop, at: 0, current: .trackingLost))
        XCTAssertFalse(cues.canPlay(.trackingBack, at: 0, current: .stop))
    }

    func testTooCloseWarningIsLowPriorityAndNewPassClipsMatchPassCues() {
        let cues = VoiceCues()
        XCTAssertFalse(cues.canPlay(.tooCloseForFocus, at: 0, current: .passLow))
        XCTAssertTrue(cues.canPlay(.passRear, at: 0, current: .tooCloseForFocus))
        XCTAssertEqual(VoiceCues.Clip.pass(CaptureGuide.passes[3]), .passLow)
        XCTAssertEqual(VoiceCues.Clip.pass(CaptureGuide.passes[4]), .passRear)
    }

    @MainActor
    func testAllClipsAreBundledAndDecodable() throws {
        for clip in VoiceCues.Clip.allCases {
            let url = try XCTUnwrap(Bundle.main.url(forResource: clip.rawValue, withExtension: "m4a", subdirectory: "Voice"))
            let player = try AVAudioPlayer(contentsOf: url)
            XCTAssertGreaterThan(player.duration, 0, clip.rawValue)
        }
    }
}
