import RealityKit
import SwiftUI

struct CaptureScreen: View {
    @Environment(BikeLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
    @AppStorage("captureVoiceEnabled") private var voiceEnabled = true
    @State private var model: CaptureModel
    @State private var showChecklist = false
    @State private var confirmFewShots = false
    @State private var stallTick = Date.now
    let onCaptured: (BikeRecord) -> Void

    init(record: BikeRecord, onCaptured: @escaping (BikeRecord) -> Void) {
        _model = State(initialValue: CaptureModel(record: record))
        self.onCaptured = onCaptured
    }

    var body: some View {
        ZStack {
            ObjectCaptureView(session: model.session)
                .ignoresSafeArea()
            VStack {
                topBar
                if showChecklist { checklist }
                Spacer()
                if !model.feedback.isEmpty {
                    Text(model.feedback.joined(separator: " · "))
                        .font(.callout.weight(.semibold))
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(.ultraThinMaterial, in: Capsule())
                }
                controls.padding(.bottom, 24)
            }
            .padding()
        }
        .task {
            model.setVoiceEnabled(voiceEnabled)
            model.start(images: library.imagesFolder(for: model.record.id), checkpoint: library.checkpointFolder(for: model.record.id))
        }
        .onDisappear {
            model.setVoiceEnabled(false)
            model.stopObserving()
        }
        .onChange(of: model.phase) { _, phase in
            if phase == .completed { complete() }
            if case .failed(let message) = phase { preserveCapture(error: message) }
        }
        .task {
            while !Task.isCancelled {
                stallTick = .now
                model.refreshVoiceGuidance()
                try? await Task.sleep(for: .seconds(1))
            }
        }
        .alert("Very few shots", isPresented: $confirmFewShots) {
            Button("Keep capturing", role: .cancel) { }
            Button("Finish anyway", role: .destructive) { model.finish() }
        } message: {
            Text("The model may fail with fewer than 20 photos. Finish and keep these images anyway?")
        }
        .statusBarHidden()
    }

    private var topBar: some View {
        VStack(alignment: .trailing, spacing: 3) {
            HStack {
                Button("Cancel", role: .cancel) {
                    model.setVoiceEnabled(false)
                    model.cancel()
                    preserveCapture(error: "Capture cancelled")
                    dismiss()
                }
                .buttonStyle(.bordered)
                Spacer()
                if model.phase == .capturing {
                    Button { model.toggleDiagnostics() } label: {
                        Text("\(model.shotCount) shots")
                            .font(.footnote.monospacedDigit())
                            .padding(8)
                            .background(.ultraThinMaterial, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Toggles capture diagnostics")
                }
                Button {
                    voiceEnabled.toggle()
                    model.setVoiceEnabled(voiceEnabled)
                } label: {
                    Image(systemName: voiceEnabled ? "speaker.wave.2" : "speaker.slash")
                        .frame(minWidth: 44, minHeight: 44)
                        .background(.ultraThinMaterial, in: Circle())
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(voiceEnabled ? "Mute voice cues" : "Unmute voice cues")
                Button { showChecklist.toggle() } label: {
                    Label("Checklist \(model.guide.done)/\(model.guide.total)", systemImage: showChecklist ? "checklist.checked" : "checklist")
                        .font(.footnote.monospacedDigit())
                }
                .buttonStyle(.bordered)
                .accessibilityHint(showChecklist ? "Hides the capture checklist" : "Shows the capture checklist")
            }
            if model.phase == .capturing, model.diagnosticsVisible {
                Text(model.diagnosticLine)
                    .font(.caption2.monospaced())
                    .multilineTextAlignment(.trailing)
                    .padding(8)
                    .background(.ultraThinMaterial, in: Capsule())
            }
        }
    }

    private var checklist: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text("Horseshoe passes").font(.headline)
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
                if let shots { Text("\(shots) shots").font(.caption.monospacedDigit()) }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(model.guide.isDone(item) ? "Checked" : "Unchecked")
    }

    private var canEditChecklist: Bool {
        switch model.phase {
        case .ready, .detecting, .capturing: true
        default: false
        }
    }

    @ViewBuilder
    private var controls: some View {
        let _ = stallTick
        switch model.phase {
        case .starting, .finishing:
            ProgressView().controlSize(.large)
        case .ready:
            if model.record.mode == .object {
                hint(model.stallHint ?? "Stand back so the whole bike is in frame, on a plain floor with even light. Shiny paint? See the checklist tips.")
                bigButton("Detect bike") { model.startDetecting() }
            } else {
                hint(model.stallHint ?? "Area mode: follow the horseshoe path, keeping the bike centered.")
                bigButton("Start capture") { model.startCapturing() }
            }
        case .detecting:
            hint(model.stallHint ?? "Fit the box around the bike from tyre to bar tape. Keep the stand outside the box.")
            HStack {
                Button("Reset box") { model.resetDetection() }.buttonStyle(.bordered)
                bigButton("Start capture") { model.startCapturing() }
            }
        case .capturing:
            VStack(spacing: 10) {
                let warnings = [model.scanPassHint, model.stallHint].compactMap { $0 }
                hint(warnings.isEmpty ? model.guide.nextPass?.detail ?? CaptureGuide.passesDone : warnings.joined(separator: "\n"))
                if let pass = model.guide.nextPass {
                    bigButton("✓ \(pass.title) done") { model.toggleChecklistItem(pass) }
                }
                bigButton("Finish") { requestFinish() }
            }
        case .completed:
            EmptyView()
        case .failed(let message):
            VStack {
                hint(message)
                bigButton("Close") {
                    preserveCapture(error: message)
                    dismiss()
                }
            }
        }
    }

    private func complete() {
        let id = model.record.id
        let count = library.imageCount(for: id)
        library.update(id) {
            $0.status = .captured
            $0.imageCount = count
            $0.checklist = model.guide.checklist
        }
        if let record = library.bikes.first(where: { $0.id == id }) { onCaptured(record) }
        dismiss()
    }

    private func requestFinish() {
        if model.shotCount < 20 {
            confirmFewShots = true
        } else {
            model.finish()
        }
    }

    private func preserveCapture(error: String) {
        let id = model.record.id
        let count = library.imageCount(for: id)
        library.update(id) {
            $0.status = .failed
            $0.imageCount = count
            $0.lastError = error
            $0.checklist = model.guide.checklist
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
