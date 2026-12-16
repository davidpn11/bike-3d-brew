import ARKit
import RealityKit
import SwiftUI

struct CaptureScreen: View {
    @Environment(BikeLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var guideSpace
    @AppStorage("captureVoiceEnabled") private var voiceEnabled = true
    @State private var model: RecordingSession
    @State private var showChecklist = false
    @State private var confirmFewFrames = false
    @State private var cancelling = false
    let onCaptured: (BikeRecord) -> Void

    init(record: BikeRecord, onCaptured: @escaping (BikeRecord) -> Void) {
        _model = State(initialValue: RecordingSession(record: record))
        self.onCaptured = onCaptured
    }

    var body: some View {
        ZStack {
            CameraPreview(session: model.session)
                .ignoresSafeArea()
                .accessibilityHidden(true)
            if model.phase == .recording, model.guide.isCloseUp, !model.inIntro { reticle }
            VStack {
                topBar
                if model.inIntro, let guide = cornerGuide {
                    // The intro's big guide; it shrinks into the corner when saving starts.
                    CornerGuideView(guide: guide, expanded: true) { model.startNow() }
                        .matchedGeometryEffect(id: reduceMotion ? "expanded" : "guide", in: guideSpace)
                        .padding(.top, 24)
                }
                if model.guide.stage == .review {
                    review
                } else if showChecklist {
                    checklist
                }
                Spacer(minLength: 8)
                if let message = model.error {
                    hint(message)
                }
                if model.phase == .recording {
                    if model.lowStorage { hint("Low storage. Free up space to keep saving frames.") }
                    if !model.trackingNormal {
                        hint("Saving paused. \(model.tracking)")
                    } else if !model.hasDepth {
                        hint("Waiting for LiDAR depth.")
                    } else if model.askPortrait {
                        hint("Turn the phone to portrait")
                    } else if let feedback = model.feedback {
                        hint(feedback)
                    }
                }
                controls
            }
            .padding()
            .animation(reduceMotion ? .easeInOut(duration: 0.25) : .spring(duration: 0.4), value: model.inIntro)
            // Held lens-down, the overlay turns to stay readable. The preview doesn't: a viewfinder looks right at any roll.
            .rotationEffect(.degrees(model.upsideDown ? 180 : 0))
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: model.upsideDown)
        }
        .onChange(of: model.guide.current) { _, item in
            // VoiceOver users hear the step from this announcement; the session skips the step's clip for them.
            guard UIAccessibility.isVoiceOverRunning, let item, let guide = CornerGuide.step(.segment(item)) else { return }
            AccessibilityNotification.Announcement(guide.label).post()
        }
        .task {
            model.preview(in: library.folder(for: model.record.id), voiceEnabled: voiceEnabled)
            while !Task.isCancelled {
                await model.tick()
                try? await Task.sleep(for: .seconds(1))
            }
        }
        .onDisappear { model.close() }
        .interactiveDismissDisabled()
        .alert("Very few frames", isPresented: $confirmFewFrames) {
            Button("Keep recording", role: .cancel) { }
            Button("Finish anyway") { end(cancelled: false) }
        } message: {
            Text("The Mac rebuild may fail with fewer than 20 frames. Finish and keep this recording?")
        }
        .statusBarHidden()
    }

