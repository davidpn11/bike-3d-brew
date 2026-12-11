import SwiftUI

enum AppVersion {
    static let label = Bundle.main.object(forInfoDictionaryKey: "BikeCaptureVersionLabel") as? String
        ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        ?? ""
}

@main
struct BikeCaptureApp: App {
    @State private var library = BikeLibrary()
    @State private var capturing: BikeRecord?
    @State private var path: [UUID] = []

    var body: some Scene {
        WindowGroup {
            LibraryView(capturing: $capturing, path: $path)
                .versionOverlay()
                .fullScreenCover(item: $capturing) { record in
                    CaptureScreen(record: record) { captured in path = [captured.id] }
                        .versionOverlay()
                }
                .environment(library)
                .tint(.orange)
        }
    }
}

private extension View {
    func versionOverlay() -> some View {
        safeAreaInset(edge: .bottom, alignment: .leading, spacing: 0) {
            Text(AppVersion.label)
                .font(.caption2.monospaced())
                .foregroundStyle(.white)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(.black.opacity(0.8), in: Capsule())
                .padding(.leading, 10)
                .padding(.bottom, 4)
                .accessibilityLabel("Bike Capture version \(AppVersion.label)")
                .allowsHitTesting(false)
        }
    }
}
