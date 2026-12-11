import SwiftUI

struct LibraryView: View {
    @Environment(BikeLibrary.self) private var library
    @Binding var capturing: BikeRecord?
    @Binding var path: [UUID]
    @State private var showingNew = false
    @State private var newName = ""
    @State private var error: String?

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if !RecordingSession.isSupported {
                    Section {
                        Label("Recording needs an iPhone or iPad with LiDAR. You can still review and share existing bikes.", systemImage: "exclamationmark.triangle")
                            .font(.callout)
                    }
                }
                Section {
                    ForEach(library.bikes) { bike in
                        NavigationLink(value: bike.id) { BikeRow(bike: bike) }
                    }
                    .onDelete { offsets in
                        for index in offsets { library.delete(library.bikes[index].id) }
                    }
                } footer: {
                    if library.bikes.isEmpty {
                        Text("Tap + to capture your first bike. Put it on a kickstand or stand on a plain floor, with soft even light.")
                    }
                }
            }
            .navigationTitle("Bikes")
            .navigationDestination(for: UUID.self) { id in BikeDetailView(bikeID: id) }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { showingNew = true } label: { Image(systemName: "plus") }
                        .disabled(!RecordingSession.isSupported)
                        .accessibilityLabel("Capture a new bike")
                }
            }
            .alert("New bike", isPresented: $showingNew) {
                TextField("Name (e.g. Canyon Aeroad CF SLX)", text: $newName)
                Button("Continue") { startCapture() }
                Button("Cancel", role: .cancel) {}

            }
            .alert("Error", isPresented: .constant(error != nil), presenting: error) { _ in
                Button("OK") { error = nil }
            } message: { Text($0) }
        }
    }

    private func startCapture() {
        let name = newName.trimmingCharacters(in: .whitespaces)
        do {
            capturing = try library.create(name: name.isEmpty ? "Bike \(library.bikes.count + 1)" : name, mode: .recording)
            newName = ""
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct BikeRow: View {
    let bike: BikeRecord

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(bike.name).font(.headline)
            HStack(spacing: 6) {
                Text(bike.createdAt, style: .date)
                Text("·")
                Text(statusText)
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
    }

    private var statusText: String {
        switch bike.status {
        case .capturing: "Capture interrupted"
        case .captured: "\(bike.imageCount) photos · not built yet"
        case .reconstructing: "Building model…"
        case .ready: "3D model ready"
        case .failed: bike.lastError ?? "Failed"
        }
    }
}
