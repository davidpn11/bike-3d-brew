import Foundation

struct VoiceCues {
    enum Clip: String, CaseIterable {
        case start, stop, passTop, passSaddle, passHub, passLow
        case partDerailleur, partCrankset, partFrontHub, partCockpitTop, partCockpitFront, partForkCrown, partHeadTube, partFrontBrake, partRearBrake, partRearHub, partCassette
        case holdStill, takeStep, stepRight, stepLeft, raisePhone, moveCloser, moveBack, keepInView, tooCloseForFocus, turnToPortrait
        case trackingLost, trackingLostCloseUp, trackingBack, passDone, partDone, allPassesDone, lowStorage
        case loopTwo, loopThree, loopFour

        var priority: Int {
            switch self {
            case .stop: 5
            case .trackingLost, .trackingLostCloseUp, .lowStorage: 4
            case .start, .trackingBack: 3
            case .passTop, .passSaddle, .passHub, .passLow, .passDone, .partDone, .allPassesDone,
                 .partDerailleur, .partCrankset, .partFrontHub, .partCockpitTop, .partCockpitFront, .partForkCrown, .partHeadTube, .partFrontBrake, .partRearBrake,
                 .partRearHub, .partCassette: 2
            // Over the hints, so "Move back" can't swallow a loop. Under the step clips, so a tick while one talks is heard at once.
            case .loopTwo, .loopThree, .loopFour: 1
            case .holdStill, .takeStep, .stepRight, .stepLeft, .raisePhone, .moveCloser, .moveBack, .keepInView, .tooCloseForFocus, .turnToPortrait: 0
            }
        }

        /// The clip for the loop that starts when one ends. The first has the pass's own clip, and past `CaptureGuide.voicedLoops` nothing is said.
        static func loop(_ number: Int) -> Self? {
            guard (2...CaptureGuide.voicedLoops).contains(number) else { return nil }
            return ([.loopTwo, .loopThree, .loopFour] as [Self]).dropFirst(number - 2).first
        }

        /// A close-up's move between photos.
        static func move(_ item: CaptureGuide.Item) -> Self {
            switch item.direction {
            case .right: .stepRight
            case .left: .stepLeft
            case .up: .raisePhone
            }
        }

        /// The clip a segment's intro plays.
        static func step(_ item: CaptureGuide.Item?) -> Self? {
            switch item?.id {
            case "orbit-top": .passTop
            case "orbit-saddle": .passSaddle
            case "orbit-hub": .passHub
            case "pass-low": .passLow
            case "derailleur": .partDerailleur
            case "crankset": .partCrankset
            case "front-hub": .partFrontHub
            case "cockpit-top": .partCockpitTop
            case "cockpit-front": .partCockpitFront
            case "fork-crown": .partForkCrown
            case "head-tube": .partHeadTube
            case "front-brake": .partFrontBrake
            case "rear-brake": .partRearBrake
            case "rear-hub": .partRearHub
            case "cassette": .partCassette
            default: nil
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
