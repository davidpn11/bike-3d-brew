import ARKit
import RealityKit
import SwiftUI

struct CaptureScreen: View {
    @Environment(BikeLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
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
            VStack {
                topBar
                if showChecklist { checklist }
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
                    } else if let feedback = model.feedback {
                        hint(feedback)
                    }
                }
                controls
            }
            .padding()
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
            if model.phase == .recording {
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

    private var checklist: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Label(CaptureGuide.shootingTip, systemImage: "sun.max").font(.caption)
                Text("Passes").font(.headline).padding(.top, 4)
                Label(CaptureGuide.setupTip, systemImage: "lightbulb").font(.caption)
                ForEach(CaptureGuide.passes) { item in
                    row(item, shots: model.guide.shotCount(for: item, totalShots: model.shotCount))
                }
                Text("Close-ups").font(.headline).padding(.top, 4)
                ForEach(CaptureGuide.closeUps) { item in
                    row(item)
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
                if let shots { Text("\(shots) frames").font(.caption.monospacedDigit()) }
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

    @ViewBuilder
    private var controls: some View {
        switch model.phase {
        case .ready:
            hint("Fit the whole bike in view. Start beside the rear wheel.")
            bigButton("Start recording") { model.start() }
                .disabled(model.error != nil)
        case .recording:
            VStack(spacing: 10) {
                hint(model.guide.nextPass?.detail ?? CaptureGuide.passesDone)
                if let pass = model.guide.nextPass {
                    bigButton("✓ \(pass.title) done") { model.toggleChecklistItem(pass) }
                }
                HStack(spacing: 16) {
                    Button { model.shutter() } label: {
                        Label("Close-up", systemImage: "camera")
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(!model.trackingNormal || !model.hasDepth)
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