    private var topBar: some View {
        VStack(alignment: .trailing, spacing: 3) {
            HStack {
                Button("Cancel", role: .cancel) { end(cancelled: true) }
                    .buttonStyle(.bordered)
                    .disabled(model.phase == .saving)
                Spacer()
                Button {
                    voiceEnabled.toggle()
                    model.setVoiceEnabled(voiceEnabled)
                } label: {
                    Image(systemName: voiceEnabled ? "speaker.wave.2" : "speaker.slash")
                        .frame(minWidth: 44, minHeight: 44)
                        .background(.ultraThinMaterial, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(voiceEnabled ? "Mute voice cues" : "Unmute voice cues")
                Button { showChecklist.toggle() } label: {
                    Label("Checklist \(model.guide.done)/\(model.guide.total)", systemImage: "checklist")
                        .font(.footnote.monospacedDigit())
                }
                .buttonStyle(.bordered)
                .accessibilityHint(showChecklist ? "Hides the capture checklist" : "Shows the capture checklist")
            }
            HStack(alignment: .top) {
                if !model.inIntro, let guide = cornerGuide {
                    CornerGuideView(guide: guide, replay: model.feedback)
                        .matchedGeometryEffect(id: reduceMotion ? "compact" : "guide", in: guideSpace)
                }
                Spacer(minLength: 0)
                if model.phase == .recording {
                    VStack(alignment: .trailing, spacing: 3) {
                        Button { model.toggleDiagnostics() } label: {
                            let seconds = model.elapsed
                            Text("\(model.shotCount) frames · \(seconds / 60):\(seconds % 60, format: .number.precision(.integerLength(2)))")
                                .font(.footnote.monospacedDigit())
                                .padding(8)
                                .background(.ultraThinMaterial, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Toggles capture diagnostics")
                        if model.diagnosticsVisible {
                            Text(model.diagnosticLine)
                                .font(.caption2.monospaced())
                                .multilineTextAlignment(.trailing)
                                .padding(8)
                                .background(.ultraThinMaterial, in: Capsule())
                        }
                    }
                }
            }
        }
    }

    /// The guide for the current step. Hidden behind the checklist and the review, and while tracking is lost, when it can't help.
    private var cornerGuide: CornerGuide? {
        guard !showChecklist, model.phase == .ready || (model.phase == .recording && model.trackingNormal) else { return nil }
        return CornerGuide.step(model.phase == .ready ? .setup : model.guide.stage)
    }

    private var checklist: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Label(CaptureGuide.shootingTip, systemImage: "sun.max").font(.caption)
                Text("Passes").font(.headline).padding(.top, 4)
                Label(CaptureGuide.setupTip, systemImage: "lightbulb").font(.caption)
                ForEach(CaptureGuide.passes) { item in
                    row(item, shots: model.guide.frames(for: item))
                }
                Text("Close-ups").font(.headline).padding(.top, 4)
                ForEach(CaptureGuide.closeUps) { item in
                    row(item, shots: model.guide.frames(for: item))
                }
                Text("Reflective paint").font(.headline).padding(.top, 4)
                ForEach(CaptureGuide.reflectiveTips + [CaptureGuide.turntableNote], id: \.self) { tip in
                    Label(tip, systemImage: "lightbulb").font(.caption)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
        }
        .frame(maxHeight: 420)
        .disabled(!canEditChecklist)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
    }

    private func row(_ item: CaptureGuide.Item, shots: Int? = nil) -> some View {
        Button { model.toggleChecklistItem(item) } label: {
            let done = model.guide.isDone(item)
            HStack(alignment: .firstTextBaseline) {
                Image(systemName: done ? "checkmark.square.fill" : "square")
                    .foregroundStyle(done ? Color.green : Color.secondary)
                    .accessibilityHidden(true)
                VStack(alignment: .leading) {
                    Text(item.title).font(.subheadline.weight(.semibold))
                    Text(item.detail).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if let shots { Text(shots == 1 ? "1 frame" : "\(shots) frames").font(.caption.monospacedDigit()) }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(model.guide.isDone(item) ? "Checked" : "Unchecked")
    }

    private var canEditChecklist: Bool {
        model.phase == .ready || model.phase == .recording
    }

    /// The close-up target: the ring fills while the phone holds still, and the photo saves when it closes.
    private var reticle: some View {
        ZStack {
            Circle().stroke(.white.opacity(0.4), lineWidth: 6)
            Circle()
                .trim(from: 0, to: model.holdProgress)
                .stroke(.green, style: StrokeStyle(lineWidth: 6, lineCap: .round))
                .rotationEffect(.degrees(model.upsideDown ? 90 : -90))
            Image(systemName: "plus").font(.title2).foregroundStyle(.white)
        }
        .frame(width: 96, height: 96)
        .animation(.linear(duration: 0.1), value: model.holdProgress)
        .allowsHitTesting(false)
        .accessibilityElement()
        .accessibilityLabel("Hold still on the part")
        .accessibilityValue("\(Int(model.holdProgress * 100)) percent")
    }

    private var review: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text("Review").font(.headline)
                Text("Record any part in orange again, or tap Finish.").font(.caption)
                ForEach(CaptureGuide.segments) { item in
                    // A pass ticked with fewer than two loops is a gap too.
                    let done = model.guide.isDone(item) && !model.guide.hasFewLoops(item)
                    HStack {
                        Image(systemName: done ? "checkmark.circle.fill" : "exclamationmark.circle.fill")
                            .foregroundStyle(done ? Color.green : Color.orange)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading) {
                            Text(item.title).font(.subheadline.weight(.semibold))
                            Text(count(item)).font(.caption.monospacedDigit())
                        }
                        Spacer()
                        if !done {
                            Button("Go back") { model.goBack(to: item) }
                                .buttonStyle(.bordered)
                                .accessibilityLabel("Go back to \(item.title)")
                        }
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(done ? "Done" : "Missing")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
        }
        .frame(maxHeight: 420)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
    }

    private func count(_ item: CaptureGuide.Item) -> String {
        let frames = model.guide.frames(for: item)
        if CaptureGuide.closeUps.contains(item) { return "\(frames) of \(CaptureGuide.closeUpPhotos) photos" }
        let photos = frames == 1 ? "1 frame" : "\(frames) frames"
        return model.guide.loops(for: item).map { "\(photos) · \($0 == 1 ? "1 loop" : "\($0) loops")" } ?? photos
    }

    /// "Close-up 2 of 6 · Crankset", or the pass title.
    private func heading(_ item: CaptureGuide.Item) -> String {
        guard let index = CaptureGuide.closeUps.firstIndex(of: item) else { return item.title }
        return "Close-up \(index + 1) of \(CaptureGuide.closeUps.count) · \(item.title)"
    }

    private func intro(_ item: CaptureGuide.Item) -> some View {
        let closeUp = CaptureGuide.closeUps.contains(item)
        return Button { model.startNow() } label: {
            VStack(spacing: 6) {
                Text(heading(item)).font(.title3.weight(.semibold))
                Text(item.detail).font(.callout)
                if closeUp || item == CaptureGuide.passes.first {
                    Text(closeUp ? CaptureGuide.closeUpMethod : CaptureGuide.rhythm).font(.callout)
                }
                Text("Starts in a moment. Tap to start now.").font(.footnote).foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            .padding(16)
            .frame(maxWidth: .infinity)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Starts saving photos now")
    }

    @ViewBuilder
    private var controls: some View {
        switch model.phase {
        case .ready:
            hint("Fit the whole bike in view. Start beside the rear wheel. \(CaptureGuide.rhythm)")
            bigButton("Start recording") { model.start() }
                .disabled(model.error != nil)
        case .recording:
            VStack(spacing: 10) {
                switch model.guide.stage {
                case .segment(let item) where model.inIntro:
                    intro(item)
                    bigButton("Finish") { model.review() }
                case .segment(let item) where model.guide.isCloseUp:
                    hint("\(heading(item)) · \(min(model.guide.frames(for: item), CaptureGuide.closeUpPhotos)) of \(CaptureGuide.closeUpPhotos)\n\(item.detail)")
                    HStack(spacing: 16) {
                        Button("Next part") { model.next() }
                            .buttonStyle(.bordered)
                            .controlSize(.large)
                        bigButton("Finish") { model.review() }
                    }
                case .segment(let item):
                    hint(model.guide.loopsLine(for: item).map { "\($0)\n\(item.detail)" } ?? item.detail)
                    bigButton("✓ \(item.title) done") { model.toggleChecklistItem(item) }
                    HStack(spacing: 16) {
                        if item == CaptureGuide.passes.last {
                            Button("Skip") { model.next() }
                                .buttonStyle(.bordered)
                                .controlSize(.large)
                        }
                        bigButton("Finish") { model.review() }
                    }
                case .setup, .review:
                    bigButton("Finish") {
                        if model.shotCount < 20 { confirmFewFrames = true }
                        else { end(cancelled: false) }
                    }
                }
            }
        case .saving:
            ProgressView("Saving recording…")
                .padding(12)
                .background(.ultraThinMaterial, in: Capsule())
        case .saveFailed:
            bigButton("Retry save") { end(cancelled: cancelling) }
        }
    }

    private func end(cancelled: Bool) {
        if model.phase == .ready, cancelled {
            model.close()
            library.delete(model.record.id)
            dismiss()
            return
        }
        cancelling = cancelled
        Task {
            guard let record = await model.finish(cancelled: cancelled, library: library) else { return }
            if !cancelled || record.imageCount > 0 { onCaptured(record) }
            dismiss()
        }
    }

    private func hint(_ text: String) -> some View {
        Text(text)
            .font(.callout)
            .multilineTextAlignment(.center)
            .padding(12)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }

    private func bigButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
    }
}

private struct CameraPreview: UIViewRepresentable {
    let session: ARSession

    func makeUIView(context: Context) -> ARView {
        let view = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
        view.session = session
        return view
    }

    func updateUIView(_ view: ARView, context: Context) {}
}
