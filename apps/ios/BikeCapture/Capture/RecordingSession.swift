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

    @ObservationIgnored private var samples: [PosesFile.Sample] = []
    @ObservationIgnored private var pendingWrite: Task<Void, Never>?
    @ObservationIgnored private var startedAt: TimeInterval = 0
    @ObservationIgnored private var lastSaved: FrameSelection?
    @ObservationIgnored private var lastAttempt: TimeInterval?
    @ObservationIgnored private var previousFrame: FrameSelection?
    @ObservationIgnored private var lastStorageCheck: TimeInterval?
    @ObservationIgnored private var hasTracked = false
    @ObservationIgnored private var closeUpWarnedAt: TimeInterval?
    @ObservationIgnored private var exposureTask: Task<Void, Never>?
    @ObservationIgnored private var shutterRequested = false
    @ObservationIgnored private var folder: URL?
    @ObservationIgnored private var previousIdleTimer: Bool?
    @ObservationIgnored private var voice = CaptureSpeech()
    @ObservationIgnored private let haptic = UIImpactFeedbackGenerator(style: .light)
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
        voice.play(.start, followedBy: VoiceCues.Clip.pass(guide.nextPass))
        logger.info("Recording started")
    }

    func setVoiceEnabled(_ enabled: Bool) {
        voice.enabled = enabled
        if enabled, phase == .recording { voice.activate() }
    }

    func toggleChecklistItem(_ item: CaptureGuide.Item) {
        let previousPass = guide.nextPass
        let time = phase == .recording ? max(0, ProcessInfo.processInfo.systemUptime - startedAt) : 0
        guide.toggle(item, totalShots: shotCount, at: time)
        let done = guide.isDone(item)
        let frames = done ? guide.shotCount(for: item, totalShots: shotCount) ?? 0 : 0
        logger.info("Check \(item.id, privacy: .public) checked=\(done) t=\(time, format: .fixed(precision: 1)) frames=\(frames) total=\(self.shotCount)")
        guard CaptureGuide.passes.contains(item), phase == .recording else { return }
        if done {
            voice.play(.passDone, followedBy: previousPass != guide.nextPass ? .pass(guide.nextPass) : nil)
        } else if previousPass != guide.nextPass {
            voice.play(.pass(guide.nextPass))
        }
    }

    func shutter() {
        guard phase == .recording, trackingNormal, hasDepth else { return }
        shutterRequested = true
    }

    func toggleDiagnostics() {
        diagnosticsVisible.toggle()
    }

    var diagnosticLine: String {
        "\(shotCount) frames · \(guide.completedPasses) manual passes · \(tracking) · LiDAR \(hasDepth ? "ready" : "waiting")\(exposureLocked ? " · Exposure locked" : "")"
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
        releaseExposure()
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
            let poses = PosesFile(samples: guide.tagged(samples))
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
        let depth = frame.sceneDepth
        let confidence = depth?.confidenceMap
        let depthReady = normal && depth != nil && confidence != nil
        if hasDepth != depthReady { hasDepth = depthReady }
        guard phase == .recording, let folder else { return }

        let current = FrameSelection(time: frame.timestamp, transform: frame.camera.transform)
        let previous = previousFrame
        previousFrame = normal ? current : nil

        let manual = shutterRequested
        guard let depth, let confidence, pendingWrite == nil,
              manual || (lastAttempt.map { current.time - $0 >= 0.5 } ?? true),
              current.shouldSave(after: lastSaved, trackingNormal: normal, hasDepth: depthReady, shutter: manual) else { return }
        if !manual, !(previous.map(current.isSteady) ?? false) {
            // A photo is due but the phone is moving. Ask for the step-and-pause rhythm once none has been saved for a while.
            if current.time - (lastSaved?.time ?? startedAt) > 2 {
                feedback = "Hold still for each photo"
                voice.play(.holdStill)
            }
            return
        }
        if manual {
            let decision = CloseUpCheck.decide(distance: RecordingFrameWriter.centerDepth(depth, confidence: confidence),
                                               warnedAt: closeUpWarnedAt, now: current.time)
            if decision == .warn {
                shutterRequested = false
                closeUpWarnedAt = current.time
                feedback = "Too close for focus, step back"
                voice.play(.tooCloseForFocus)
                return
            }
            closeUpWarnedAt = nil
        }
        lastAttempt = current.time
        shutterRequested = false
        let number = samples.count + 1
        let time = max(0, frame.timestamp - startedAt)
        let movingFast = previous.map { previous in
            let dt = Float(current.time - previous.time)
            return dt > 0 && (current.angle(from: previous) / dt > 1.1 || current.distance(from: previous) / dt > 1.6)
        } ?? false

        pendingWrite = Task {
            defer { pendingWrite = nil }
            do {
                // Every frame is a photo-pipeline still (sharper, less smeared by noise reduction than the video stream). It arrives
                // out of band, so tracking keeps running. Any failure falls back to the stream frame.
                let still = try? await session.captureHighResolutionFrame()
                let source = still ?? frame
                let (sourceDepth, sourceConfidence) = still?.sceneDepth.flatMap { d in d.confidenceMap.map { (d, $0) } } ?? (depth, confidence)
                let highRes = still.map { CVPixelBufferGetWidth($0.capturedImage) > CVPixelBufferGetWidth(frame.capturedImage) } ?? false
                if manual || number == 1 || still == nil {
                    logger.info("Frame \(number) still=\(still != nil) highRes=\(highRes) \(CVPixelBufferGetWidth(source.capturedImage))x\(CVPixelBufferGetHeight(source.capturedImage))")
                }
                let result = try await Task.detached(priority: .userInitiated) {
                    try RecordingFrameWriter.write(source, depth: sourceDepth, confidence: sourceConfidence, to: folder, sample: number, time: time, highRes: highRes)
                }.value
                samples.append(result.sample)
                shotCount = samples.count
                lastSaved = current
                if manual { logger.info("Close-up saved frame=\(number)") }
                guard phase == .recording else { return }
                error = nil
                // A tap per photo: the cue to take the next step.
                haptic.impactOccurred()
                if manual { voice.play(.closeUpSaved) }
                updateGuidance(movingFast: movingFast, distance: result.distance)
            } catch {
                let message = error.localizedDescription
                logger.error("Frame write failed: \(message, privacy: .public)")
                self.error = "Could not save frame: \(message)"
            }
        }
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
            shutterRequested = false
            feedback = nil
        }
        if phase == .recording {
            if wasNormal && !normal { voice.play(.trackingLost) }
            if normal && hasTracked && !wasNormal { voice.play(.trackingBack) }
            if normal { hasTracked = true }
        }
    }

    private func updateGuidance(movingFast: Bool, distance: Float?) {
        guard trackingNormal else { return }
        switch (movingFast, distance) {
        case (true, _): feedback = "Slow down"; voice.play(.slowDown)
        case (false, let meters?) where meters < 0.4: feedback = "Move back"; voice.play(.moveBack)
        case (false, let meters?) where meters > 3.8: feedback = "Move closer"; voice.play(.moveCloser)
        case (false, nil): feedback = "Keep the bike in view"; voice.play(.keepInView)
        default:
            // Keep the close-up warning on screen for a few seconds.
            if closeUpWarnedAt.map({ ProcessInfo.processInfo.systemUptime - $0 > 3 }) ?? true { feedback = nil }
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
