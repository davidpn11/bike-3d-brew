import CoreGraphics
import CoreMotion
import CoreVideo
import Foundation
import ImageIO
import RealityKit
import simd

final class Recording: Sequence {
    private struct Poses: Decodable {
        let schema: String
        let samples: [Frame]
    }

    private struct Frame: Decodable {
        struct Depth: Decodable {
            let file: String
            let confidence: String
            let width: Int
            let height: Int
        }
        struct Camera: Decodable {
            let width: Int
            let height: Int
            let fx: Double
            let fy: Double
            let cx: Double
            let cy: Double
        }

        let file: String
        let transform: [Double]
        let time: Double
        let tracking: String
        let camera: Camera
        let depth: Depth
    }

    private let folder: URL
    private let frames: [Frame]
    private let includeDepth: Bool
    private let minConfidence: UInt8
    private(set) var failure: Error?
    private(set) var depthPixels: [Int: Int] = [:]
    var totalDepthPixels: Int { frames.reduce(0) { $0 + $1.depth.width * $1.depth.height } }
    var count: Int { frames.count }
    var filenames: [Int: String] { Dictionary(uniqueKeysWithValues: frames.enumerated().map { ($0.offset, $0.element.file) }) }
    /// ARKit camera-to-world transforms by sample ID (invalid ones are left out; their samples fail on load).
    var transforms: [Int: simd_float4x4] {
        var result: [Int: simd_float4x4] = [:]
        for (id, frame) in frames.enumerated() where frame.transform.count == 16 && frame.transform.allSatisfy(\.isFinite) {
            let m = frame.transform.map(Float.init)
            result[id] = simd_float4x4(SIMD4(m[0], m[1], m[2], m[3]), SIMD4(m[4], m[5], m[6], m[7]),
                                       SIMD4(m[8], m[9], m[10], m[11]), SIMD4(m[12], m[13], m[14], m[15]))
        }
        return result
    }

    /// `minConfidence` is ARKit's 0 low, 1 medium, 2 high; pixels below it are passed as NaN.
    init(folder: URL, includeDepth: Bool, minConfidence: UInt8) throws {
        self.folder = folder
        self.includeDepth = includeDepth
        self.minConfidence = minConfidence
        let posesURL = folder.appendingPathComponent("poses.json")
        guard let size = try posesURL.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 16 << 20 else {
            throw CLIError("recording poses.json is too large")
        }
        let poses = try JSONDecoder().decode(Poses.self, from: Data(contentsOf: posesURL))
        guard poses.schema == "bike-poses/1" else { throw CLIError("invalid recording poses schema") }
        let tracked = poses.samples.filter { $0.tracking == "normal" }
        if let invalid = tracked.first(where: { !(1...2048).contains($0.depth.width) || !(1...2048).contains($0.depth.height) }) {
            throw CLIError("invalid depth dimensions: \(invalid.file)")
        }
        // Stable ordering when two samples share a timestamp.
        frames = tracked.enumerated().sorted {
            $0.element.time == $1.element.time ? $0.offset < $1.offset : $0.element.time < $1.element.time
        }.map(\.element)
    }

    func makeIterator() -> AnyIterator<PhotogrammetrySample> {
        var next = frames.indices.makeIterator()
        // Decode on demand so a recording's full-resolution buffers are never held here all at once.
        return AnyIterator {
            guard self.failure == nil, let id = next.next() else { return nil }
            let frame = self.frames[id]
            do {
                return try autoreleasepool { try self.makeSample(frame, id: id) }
            } catch {
                self.failure = CLIError("could not load \(frame.file): \(error.localizedDescription)")
                return nil
            }
        }
    }

