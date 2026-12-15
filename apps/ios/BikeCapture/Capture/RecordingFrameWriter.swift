import ARKit
import CoreImage
import Foundation
import ImageIO

enum RecordingFrameWriter {
    struct Result {
        let sample: PosesFile.Sample
        let distance: Float?
    }

    private static let context = CIContext()
    private static let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

    static func write(_ frame: ARFrame, depth: ARDepthData, confidence: CVPixelBuffer, to folder: URL, sample: Int, time: Double,
                      highRes: Bool = false, segment: String? = nil, closeUp: Bool = false) throws -> Result {
        let stem = String(format: "frame_%05d", sample)
        let imageURL = folder.appending(path: "images/\(stem).jpg")
        let depthURL = folder.appending(path: "depth/\(stem).depth")
        let confidenceURL = folder.appending(path: "depth/\(stem).conf")
        let captured = frame.capturedImage
        let image = CIImage(cvPixelBuffer: captured)
        let width = CVPixelBufferGetWidth(captured), height = CVPixelBufferGetHeight(captured)
        let depthWidth = CVPixelBufferGetWidth(depth.depthMap), depthHeight = CVPixelBufferGetHeight(depth.depthMap)
        guard CVPixelBufferGetPixelFormatType(depth.depthMap) == kCVPixelFormatType_DepthFloat32,
              CVPixelBufferGetPixelFormatType(confidence) == kCVPixelFormatType_OneComponent8,
              depthWidth == CVPixelBufferGetWidth(confidence), depthHeight == CVPixelBufferGetHeight(confidence) else {
            throw CocoaError(.fileWriteUnknown)
        }

        // iOS is little-endian. Strip each buffer's row padding before writing.
        let depths = try packedBytes(depth.depthMap, bytesPerPixel: MemoryLayout<Float32>.size)
        let confidences = try packedBytes(confidence, bytesPerPixel: 1)
        let intrinsics = frame.camera.intrinsics
        let scaleX = Float(width) / Float(frame.camera.imageResolution.width)
        let scaleY = Float(height) / Float(frame.camera.imageResolution.height)
        let pose = PosesFile.Sample(
            sample: sample,
            file: imageURL.lastPathComponent,
            transform: PosesFile.flatten(frame.camera.transform),
            camera: .init(model: "PINHOLE", width: width, height: height,
                          fx: intrinsics.columns.0.x * scaleX, fy: intrinsics.columns.1.y * scaleY,
                          cx: intrinsics.columns.2.x * scaleX, cy: intrinsics.columns.2.y * scaleY),
            time: time,
            depth: .init(file: "depth/\(depthURL.lastPathComponent)", confidence: "depth/\(confidenceURL.lastPathComponent)",
                         width: depthWidth, height: depthHeight),
            tracking: "normal",
            highRes: highRes ? true : nil,
            segment: segment,
            closeUp: closeUp ? true : nil
        )
        // A JPEG commits its depth pair and recovery pose. Export can recover after an app interruption.
        let journal = folder.appending(path: "checkpoint/\(stem).json")
        do {
            try depths.write(to: depthURL, options: .atomic)
            try confidences.write(to: confidenceURL, options: .atomic)
            try JSONEncoder().encode(pose).write(to: journal, options: .atomic)
            try jpegData(image).write(to: imageURL, options: .atomic)
        } catch {
            for url in [imageURL, depthURL, confidenceURL, journal] { try? FileManager.default.removeItem(at: url) }
            throw error
        }
        return Result(sample: pose, distance: medianCenterDepth(depths, confidence: confidences, width: depthWidth, height: depthHeight))
    }

    static func recoverSamples(in folder: URL) throws -> [PosesFile.Sample] {
        let fm = FileManager.default
        let images = try fm.contentsOfDirectory(at: folder.appending(path: "images"), includingPropertiesForKeys: nil)
        let decoder = JSONDecoder()
        return try images.filter { $0.pathExtension == "jpg" }.map { image in
            let stem = image.deletingPathExtension().lastPathComponent
            let journal = folder.appending(path: "checkpoint/\(stem).json")
            return try decoder.decode(PosesFile.Sample.self, from: Data(contentsOf: journal))
        }.sorted { $0.sample < $1.sample }
    }

    private static func jpegData(_ image: CIImage) throws -> Data {
        let quality = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
        guard let data = context.jpegRepresentation(of: image, colorSpace: colorSpace, options: [quality: 0.9]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        return data
    }

    private static func packedBytes(_ buffer: CVPixelBuffer, bytesPerPixel: Int) throws -> Data {
        guard CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { throw CocoaError(.fileReadUnknown) }
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else { throw CocoaError(.fileReadUnknown) }
        let pitch = CVPixelBufferGetBytesPerRow(buffer)
        let rowSize = CVPixelBufferGetWidth(buffer) * bytesPerPixel
        let height = CVPixelBufferGetHeight(buffer)
        var bytes = Data(capacity: rowSize * height)
        for row in 0..<height {
            bytes.append(base.advanced(by: row * pitch).assumingMemoryBound(to: UInt8.self), count: rowSize)
        }
        return bytes
    }

    /// Median LiDAR distance at the image centre, for the close-up focus check before anything is written.
    static func centerDepth(_ depth: ARDepthData, confidence: CVPixelBuffer) -> Float? {
        guard CVPixelBufferGetPixelFormatType(depth.depthMap) == kCVPixelFormatType_DepthFloat32,
              CVPixelBufferGetPixelFormatType(confidence) == kCVPixelFormatType_OneComponent8,
              let depths = try? packedBytes(depth.depthMap, bytesPerPixel: MemoryLayout<Float32>.size),
              let confidences = try? packedBytes(confidence, bytesPerPixel: 1) else { return nil }
        return medianCenterDepth(depths, confidence: confidences, width: CVPixelBufferGetWidth(depth.depthMap), height: CVPixelBufferGetHeight(depth.depthMap))
    }

    private static func medianCenterDepth(_ depths: Data, confidence: Data, width: Int, height: Int) -> Float? {
        let values = depths.withUnsafeBytes { bytes in
            var center: [Float] = []
            for y in stride(from: height * 3 / 8, to: height * 5 / 8, by: 4) {
                for x in stride(from: width * 3 / 8, to: width * 5 / 8, by: 4) {
                    let index = y * width + x
                    guard confidence[index] >= 1 else { continue }
                    let meters = bytes.loadUnaligned(fromByteOffset: index * MemoryLayout<Float32>.size, as: Float32.self)
                    if meters.isFinite, meters > 0 { center.append(meters) }
                }
            }
            return center.sorted()
        }
        guard values.count >= 5 else { return nil }
        return values[values.count / 2]
    }
}
