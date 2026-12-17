import ARKit
import AVFoundation
import Observation
import UIKit
import os

@Observable
@MainActor
final class RecordingSession: NSObject, ARSessionDelegate {
    enum Phase: Equatable {
        case ready, recording, saving, saveFailed
    }

    let session = ARSession()
    let record: BikeRecord
    private(set) var phase: Phase = .ready
    private(set) var guide = CaptureGuide()
    private(set) var shotCount = 0
    private(set) var elapsed = 0
    private(set) var tracking = "Starting camera"
    private(set) var trackingNormal = false
    private(set) var hasDepth = false
    private(set) var diagnosticsVisible = false
    private(set) var lowStorage = false
    private(set) var exposureLocked = false
    private(set) var feedback: String?
    private(set) var error: String?
    /// The first seconds of a segment: its clip plays and saving waits.
    private(set) var inIntro = false
    /// Close-ups: how far the hold before the next photo is, 0 to 1.
    private(set) var holdProgress: Double = 0
    /// Held lens-down: the screen turns its overlay around so it reads the right way up.
    private(set) var upsideDown = false
    /// Held in landscape for a second during a segment.
    private(set) var askPortrait = false

    @ObservationIgnored private var roll = PhoneRoll.upright
    @ObservationIgnored private var landscapeSince: TimeInterval?
    @ObservationIgnored private var spokenLoops: [String: Int] = [:]
    @ObservationIgnored private var samples: [PosesFile.Sample] = []
    @ObservationIgnored private var pendingWrite: Task<Void, Never>?
    @ObservationIgnored private var startedAt: TimeInterval = 0
    @ObservationIgnored private var lastSaved: FrameSelection?
    @ObservationIgnored private var lastAttempt: TimeInterval?
    @ObservationIgnored private var previousFrame: FrameSelection?
    @ObservationIgnored private var lastStorageCheck: TimeInterval?
    @ObservationIgnored private var hasTracked = false
    @ObservationIgnored private var exposureTask: Task<Void, Never>?
    @ObservationIgnored private var introTask: Task<Void, Never>?
    @ObservationIgnored private var hold = CloseUpHold()
    @ObservationIgnored private var stillPhoto = StillPhoto()
    @ObservationIgnored private var folder: URL?
    @ObservationIgnored private var previousIdleTimer: Bool?
    @ObservationIgnored private var voice = CaptureSpeech()
    // The strongest standard tap: alpha.7's light one went unnoticed with the phone overhead or mid-step.
    @ObservationIgnored private let haptic = UIImpactFeedbackGenerator(style: .heavy)
    @ObservationIgnored private let success = UINotificationFeedbackGenerator()
    private let logger = Logger(subsystem: "com.bike3dbrew.capture", category: "capture")

    init(record: BikeRecord) {
        self.record = record
        super.init()
        session.delegateQueue = .main
    }

