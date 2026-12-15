import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Packs a bike folder into a bike-capture/1 zip for AirDrop or Files.
enum BundleExporter {
    struct ChecklistItem: Codable {
        var id: String
        var label: String
        var done: Bool
        var kind: String?
        var startedAt: Double?
        var checkedAt: Double?
        var frames: Int?
    }

    struct Manifest: Encodable {
        var schema = "bike-capture/1"
        var name: String
        var createdAt: Date
        var device: String
        var systemVersion: String
        var app: String
        var mode: BikeRecord.CaptureMode
        var model: String?
        var poses: String?
        var images = "images/"
        var photos: String? = "photos/"
        var depth: String?
        var imageCount: Int
        var checklist: [ChecklistItem]?

        private enum CodingKeys: String, CodingKey {
            case schema, name, createdAt, device, systemVersion, app, mode, model, poses, images, photos, depth, imageCount, checklist
        }

        func encode(to encoder: Encoder) throws {
            var values = encoder.container(keyedBy: CodingKeys.self)
            try values.encode(schema, forKey: .schema)
            try values.encode(name, forKey: .name)
            try values.encode(createdAt, forKey: .createdAt)
            try values.encode(device, forKey: .device)
            try values.encode(systemVersion, forKey: .systemVersion)
            try values.encode(app, forKey: .app)
            try values.encode(mode, forKey: .mode)
            try values.encode(model, forKey: .model)
            try values.encode(poses, forKey: .poses)
            try values.encode(images, forKey: .images)
            try values.encodeIfPresent(photos, forKey: .photos)
            try values.encodeIfPresent(depth, forKey: .depth)
            try values.encode(imageCount, forKey: .imageCount)
            try values.encodeIfPresent(checklist, forKey: .checklist)
        }

        func write(to folder: URL) throws {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            encoder.dateEncodingStrategy = .iso8601
            try encoder.encode(self).write(to: folder.appending(path: "manifest.json"), options: .atomic)
        }
    }

    /// Long edge of the browser copies: plenty for a full-screen close-up, ~0.5 MB each.
    static let photoMaxPixels = 2048

    @MainActor
    static func manifest(for record: BikeRecord, hasModel: Bool, hasPoses: Bool) -> Manifest {
        let recording = record.mode == .recording
        return Manifest(
            name: record.name,
            createdAt: record.createdAt,
            device: UIDevice.current.model,
            systemVersion: UIDevice.current.systemVersion,
            app: record.app ?? AppVersion.label,
            mode: record.mode,
            model: hasModel && !recording ? "model.usdz" : nil,
            poses: hasPoses ? "poses.json" : nil,
            depth: recording ? "depth/" : nil,
            imageCount: record.imageCount,
            checklist: record.checklist.isEmpty ? nil : record.checklist.map {
                ChecklistItem(id: $0.id, label: $0.label, done: $0.done, kind: $0.kind, startedAt: $0.startedAt, checkedAt: $0.checkedAt, frames: $0.frames)
            }
        )
    }

    @MainActor
    static func export(_ record: BikeRecord, library: BikeLibrary) async throws -> URL {
        let folder = library.folder(for: record.id)
        var current = record
        current.imageCount = library.imageCount(for: record.id)
        let recording = record.mode == .recording
        let manifest = manifest(for: current, hasModel: library.hasModel(record.id),
                                hasPoses: recording || FileManager.default.fileExists(atPath: library.posesURL(for: record.id).path))
        let name = safeName(record.name), id = record.id
        return try await Task.detached(priority: .userInitiated) {
            let poses = folder.appending(path: "poses.json")
            if recording, !FileManager.default.fileExists(atPath: poses.path) {
                try PosesFile(samples: RecordingFrameWriter.recoverSamples(in: folder)).write(to: poses)
            }
            try manifest.write(to: folder)
            return try pack(folder: folder, id: id, name: name)
        }.value
    }

    private static func pack(folder: URL, id: UUID, name: String) throws -> URL {
        let fm = FileManager.default
        // Stage everything except the (large, device-specific) checkpoint.
        let staging = fm.temporaryDirectory.appending(path: "export-\(id.uuidString)", directoryHint: .isDirectory)
        try? fm.removeItem(at: staging)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: staging) }
        for item in try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) where item.lastPathComponent != "checkpoint" {
            try fm.copyItem(at: item, to: staging.appending(path: item.lastPathComponent))
        }
        try writePhotos(from: folder.appending(path: "images", directoryHint: .isDirectory), to: staging.appending(path: "photos", directoryHint: .isDirectory))

        // NSFileCoordinator's .forUploading option zips a directory for us.
        var zipURL: URL?
        var coordinationError: NSError?
        var copyError: Error?
        let destination = fm.temporaryDirectory.appending(path: "\(name).bikecapture.zip")
        NSFileCoordinator().coordinate(readingItemAt: staging, options: .forUploading, error: &coordinationError) { tempZip in
            do {
                try? fm.removeItem(at: destination)
                try fm.copyItem(at: tempZip, to: destination)
                zipURL = destination
            } catch {
                copyError = error
            }
        }
        if let coordinationError { throw coordinationError }
        if let copyError { throw copyError }
        guard let zipURL else { throw CocoaError(.fileWriteUnknown) }
        return zipURL
    }

    /// JPEG copies for browsers, with the long edge capped at photoMaxPixels. The
    /// thumbnail call applies the EXIF orientation to the pixels and no metadata is copied, so
    /// the JPEGs are upright with orientation 1 (no double rotation in browsers).
    static func writePhotos(from images: URL, to photos: URL) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: photos, withIntermediateDirectories: true)
        let originals = try fm.contentsOfDirectory(at: images, includingPropertiesForKeys: nil)
            .filter { ["heic", "heif", "jpg", "jpeg"].contains($0.pathExtension.lowercased()) }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: photoMaxPixels,
        ]
        for original in originals {
            autoreleasepool { writeJPEG(original, into: photos, options: options) }
        }
    }

    private static func writeJPEG(_ original: URL, into photos: URL, options: [CFString: Any]) {
        // A photo that fails to convert is skipped: the web side can use the original.
        guard let source = CGImageSourceCreateWithURL(original as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return }
        let out = photos.appending(path: original.deletingPathExtension().lastPathComponent + ".jpg")
        guard let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        if !CGImageDestinationFinalize(dest) { try? FileManager.default.removeItem(at: out) }
    }

    private static func safeName(_ name: String) -> String {
        let cleaned = name.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }.joined(separator: "-")
        return cleaned.isEmpty ? "bike" : cleaned.lowercased()
    }
}