    private func makeSample(_ frame: Frame, id: Int) throws -> PhotogrammetrySample {
        guard frame.file.range(of: #"^frame_[0-9]{5}\.jpg$"#, options: .regularExpression) != nil,
              frame.transform.count == 16, frame.transform.allSatisfy(\.isFinite) else {
            throw CLIError("invalid frame name or transform")
        }
        let camera = frame.camera
        let url = folder.appendingPathComponent("images").appendingPathComponent(frame.file)
        guard (1...8192).contains(camera.width), (1...8192).contains(camera.height),
              camera.fx > 0, camera.fy > 0,
              let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              properties[kCGImagePropertyPixelWidth] as? Int == camera.width,
              properties[kCGImagePropertyPixelHeight] as? Int == camera.height,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw CLIError("JPEG dimensions do not match recording intrinsics or JPEG could not be decoded")
        }
        let color = try pixelBuffer(camera.width, camera.height, kCVPixelFormatType_32BGRA)
        try withPixels(color) { pixels, stride in
            guard let context = CGContext(
                data: pixels, width: camera.width, height: camera.height,
                bitsPerComponent: 8, bytesPerRow: stride, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
            ) else { throw CLIError("could not create JPEG drawing context") }
            context.draw(image, in: CGRect(x: 0, y: 0, width: camera.width, height: camera.height))
        }
        var sample = PhotogrammetrySample(id: id, image: color)
        // Rᵀ × (0, −1, 0) takes world gravity into the ARKit camera's axes.
        let m = frame.transform
        sample.gravity = CMAcceleration(x: -m[1], y: -m[5], z: -m[9])
        // RealityKit's camera intrinsics are read-only. Its EXIF focal-length hint uses the 35 mm diagonal.
        let focalLength = hypot(36, 24) / hypot(Double(camera.width) / camera.fx, Double(camera.height) / camera.fy)
        sample.metadata = ["ExifFocalLengthIn35mmFilm": focalLength, "TIFFOrientation": 1]
        if includeDepth {
            let (map, valid) = try loadDepth(frame)
            if valid > 0 { sample.depthDataMap = map }
            depthPixels[id] = valid
        }
        return sample
    }

    private func loadDepth(_ frame: Frame) throws -> (CVPixelBuffer, Int) {
        let depth = frame.depth
        let stem = String(frame.file.dropLast(4))
        let count = depth.width * depth.height
        func read(_ path: String, name: String, bytes: Int) throws -> Data {
            guard path == name || path == "depth/" + name else { throw CLIError("invalid depth file path") }
            let url = folder.appendingPathComponent("depth").appendingPathComponent(name)
            guard try url.resourceValues(forKeys: [.fileSizeKey]).fileSize == bytes else {
                throw CLIError("wrong byte count for \(name)")
            }
            let data = try Data(contentsOf: url)
            guard data.count == bytes else { throw CLIError("wrong byte count for \(name)") }
            return data
        }

        let values = try read(depth.file, name: stem + ".depth", bytes: count * 4)
        let confidence = try read(depth.confidence, name: stem + ".conf", bytes: count)
        let map = try pixelBuffer(depth.width, depth.height, kCVPixelFormatType_DepthFloat32)
        var valid = 0
        try withPixels(map) { pixels, stride in
            values.withUnsafeBytes { source in
                for y in 0..<depth.height {
                    let row = pixels.advanced(by: y * stride).assumingMemoryBound(to: Float32.self)
                    for x in 0..<depth.width {
                        let i = y * depth.width + x
                        let bits = source.loadUnaligned(fromByteOffset: i * 4, as: UInt32.self)
                        let meters = Float32(bitPattern: UInt32(littleEndian: bits))
                        if (minConfidence...2).contains(confidence[i]) && meters.isFinite && meters > 0 {
                            row[x] = meters
                            valid += 1
                        } else {
                            row[x] = .nan
                        }
                    }
                }
            }
        }
        return (map, valid)
    }

    private func pixelBuffer(_ width: Int, _ height: Int, _ format: OSType) throws -> CVPixelBuffer {
        var buffer: CVPixelBuffer?
        let attributes = [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary
        let status = CVPixelBufferCreate(nil, width, height, format, attributes, &buffer)
        guard status == kCVReturnSuccess, let buffer else { throw CLIError("could not allocate pixel buffer (\(status))") }
        return buffer
    }

    private func withPixels(_ buffer: CVPixelBuffer, _ write: (UnsafeMutableRawPointer, Int) throws -> Void) throws {
        guard CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess else { throw CLIError("could not lock pixel buffer") }
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard let pixels = CVPixelBufferGetBaseAddress(buffer) else { throw CLIError("missing pixel buffer data") }
        try write(pixels, CVPixelBufferGetBytesPerRow(buffer))
    }
}
