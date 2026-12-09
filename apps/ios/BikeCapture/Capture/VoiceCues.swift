import Foundation

struct VoiceCues {
    enum Event {
        case fitBox
        case prepareArea
        case pass(CaptureGuide.Item?)
        case finishing
        case failed
        case guidance([String])
    }

    private var lastSpoken: [String: TimeInterval] = [:]
    private var lastGuidance: TimeInterval?

    mutating func select(_ event: Event, at now: TimeInterval, isSpeaking: Bool) -> String? {
        let phrase: String
        switch event {
        case .fitBox:
            phrase = "Fit the box around the bike."
        case .prepareArea:
            phrase = "Keep the bike centered. Tap Start capture when you’re ready."
        case .pass(let item):
            phrase = item.map { "\($0.title.replacingOccurrences(of: " · ", with: ", ")). \($0.detail)" } ?? CaptureGuide.passesDone
        case .finishing:
            phrase = "Finishing capture."
        case .failed:
            phrase = "Capture failed."
        case .guidance(let candidates):
            guard !isSpeaking, lastGuidance.map({ now - $0 >= 3 }) ?? true,
                  let available = candidates.first(where: { canSpeak($0, at: now) }) else { return nil }
            phrase = available
            lastGuidance = now
        }
        guard canSpeak(phrase, at: now) else { return nil }
        lastSpoken[phrase] = now
        return phrase
    }

    private func canSpeak(_ phrase: String, at now: TimeInterval) -> Bool {
        lastSpoken[phrase].map { now - $0 >= 6 } ?? true
    }
}