    static var isSupported: Bool {
        ARWorldTrackingConfiguration.isSupported && ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth)
    }

    func preview(in folder: URL, voiceEnabled: Bool) {
        guard Self.isSupported else {
            error = "Recording needs an iPhone or iPad with LiDAR."
            return
        }
        self.folder = folder
        voice.enabled = voiceEnabled
        session.delegate = self
        let configuration = ARWorldTrackingConfiguration()
        configuration.worldAlignment = .gravity
        configuration.frameSemantics = .sceneDepth
        // Every saved frame is a still from the photo pipeline. The 4K stream format only gave 4224×2376 stills, a non-binned
        // format gives the sensor's full still size. The stream is then only for tracking and the preview.
        if let format = ARWorldTrackingConfiguration.recommendedVideoFormatForHighResolutionFrameCapturing
            ?? ARWorldTrackingConfiguration.recommendedVideoFormatFor4KResolution {
            configuration.videoFormat = format
        }
        session.run(configuration)
        let format = configuration.videoFormat
        logger.info("Camera preview \(format.imageResolution.width)x\(format.imageResolution.height) at \(format.framesPerSecond) fps")
    }

    func start() {
        guard phase == .ready, folder != nil, error == nil else { return }
        startedAt = ProcessInfo.processInfo.systemUptime
        phase = .recording
        hasTracked = trackingNormal
        previousIdleTimer = UIApplication.shared.isIdleTimerDisabled
        UIApplication.shared.isIdleTimerDisabled = true
        lockExposureSoon()
        voice.activate()
        logger.info("Recording started")
        guide.start(at: 0)
        beginSegment(lead: .start)
    }

    func setVoiceEnabled(_ enabled: Bool) {
        voice.enabled = enabled
        if enabled, phase == .recording { voice.activate() }
    }

    func toggleChecklistItem(_ item: CaptureGuide.Item) {
        let time = recordingTime
        let advanced = guide.toggle(item, at: time)
        logTick(item, at: time)
        guard advanced, phase == .recording else { return }
        success.notificationOccurred(.success)
        moveOn(from: item, ticked: true)
    }

    /// *Next part*.
    func next() {
        guard phase == .recording, let previous = guide.current else { return }
        let time = recordingTime
        guide.next(at: time)
        logTick(previous, at: time)
        moveOn(from: previous, ticked: guide.isDone(previous))
    }

    /// *Finish* during a segment shows the review first.
    func review() {
        guard phase == .recording else { return }
        guide.review()
        endIntro()
        resetHold()
        feedback = nil
    }

    func goBack(to item: CaptureGuide.Item) {
        guard phase == .recording else { return }
        guide.goBack(to: item, at: recordingTime)
        beginSegment(lead: nil)
    }

    /// A tap on the intro starts saving before its 4 s are up.
    func startNow() {
        endIntro()
    }

    func toggleDiagnostics() {
        diagnosticsVisible.toggle()
    }

    var diagnosticLine: String {
        "\(shotCount) frames · \(guide.completedPasses) passes done · \(tracking) · LiDAR \(hasDepth ? "ready" : "waiting")\(exposureLocked ? " · Exposure locked" : "")"
    }

    func tick() async {
        guard phase == .recording, let folder else { return }
        let now = ProcessInfo.processInfo.systemUptime
        elapsed = Int(now - startedAt)
        guard lastStorageCheck.map({ now - $0 >= 5 }) ?? true else { return }
        lastStorageCheck = now
        let available = await Task.detached(priority: .utility) {
            (try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage
        }.value
        guard phase == .recording, let available else { return }
        lowStorage = available < 500_000_000
        if lowStorage { voice.play(.lowStorage) }
    }

    func finish(cancelled: Bool, library: BikeLibrary) async -> BikeRecord? {
        guard phase != .saving else { return nil }
        let wasRecording = phase == .recording
        phase = .saving
        error = nil
        session.pause()
        // No more frames to turn the overlay back for a retry.
        upsideDown = false
        releaseExposure()
        endIntro()
        if wasRecording { voice.play(.stop) }
        logger.info("Recording ended cancelled=\(cancelled) frames=\(self.shotCount)")
        await pendingWrite?.value
        var saved = record
        saved.status = cancelled ? .failed : .captured
        saved.lastError = cancelled ? "Recording cancelled" : nil
        saved.imageCount = shotCount
        saved.checklist = guide.checklist

        do {
            let folder = library.folder(for: record.id)
            let manifest = BundleExporter.manifest(for: saved, hasModel: false, hasPoses: true)
            let poses = PosesFile(samples: samples)
            try await Task.detached(priority: .userInitiated) {
                try poses.write(to: folder.appending(path: "poses.json"))
                try manifest.write(to: folder)
            }.value
            try library.save(saved)
            if voice.remainingPlayback > 0 {
                try? await Task.sleep(for: .seconds(voice.remainingPlayback))
            }
            close()
            return saved
        } catch {
            let message = error.localizedDescription
            logger.error("Could not finalize recording: \(message, privacy: .public)")
            self.error = "Could not save recording: \(message)"
            phase = .saveFailed
            return nil
        }
    }

    func close() {
        session.pause()
        releaseExposure()
        endIntro()
        session.delegate = nil
        voice.deactivate()
        if let previousIdleTimer {
            UIApplication.shared.isIdleTimerDisabled = previousIdleTimer
            self.previousIdleTimer = nil
        }
    }

    // The session delivers delegate callbacks on .main. One image write may be in flight.
    nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
        MainActor.assumeIsolated { receive(frame) }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        MainActor.assumeIsolated {
            setTracking(normal: false, message: "Camera interrupted")
        }
    }

    nonisolated func sessionShouldAttemptRelocalization(_ session: ARSession) -> Bool { true }

    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        MainActor.assumeIsolated {
            self.error = error.localizedDescription
            setTracking(normal: false, message: "Camera unavailable")
            logger.error("ARKit error: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func receive(_ frame: ARFrame) {
        guard phase == .ready || phase == .recording else { return }
        let (normal, message) = Self.describe(frame.camera.trackingState)
        setTracking(normal: normal, message: message)
        // Only a tracked pose counts: an identity transform, as before tracking starts, would read as landscape.
        if normal { updateRoll(frame.camera.transform, at: frame.timestamp) }
        let depth = frame.sceneDepth
        let confidence = depth?.confidenceMap
        let depthReady = normal && depth != nil && confidence != nil
        if hasDepth != depthReady { hasDepth = depthReady }
        guard phase == .recording, let folder else { return }

        let current = FrameSelection(time: frame.timestamp, transform: frame.camera.transform)
        let previous = previousFrame
        previousFrame = normal ? current : nil

        // Saving waits during intros and the review, and while tracking is limited.
        guard let segment = guide.current, !inIntro, normal else {
            resetHold()
            stillPhoto.reset()
            return
        }
        guard let depth, let confidence, pendingWrite == nil, lastAttempt.map({ current.time - $0 >= 0.5 }) ?? true else { return }
        let closeUp = guide.isCloseUp
        let steady = previous.map(current.isSteady) ?? false
        let moved = current.shouldSave(after: lastSaved, trackingNormal: normal, hasDepth: depthReady)
        // A phone that stays in one place gets its photo whatever the rules below say, so nobody waits for a tap that can't come.
        let fallback = stillPhoto.isDue(current, moved: moved) && steady
        if !fallback {
            guard moved else {
                if closeUp { resetHold() }
                return
            }
            if closeUp {
                // No "Hold still" or "Keep the bike in view" here: the ring shows the hold, and small glossy parts give no depth.
                switch hold.update(current, distance: RecordingFrameWriter.centerDepth(depth, confidence: confidence)) {
                case .tooClose:
                    setHold(0)
                    setFeedback("Too close for focus, step back")
                    voice.play(.tooCloseForFocus)
                    return
                case .tooFar:
                    setHold(0)
                    setFeedback("Move closer, about \(CloseUpHold.distanceLabel)")
                    voice.play(.moveCloser)
                    return
                case .holding(let progress):
                    setHold(progress)
                    setFeedback(nil)
                    guard progress >= 1 else { return }
                }
            } else if !steady {
                // A photo is due but the phone is moving. Ask for the stop once none has been saved for a while.
                if current.time - (lastSaved?.time ?? startedAt) > 2 {
                    feedback = "Stop for a photo"
                    voice.play(.holdStill)
                }
                return
            }
        }
        lastAttempt = current.time
        let number = samples.count + 1
        let time = max(0, frame.timestamp - startedAt)

        pendingWrite = Task {
            defer { pendingWrite = nil }
            do {
                // Every frame is a photo-pipeline still (sharper, less smeared by noise reduction than the video stream). It arrives
                // out of band, so tracking keeps running. Any failure falls back to the stream frame.
                let still = try? await session.captureHighResolutionFrame()
                let source = still ?? frame
                let (sourceDepth, sourceConfidence) = still?.sceneDepth.flatMap { d in d.confidenceMap.map { (d, $0) } } ?? (depth, confidence)
                let highRes = still.map { CVPixelBufferGetWidth($0.capturedImage) > CVPixelBufferGetWidth(frame.capturedImage) } ?? false
                if closeUp || fallback || number == 1 || still == nil {
                    logger.info("Frame \(number) \(segment.id, privacy: .public) fallback=\(fallback) still=\(still != nil) highRes=\(highRes) \(CVPixelBufferGetWidth(source.capturedImage))x\(CVPixelBufferGetHeight(source.capturedImage))")
                }
                let result = try await Task.detached(priority: .userInitiated) {
                    try RecordingFrameWriter.write(source, depth: sourceDepth, confidence: sourceConfidence, to: folder, sample: number, time: time,
                                                   highRes: highRes, segment: segment.id, closeUp: closeUp)
                }.value
                samples.append(result.sample)
                shotCount = samples.count
                lastSaved = current
                stillPhoto.saved(current, fallback: fallback)
                let partDone = guide.recordFrame(in: segment, at: time, camera: source.camera.transform)
                guard phase == .recording else { return }
                error = nil
                // A tap and a tick per photo: the cue to take the next step.
                haptic.impactOccurred()
                voice.tick()
                if partDone {
                    logTick(segment, at: time)
                    success.notificationOccurred(.success)
                    moveOn(from: segment, ticked: true)
                } else if closeUp {
                    // The hint already names the next photo's move. The voice says it too, every 6 s at most like any cue.
                    feedback = nil
                    voice.play(.move(segment))
                } else {
                    announceLoops(in: segment)
                    if fallback {
                        // Still in one place after a photo: no analysis, just the next move.
                        feedback = "Take a step"
                        voice.play(.takeStep)
                    } else {
                        updateGuidance(distance: result.distance)
                    }
                }
            } catch {
                let message = error.localizedDescription
                logger.error("Frame write failed: \(message, privacy: .public)")
                self.error = "Could not save frame: \(message)"
            }
        }
    }

    private var recordingTime: Double {
        phase == .recording ? max(0, ProcessInfo.processInfo.systemUptime - startedAt) : 0
    }

    /// Voice for the move: "Passes done…" into the close-ups, "Pass done." or "Done." after a tick, then the new segment's clip.
    private func moveOn(from previous: CaptureGuide.Item, ticked: Bool) {
        let fromPass = CaptureGuide.passes.contains(previous)
        let lead: VoiceCues.Clip? = fromPass && guide.isCloseUp ? .allPassesDone : ticked ? (fromPass ? .passDone : .partDone) : nil
        beginSegment(lead: lead)
    }

    private func beginSegment(lead: VoiceCues.Clip?) {
        endIntro()
        resetHold()
        feedback = nil
        // VoiceOver users hear the step from the corner guide's announcement instead, so the two don't talk over each other.
        let step = UIAccessibility.isVoiceOverRunning ? nil : VoiceCues.Clip.step(guide.current)
        if let clip = lead ?? step { voice.play(clip, followedBy: lead == nil ? nil : step) }
        guard let item = guide.current else { return }
        logger.info("Segment \(item.id, privacy: .public) t=\(self.recordingTime, format: .fixed(precision: 1))")
        // Nothing saves while the intro plays, so every segment starts on a clean frame.
        inIntro = true
        introTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            inIntro = false
        }
    }

    private func endIntro() {
        introTask?.cancel()
        introTask = nil
        inIntro = false
    }

    private func resetHold() {
        hold.reset()
        setHold(0)
    }

    private func setHold(_ progress: Double) {
        // Tenths are enough for the ring and redraw the view less often.
        let rounded = (progress * 10).rounded(.down) / 10
        if holdProgress != rounded { holdProgress = rounded }
    }

    private func setFeedback(_ text: String?) {
        if feedback != text { feedback = text }
    }

    /// Guidance only: a landscape or lens-down photo is saved like any other, with its full transform.
    private func updateRoll(_ transform: simd_float4x4, at time: TimeInterval) {
        roll = PhoneRoll(transform, previous: roll)
        // Landscape and flat leave the overlay as it was. An iPad turns its whole interface when held upside down (Info.plist), so only a phone turns its overlay.
        let lensDown = roll == .upsideDown && UIDevice.current.userInterfaceIdiom == .phone
        if roll == .upright || roll == .upsideDown, upsideDown != lensDown { upsideDown = lensDown }
        // The hint waits a second, because turning the phone lens-down passes through landscape. Like the other cues, none in the review.
        landscapeSince = roll == .landscape && guide.current != nil ? landscapeSince ?? time : nil
        let ask = landscapeSince.map { time - $0 >= 1 } ?? false
        if askPortrait != ask { askPortrait = ask }
        if ask { voice.play(.turnToPortrait) }
    }

    /// "Loop two…" when a pass photo ends a loop. If a louder clip is on, the next photos try again while that count stands.
    private func announceLoops(in segment: CaptureGuide.Item) {
        guard segment == guide.current, let ended = guide.endedLoops(for: segment), ended > spokenLoops[segment.id, default: 0],
              let clip = VoiceCues.Clip.loop(ended + 1), voice.play(clip) else { return }
        spokenLoops[segment.id] = ended
    }

    private func logTick(_ item: CaptureGuide.Item, at time: Double) {
        logger.info("Check \(item.id, privacy: .public) checked=\(self.guide.isDone(item)) t=\(time, format: .fixed(precision: 1)) frames=\(self.guide.frames(for: item))")
    }

    /// Glossy paint changed 2.8-3.9x in brightness between views under auto exposure. Let it settle for a second, then hold
    /// exposure (at most 1/125 s) and white balance for the walk; focus stays continuous. The device is nil without an ultra-wide camera.
    private func lockExposureSoon() {
        exposureTask = Task {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled, phase == .recording else { return }
            exposureLocked = Self.setExposureLock(true)
            logger.info("Exposure and white balance locked=\(self.exposureLocked)")
        }
    }

    private func releaseExposure() {
        exposureTask?.cancel()
        exposureTask = nil
        guard exposureLocked else { return }
        _ = Self.setExposureLock(false)
        exposureLocked = false
    }

    private static let longestShutter = CMTime(value: 1, timescale: 125)

    private static func setExposureLock(_ locked: Bool) -> Bool {
        guard let device = ARWorldTrackingConfiguration.configurableCaptureDeviceForPrimaryCamera else { return false }
        let exposure: AVCaptureDevice.ExposureMode = locked ? .locked : .continuousAutoExposure
        let balance: AVCaptureDevice.WhiteBalanceMode = locked ? .locked : .continuousAutoWhiteBalance
        guard device.isExposureModeSupported(exposure), device.isWhiteBalanceModeSupported(balance) else { return false }
        do {
            try device.lockForConfiguration()
            defer { device.unlockForConfiguration() }
            if locked, device.isExposureModeSupported(.custom), device.exposureDuration.seconds > longestShutter.seconds {
                // Indoors auto exposure can pick 1/30 s or longer, which smears a photo at the smallest hand shake. Same brightness at a short
                // shutter: ISO rises by the same factor, up to the sensor's limit (photos get darker past it).
                let format = device.activeFormat
                let iso = device.iso * Float(device.exposureDuration.seconds / longestShutter.seconds)
                device.setExposureModeCustom(duration: longestShutter, iso: min(format.maxISO, max(format.minISO, iso)), completionHandler: nil)
            } else {
                device.exposureMode = exposure
            }
            device.whiteBalanceMode = balance
            return locked
        } catch {
            return false
        }
    }

    private func setTracking(normal: Bool, message: String) {
        guard trackingNormal != normal || tracking != message else { return }
        let wasNormal = trackingNormal
        trackingNormal = normal
        tracking = message
        logger.info("Tracking: \(message, privacy: .public)")
        if !normal {
            hasDepth = false
            feedback = nil
        }
        if phase == .recording {
            if wasNormal && !normal { voice.play(guide.isCloseUp ? .trackingLostCloseUp : .trackingLost) }
            if normal && hasTracked && !wasNormal { voice.play(.trackingBack) }
            if normal { hasTracked = true }
        }
    }

    private func updateGuidance(distance: Float?) {
        guard trackingNormal else { return }
        switch distance {
        case let meters? where meters < CloseUpHold.range.lowerBound: feedback = "Move back"; voice.play(.moveBack)
        case let meters? where meters > 3.8: feedback = "Move closer"; voice.play(.moveCloser)
        case nil: feedback = "Keep the bike in view"; voice.play(.keepInView)
        default: feedback = nil
        }
    }

    private static func describe(_ state: ARCamera.TrackingState) -> (Bool, String) {
        switch state {
        case .normal: (true, "Normal")
        case .notAvailable: (false, "Tracking unavailable")
        case .limited(.initializing): (false, "Starting tracking")
        case .limited(.excessiveMotion): (false, "Moving too fast")
        case .limited(.insufficientFeatures): (false, "Too little detail. Try more light.")
        case .limited(.relocalizing): (false, "Finding the previous position")
        case .limited: (false, "Tracking limited")
        }
    }
}
