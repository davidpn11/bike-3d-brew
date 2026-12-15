import ImageIO
import UIKit
import XCTest
@testable import BikeCapture

final class RecordingExportTests: XCTestCase {
    @MainActor
    func testInterruptedRecordingExportsDepthPosesAndBrowserPhoto() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let library = BikeLibrary(root: folder)
        var record = try library.create(name: UUID().uuidString, mode: .recording)
        record.checklist = [.init(id: "cockpit", label: "Cockpit", done: true, pass: 6, kind: "closeUp", startedAt: 0, checkedAt: 0.8, frames: 1)]
        let capture = library.folder(for: record.id)
        let images = library.imagesFolder(for: record.id)
        let stem = "frame_00001"
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let jpeg = UIGraphicsImageRenderer(size: CGSize(width: 2560, height: 1440), format: format)
            .jpegData(withCompressionQuality: 0.9) { context in
                UIColor.red.setFill()
                context.fill(CGRect(x: 0, y: 0, width: 2560, height: 1440))
            }
        try jpeg.write(to: images.appending(path: "\(stem).jpg"))
        try Data([0, 0, 128, 63]).write(to: capture.appending(path: "depth/\(stem).depth"))
        try Data([2]).write(to: capture.appending(path: "depth/\(stem).conf"))
        let pose = PosesFile.Sample(
            sample: 1, file: "\(stem).jpg",
            transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
            camera: .init(model: "PINHOLE", width: 2560, height: 1440, fx: 1500, fy: 1500, cx: 1280, cy: 720),
            time: 0.5, depth: .init(file: "depth/\(stem).depth", confidence: "depth/\(stem).conf", width: 1, height: 1),
            tracking: "normal"
        )
        try JSONEncoder().encode(pose).write(to: library.checkpointFolder(for: record.id).appending(path: "\(stem).json"))

        let zip = try await BundleExporter.export(record, library: library)
        defer { try? FileManager.default.removeItem(at: zip) }
        let archive = try Data(contentsOf: zip)
        // ZIP directory entries expose their paths without decompressing the payloads.
        for path in ["manifest.json", "poses.json", "images/\(stem).jpg", "depth/\(stem).depth", "depth/\(stem).conf", "photos/\(stem).jpg"] {
            XCTAssertNotNil(archive.range(of: Data(path.utf8)), path)
        }
        XCTAssertNil(archive.range(of: Data("checkpoint/".utf8)))

        let manifestData = try Data(contentsOf: capture.appending(path: "manifest.json"))
        let manifest = try XCTUnwrap(JSONSerialization.jsonObject(with: manifestData) as? [String: Any])
        XCTAssertEqual(manifest["app"] as? String, AppVersion.label)
        XCTAssertEqual(manifest["mode"] as? String, "recording")
        XCTAssertEqual(manifest["depth"] as? String, "depth/")
        XCTAssertEqual(manifest["imageCount"] as? Int, 1)
        XCTAssertTrue(manifest["model"] is NSNull)
        let checklist = try XCTUnwrap(manifest["checklist"] as? [[String: Any]])
        XCTAssertEqual(checklist.first?["kind"] as? String, "closeUp")
        XCTAssertEqual(checklist.first?["checkedAt"] as? Double, 0.8)
        XCTAssertEqual(checklist.first?["frames"] as? Int, 1)
        XCTAssertNil(checklist.first?["pass"])
        let poses = try JSONDecoder().decode(PosesFile.self, from: Data(contentsOf: library.posesURL(for: record.id)))
        XCTAssertEqual(poses.samples.map(\.file), ["\(stem).jpg"])
        XCTAssertEqual(poses.samples.first?.depth?.width, 1)

        let photos = folder.appending(path: "photos")
        try BundleExporter.writePhotos(from: images, to: photos)
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(photos.appending(path: "\(stem).jpg") as CFURL, nil))
        let thumbnail = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(max(thumbnail.width, thumbnail.height), 2048)
    }
}
