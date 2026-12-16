import AVFAudio
import os

@MainActor
final class CaptureSpeech: NSObject, AVAudioPlayerDelegate {
    var enabled = true {
        didSet { if !enabled { deactivate() } }
    }

    private let audio = AVAudioSession.sharedInstance()
    private let logger = Logger(subsystem: "com.bike3dbrew.capture", category: "capture")
    private var cues = VoiceCues()
    private var player: AVAudioPlayer?
    private var current: VoiceCues.Clip?
    private var next: VoiceCues.Clip?
    private var audioActive = false

    func activate() {
        guard enabled else { return }
        do {
            try audio.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try audio.setActive(true)
            audioActive = true
        } catch {
            logger.error("Could not activate capture audio: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Returns whether the clip started, so a cue that must be heard can try again.
    @discardableResult
    func play(_ clip: VoiceCues.Clip, followedBy followUp: VoiceCues.Clip? = nil) -> Bool {
        guard enabled else { return false }
        let now = ProcessInfo.processInfo.systemUptime
        let playing = player?.isPlaying == true ? current : nil
        guard cues.canPlay(clip, at: now, current: playing) else {
            if clip == .trackingBack, playing == .trackingLost { next = clip }
            return false
        }
        guard let url = Bundle.main.url(forResource: clip.rawValue, withExtension: "m4a", subdirectory: "Voice") else {
            logger.error("Missing voice clip: \(clip.rawValue, privacy: .public)")
            return false
        }
        do {
            if !audioActive { activate() }
            let newPlayer = try AVAudioPlayer(contentsOf: url)
            newPlayer.delegate = self
            newPlayer.prepareToPlay()
            player?.stop()
            player = newPlayer
            current = clip
            next = followUp
            if newPlayer.play() {
                cues.markPlayed(clip, at: now)
                logger.info("Played voice clip: \(clip.rawValue, privacy: .public)")
                return true
            } else {
                logger.error("Could not play voice clip: \(clip.rawValue, privacy: .public)")
            }
        } catch {
            logger.error("Voice clip error: \(error.localizedDescription, privacy: .public)")
        }
        return false
    }

    var remainingPlayback: TimeInterval {
        guard let player, player.isPlaying else { return 0 }
        return max(0, player.duration - player.currentTime)
    }

    func deactivate() {
        player?.stop()
        player = nil
        current = nil
        next = nil
        guard audioActive else { return }
        do {
            try audio.setActive(false, options: .notifyOthersOnDeactivation)
            audioActive = false
        } catch {
            logger.error("Could not deactivate capture audio: \(error.localizedDescription, privacy: .public)")
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            guard let self, self.player === player else { return }
            let followUp = next
            self.player = nil
            current = nil
            next = nil
            if let followUp { play(followUp) }
        }
    }
}
