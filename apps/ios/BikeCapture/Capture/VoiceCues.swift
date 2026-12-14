import Foundation

struct VoiceCues {
    enum Clip: String, CaseIterable {
        case start, stop, passHub, passSaddle, passTop, passLow, passRear
        case slowDown, holdStill, moveCloser, moveBack, keepInView, tooCloseForFocus
        case trackingLost, trackingBack, closeUpSaved, passDone, allPassesDone, lowStorage

        var priority: Int {
            switch self {
            case .stop: 4
            case .trackingLost, .lowStorage: 3
            case .start, .trackingBack: 2
            case .passHub, .passSaddle, .passTop, .passLow, .passRear, .closeUpSaved, .passDone, .allPassesDone: 1
            case .slowDown, .holdStill, .moveCloser, .moveBack, .keepInView, .tooCloseForFocus: 0
            }
        }

        static func pass(_ item: CaptureGuide.Item?) -> Self {
            switch item?.id {
            case "orbit-hub": .passHub
            case "orbit-saddle": .passSaddle
            case "orbit-top": .passTop
            case "pass-low": .passLow
            case "pass-rear": .passRear
            default: .allPassesDone
            }
        }
    }

    private var lastPlayed: [Clip: TimeInterval] = [:]

    func canPlay(_ clip: Clip, at now: TimeInterval, current: Clip?) -> Bool {
        if let current, current.priority >= clip.priority { return false }
        return lastPlayed[clip].map { now - $0 >= 6 } ?? true
    }

    mutating func markPlayed(_ clip: Clip, at now: TimeInterval) {
        lastPlayed[clip] = now
    }
}
