import XCTest
@testable import BikeCapture

final class VoiceCuesTests: XCTestCase {
    func testFeedbackDropsWhileSpeakingAndKeepsBothCooldowns() {
        var cues = VoiceCues()
        let slow = "Slow down"
        let back = "Move back from the bike"
        XCTAssertNil(cues.select(.guidance([slow]), at: 0, isSpeaking: true))
        XCTAssertEqual(cues.select(.guidance([slow]), at: 1, isSpeaking: false), slow)
        XCTAssertNil(cues.select(.guidance([back]), at: 3.9, isSpeaking: false))
        XCTAssertEqual(cues.select(.guidance([slow, back]), at: 4, isSpeaking: false), back)
        XCTAssertEqual(cues.select(.guidance([slow]), at: 7, isSpeaking: false), slow)
    }

    func testPhasePromptsCanInterruptAndHavePerPhraseCooldowns() {
        var cues = VoiceCues()
        let fit = cues.select(.fitBox, at: 0, isSpeaking: true)
        XCTAssertEqual(fit, "Fit the box around the bike.")
        XCTAssertEqual(cues.select(.pass(CaptureGuide.passes[0]), at: 1, isSpeaking: true),
                       "Pass 1, hub height. \(CaptureGuide.horseshoePath)")
        XCTAssertEqual(cues.select(.pass(nil), at: 2, isSpeaking: true), CaptureGuide.passesDone)
        XCTAssertNil(cues.select(.fitBox, at: 5.9, isSpeaking: false))
        XCTAssertEqual(cues.select(.fitBox, at: 6, isSpeaking: false), fit)
    }
}
