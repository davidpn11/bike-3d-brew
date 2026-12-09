import AVFAudio
import os

@MainActor
final class CaptureSpeech: NSObject, AVSpeechSynthesizerDelegate {
    var enabled = false {
        didSet {
            if !enabled {
                synthesizer.stopSpeaking(at: .immediate)
                deactivateAudio()
            }
        }
    }

    private let synthesizer = AVSpeechSynthesizer()
    private let audio = AVAudioSession.sharedInstance()
    private let logger = Logger(subsystem: "com.bike3dbrew.capture", category: "capture")
    private var cues = VoiceCues()
    private var audioActive = false

    override init() {
        super.init()
        synthesizer.usesApplicationAudioSession = true
        synthesizer.delegate = self
    }

    @discardableResult
    func speak(_ event: VoiceCues.Event) -> String? {
        guard enabled,
              let phrase = cues.select(event, at: ProcessInfo.processInfo.systemUptime,
                                       isSpeaking: synthesizer.isSpeaking) else { return nil }
        do {
            try audio.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try audio.setActive(true)
            audioActive = true
        } catch {
            logger.error("Could not activate capture speech audio: \(error.localizedDescription, privacy: .public)")
            return nil
        }

        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        let utterance = AVSpeechUtterance(string: phrase)
        let language = AVSpeechSynthesisVoice.currentLanguageCode()
        utterance.voice = AVSpeechSynthesisVoice(language: language.hasPrefix("en-") ? language : "en-US")
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate
        synthesizer.speak(utterance)
        logger.info("Voice cue: \(phrase, privacy: .public)")
        return phrase
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        releaseAudioWhenIdle()
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        releaseAudioWhenIdle()
    }

    private nonisolated func releaseAudioWhenIdle() {
        Task { @MainActor [weak self] in
            guard let self, !synthesizer.isSpeaking else { return }
            deactivateAudio()
        }
    }

    private func deactivateAudio() {
        guard audioActive else { return }
        do {
            try audio.setActive(false, options: .notifyOthersOnDeactivation)
            audioActive = false
        } catch {
            logger.error("Could not deactivate capture speech audio: \(error.localizedDescription, privacy: .public)")
        }
    }
}
