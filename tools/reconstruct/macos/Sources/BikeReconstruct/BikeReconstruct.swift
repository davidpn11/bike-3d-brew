import Foundation
import RealityKit
import simd

private typealias Session = PhotogrammetrySession

struct CLIError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

private struct Options {
    static let help = """
    Usage: bike-reconstruct <images-dir> -o <model.usdz> [options]

      --recording                               Input folder contains images/, depth/ and poses.json
      --no-depth                                Omit recording depth for comparison
      --depth-confidence high|medium|off        Recording depth to keep: high only (default), medium and high, or all
      --obb cx,cy,cz,length,height,width,yaw    Recording only: crop to this box in the ARKit frame (meters, yaw in
                                                degrees about +Y; length runs along the box's +X before the yaw)
      --detail preview|reduced|medium|full|raw|custom    Default: full
      --max-polygons <n>                        custom: polygon budget (default 250000; RealityKit makes no more)
      --texture-size 1024|2048|4096|8192        custom: texture edge in pixels (default 8192)
      --texture-maps diffuse,normal,ao,roughness,displacement|all   custom (default diffuse,normal,ao)
      --ordering unordered|sequential           Default: unordered
      --sensitivity normal|high                  Default: normal
      --no-masking                              Disable object masking
      --poses-out <poses.json>                  Export camera poses
      --checkpoint <dir>                        Save or reuse checkpoints
      --json                                    Write JSON Lines to stdout
    """
    private static let details: [String: Session.Request.Detail] = [
        "preview": .preview, "reduced": .reduced, "medium": .medium, "full": .full, "raw": .raw, "custom": .custom,
    ]
    private typealias Spec = Session.Configuration.CustomDetailSpecification
    private static let textureSizes: [String: Spec.TextureDimension] = ["1024": .oneK, "2048": .twoK, "4096": .fourK, "8192": .eightK]
    private static let textureMaps: [String: Spec.TextureMapOutputs] = [
        "diffuse": .diffuseColor, "normal": .normal, "ao": .ambientOcclusion, "roughness": .roughness,
        "displacement": .displacement, "all": .all,
    ]

    let images: URL
    let output: URL
    var detailName = "full"
    var detail: Session.Request.Detail = .full
    var configuration = Session.Configuration()
    var poses: URL?
    var json = false
    var recording = false
    var includeDepth = true
    var depthConfidence = "high"
    var box: RecordingBox?
    var custom: [String: Any] = [:]

    init(_ args: [String]) throws {
        guard let input = args.first, !input.isEmpty, !input.hasPrefix("-") else {
            throw CLIError("an images directory is required (see --help)")
        }
        images = URL(fileURLWithPath: input, isDirectory: true).standardizedFileURL
        configuration.isObjectMaskingEnabled = true
        configuration.sampleOrdering = .unordered
        configuration.featureSensitivity = .normal
        var spec = Spec()
        spec.maximumPolygonCount = 250_000
        spec.maximumTextureDimension = .eightK
        spec.outputTextureMaps = [.diffuseColor, .normal, .ambientOcclusion]
        // Lossless maps: the web step re-bakes and compresses them.
        spec.textureFormat = .png
        var customNames = (polygons: "250000", size: "8192", maps: "diffuse,normal,ao")
        var customFlag: String?

        var output: URL?
        var flags = args.dropFirst().makeIterator()
        while let flag = flags.next() {
            func value() throws -> String {
                // A leading "-" means a missing value, unless it starts a number (an --obb coordinate).
                guard let value = flags.next(), !value.isEmpty,
                      !value.hasPrefix("-") || value.dropFirst().first.map({ $0.isNumber || $0 == "." }) == true else {
                    throw CLIError("missing value for \(flag)")
                }
                return value
            }

            switch flag {
            case "-o", "--out":
                output = URL(fileURLWithPath: try value()).standardizedFileURL
            case "--recording":
                recording = true
            case "--no-depth":
                includeDepth = false
            case "--depth-confidence":
                depthConfidence = try value()
                guard ["high", "medium", "off"].contains(depthConfidence) else {
                    throw CLIError("unknown depth confidence '\(depthConfidence)' (expected high, medium or off)")
                }
            case "--obb":
                box = try RecordingBox(try value())
            case "--max-polygons":
                customFlag = flag
                customNames.polygons = try value()
                guard let count = UInt(customNames.polygons), (1_000...50_000_000).contains(count) else {
                    throw CLIError("--max-polygons must be an integer from 1000 to 50000000")
                }
                spec.maximumPolygonCount = count
            case "--texture-size":
                customFlag = flag
                customNames.size = try value()
                guard let size = Self.textureSizes[customNames.size] else {
                    throw CLIError("--texture-size must be 1024, 2048, 4096 or 8192")
                }
                spec.maximumTextureDimension = size
            case "--texture-maps":
                customFlag = flag
                customNames.maps = try value()
                let maps = customNames.maps.split(separator: ",").map { Self.textureMaps[String($0)] }
                guard !maps.isEmpty, maps.allSatisfy({ $0 != nil }) else {
                    throw CLIError("--texture-maps takes diffuse, normal, ao, roughness, displacement or all, comma-separated")
                }
                spec.outputTextureMaps = Spec.TextureMapOutputs(maps.compactMap { $0 })
            case "--detail":
                detailName = try value()
                guard let selected = Self.details[detailName] else {
                    throw CLIError("unknown detail '\(detailName)' (see --help)")
                }
                detail = selected
            case "--ordering":
                switch try value() {
                case "unordered": configuration.sampleOrdering = .unordered
                case "sequential": configuration.sampleOrdering = .sequential
                case let name: throw CLIError("unknown ordering '\(name)' (expected unordered or sequential)")
                }
            case "--sensitivity":
                switch try value() {
                case "normal": configuration.featureSensitivity = .normal
                case "high": configuration.featureSensitivity = .high
                case let name: throw CLIError("unknown sensitivity '\(name)' (expected normal or high)")
                }
            case "--no-masking":
                configuration.isObjectMaskingEnabled = false
            case "--poses-out":
                poses = URL(fileURLWithPath: try value()).standardizedFileURL
            case "--checkpoint":
                configuration.checkpointDirectory = URL(fileURLWithPath: try value(), isDirectory: true).standardizedFileURL
            case "--json":
                json = true
            default:
                throw CLIError("unknown argument '\(flag)' (see --help)")
            }
        }

        guard let output, output.pathExtension.lowercased() == "usdz" else {
            throw CLIError("-o <model.usdz> is required")
        }
        if let poses, poses.pathExtension.lowercased() != "json" {
            throw CLIError("--poses-out must point to a .json file")
        }
        if recording { configuration.sampleOrdering = .sequential }
        if !recording && !includeDepth { throw CLIError("--no-depth requires --recording") }
        if !recording && box != nil { throw CLIError("--obb requires --recording (the box is in the ARKit frame)") }
        if let customFlag, detailName != "custom" { throw CLIError("\(customFlag) requires --detail custom") }
        if detailName == "custom" {
            configuration.customDetailSpecification = spec
            custom = ["maxPolygons": spec.maximumPolygonCount, "textureSize": Int(customNames.size)!, "textureMaps": customNames.maps]
        }
        self.output = output
    }
}

private func stderr(_ message: String) {
    FileHandle.standardError.write(Data("\(message)\n".utf8))
}

private func describe(_ error: Error) -> String {
    if let error = error as? CLIError { return error.message }
    return "\(error.localizedDescription) [\(error)]"
}

private struct PosesFile: Encodable {
    struct Sample: Encodable {
        let sample: Int
        let file: String?
        let transform: [Float]
    }

    let schema = "bike-poses/1"
    let samples: [Sample]

    init(_ poses: Session.Poses, filenames: [Int: String]?) {
        let urls = poses.urlsBySample
        samples = poses.posesBySample.sorted { $0.key < $1.key }.map { id, pose in
            var matrix = simd_float4x4(pose.rotation)
            matrix.columns.3 = SIMD4(pose.translation, 1)
            let columns = matrix.columns
            let transform = [columns.0, columns.1, columns.2, columns.3].flatMap { [$0.x, $0.y, $0.z, $0.w] }
            return Sample(sample: id, file: filenames?[id] ?? urls[id]?.lastPathComponent, transform: transform)
        }
    }
}

private func reconstruct(_ options: Options) async -> Bool {
    let start = ProcessInfo.processInfo.systemUptime
    let fs = FileManager.default
    var images = 0
    var recording: Recording?
    var rejected: Set<Int> = []
    var poses: PosesFile?
    var bytes = 0
    var warnings: [String] = []
    var boxInfo: [String: Any]?

    func event(_ name: String, _ fields: [String: Any] = [:]) {
        guard options.json else { return }
        var record = fields
        record["event"] = name
        guard let data = try? JSONSerialization.data(withJSONObject: record, options: .sortedKeys) else {
            stderr("warning: could not encode \(name) as JSON")
            return
        }
        FileHandle.standardOutput.write(data + Data([0x0a]))
    }

    func warning(_ name: String, _ message: String, sample: Int? = nil) {
        warnings.append(message)
        stderr("warning: \(message)")
        var fields: [String: Any] = ["message": message]
        fields["sample"] = sample
        event(name, fields)
    }

    var ok = false
    var failure: String?
    do {
        guard Session.isSupported else {
            throw CLIError("this Mac does not support RealityKit Object Capture")
        }
        if options.recording {
            let minConfidence: UInt8 = ["high": 2, "medium": 1, "off": 0][options.depthConfidence]!
            let input = try Recording(folder: options.images, includeDepth: options.includeDepth, minConfidence: minConfidence)
            recording = input
            images = input.count
        } else {
            let files = try fs.contentsOfDirectory(at: options.images, includingPropertiesForKeys: [.isRegularFileKey], options: [.skipsHiddenFiles])
            images = try files.filter {
                guard ["heic", "heif", "jpeg", "jpg", "png", "tif", "tiff"].contains($0.pathExtension.lowercased()) else { return false }
                return try $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
            }.count
        }
        guard images > 0 else {
            if options.recording { throw CLIError("no normally tracked JPEGs found in \(options.images.path)/poses.json") }
            throw CLIError("no photos found in \(options.images.path) (use an image folder with HEIC or JPEG files)")
        }

        for path in [options.output, options.poses].compactMap({ $0 }) {
            guard !fs.fileExists(atPath: path.path) else {
                throw CLIError("output already exists: \(path.path)")
            }
            try fs.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
        }
        if let checkpoint = options.configuration.checkpointDirectory {
            try fs.createDirectory(at: checkpoint, withIntermediateDirectories: true)
        }
        // Keep partial models out of the requested output path and publish on the same volume.
        let staging = options.output.deletingLastPathComponent().appendingPathComponent(".bike-reconstruct-\(UUID())", isDirectory: true)
        try fs.createDirectory(at: staging, withIntermediateDirectories: false)
        defer { try? fs.removeItem(at: staging) }
        let model = staging.appendingPathComponent("model.usdz")

        let filenames = recording?.filenames
        let session: Session
        if let recording {
            session = try Session(input: recording, configuration: options.configuration)
            if let failure = recording.failure { throw failure }
        } else {
            session = try Session(input: options.images, configuration: options.configuration)
        }
        var modelRequest = Session.Request.modelFile(url: model, detail: options.detail)
        // The box is in the recording's ARKit frame. RealityKit's frame is only known once it has posed the
        // cameras, so a boxed run asks for the poses first and queues the model on the same session afterwards.
        var modelQueued = options.box == nil
        if modelQueued {
            try session.process(requests: options.poses == nil ? [modelRequest] : [modelRequest, .poses])
        } else {
            try session.process(requests: [.poses])
        }
        func requestName(_ request: Session.Request) -> String {
            if case .poses = request { return "poses" }
            return "model"
        }

        var modelComplete = false
        var processingComplete = false
        var requestFailure: String?
        var eta: [Session.Request: TimeInterval] = [:]

        outputs: for try await output in session.outputs {
            switch output {
            case .inputComplete:
                if let failure = recording?.failure { throw failure }
                event("inputComplete")
            case .requestProgress(let request, let fraction):
                guard fraction.isFinite else { continue }
                let name = requestName(request)
                var fields: [String: Any] = ["request": name, "fraction": fraction]
                var progress = "\(name) \(String(format: "%.1f", fraction * 100))%"
                if let remaining = eta[request] {
                    fields["etaSeconds"] = remaining
                    progress += " (ETA \(String(format: "%.0f", remaining))s)"
                }
                stderr(progress)
                event("requestProgress", fields)
            case .requestProgressInfo(let request, let info):
                let remaining = info.estimatedRemainingTime.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
                eta[request] = remaining
                var fields: [String: Any] = ["request": requestName(request)]
                fields["stage"] = info.processingStage.map { String(describing: $0) }
                fields["etaSeconds"] = remaining
                event("requestProgressInfo", fields)
            case .requestComplete(let request, let result):
                event("requestComplete", ["request": requestName(request)])
                if case .modelFile = result { modelComplete = true }
                if case .poses(let cameraPoses) = result {
                    poses = PosesFile(cameraPoses, filenames: filenames)
                    if !modelQueued, let box = options.box, let recording {
                        guard let similarity = Similarity(recording: recording.transforms, session: cameraPoses.posesBySample) else {
                            throw CLIError("could not align the recording's ARKit poses with RealityKit's poses for --obb")
                        }
                        let bounds = similarity.orientedBounds(box)
                        modelRequest = .modelFile(url: model, detail: options.detail, geometry: .init(orientedBounds: bounds))
                        let floats = { (v: [Float]) in v.map(Double.init) }
                        let q = bounds.orientation.vector
                        boxInfo = [
                            "recording": ["center": floats([box.center.x, box.center.y, box.center.z]),
                                          "size": floats([box.size.x, box.size.y, box.size.z]), "yawDegrees": Double(box.yawDegrees)],
                            "session": ["orientation": floats([q.x, q.y, q.z, q.w]),
                                        "min": floats([bounds.boundingBox.min.x, bounds.boundingBox.min.y, bounds.boundingBox.min.z]),
                                        "max": floats([bounds.boundingBox.max.x, bounds.boundingBox.max.y, bounds.boundingBox.max.z])],
                            "alignment": ["scale": Double(similarity.scale), "medianResidualMeters": Double(similarity.medianResidual),
                                          "frames": similarity.frames],
                            "posesSeconds": ProcessInfo.processInfo.systemUptime - start,
                        ]
                        stderr(String(format: "box: ARKit → RealityKit scale %.4f, median camera residual %.1f mm over %d frames",
                                      similarity.scale, similarity.medianResidual * 1000, similarity.frames))
                        event("box", boxInfo!)
                    }
                }
            case .requestError(let request, let error):
                let name = requestName(request)
                let message = describe(error)
                stderr("error: \(name) request failed: \(message)")
                event("requestError", ["request": name, "message": message])
                if requestFailure == nil || name == "model" {
                    requestFailure = "\(name) request failed: \(message)"
                }
            case .invalidSample(let id, let reason):
                rejected.insert(id)
                warning("invalidSample", "invalid sample \(id): \(reason)", sample: id)
            case .skippedSample(let id):
                rejected.insert(id)
                warning("skippedSample", "skipped sample \(id) (RealityKit supplied no reason)", sample: id)
            case .automaticDownsampling:
                warning("automaticDownsampling", "RealityKit downsampled the input photos")
            case .stitchingIncomplete:
                warning("stitchingIncomplete", "RealityKit could not stitch all input photos")
            case .processingComplete:
                event("processingComplete")
                if !modelQueued && requestFailure == nil {
                    guard boxInfo != nil else { throw CLIError("RealityKit returned no camera poses to place the --obb box") }
                    modelQueued = true
                    try session.process(requests: [modelRequest])
                    continue
                }
                processingComplete = true
                break outputs
            case .processingCancelled:
                event("processingCancelled")
                throw CLIError("reconstruction was cancelled")
            @unknown default:
                event("unknownOutput", ["message": output.localizedDescription])
            }
        }

        if let failure = recording?.failure { throw failure }
        if let requestFailure { throw CLIError(requestFailure) }
        guard processingComplete && modelComplete else {
            throw CLIError("RealityKit stopped before completing the model")
        }
        let size = try model.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0 else { throw CLIError("RealityKit produced an empty USDZ") }

        if let path = options.poses {
            guard let poses else { throw CLIError("RealityKit returned no camera poses") }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            let data = try encoder.encode(poses)
            try data.write(to: path, options: .withoutOverwriting)
        }
        try fs.moveItem(at: model, to: options.output)
        bytes = size
        ok = true
        stderr("wrote \(options.output.path) (\(bytes) bytes)")
    } catch {
        let message = describe(error)
        failure = message
        stderr("bike-reconstruct: \(message)")
        event("error", ["message": message])
    }

    let used = poses?.samples.count ?? (ok ? max(0, images - rejected.count) : nil)
    let usedCount: Any = used.map { $0 as Any } ?? NSNull()
    var summary: [String: Any] = [
        "ok": ok, "detail": options.detailName, "images": images, "used": usedCount,
        "skipped": rejected.count, "seconds": ProcessInfo.processInfo.systemUptime - start,
        "output": options.output.path, "bytes": bytes, "warnings": warnings,
    ]
    if !options.custom.isEmpty { summary["custom"] = options.custom }
    summary["box"] = boxInfo
    if let recording {
        let supplied = recording.depthPixels.filter { $0.value > 0 }
        let posedIDs = poses.map { Set($0.samples.map(\.sample)) }
        summary["depth"] = [
            "enabled": options.includeDepth,
            "confidence": options.depthConfidence,
            "framesSupplied": supplied.count,
            "posedFramesWithDepth": posedIDs.map { $0.intersection(supplied.keys).count as Any } ?? NSNull(),
            "validPixelsSupplied": supplied.values.reduce(0, +),
            "totalInputPixels": recording.totalDepthPixels,
        ]
    }
    summary["error"] = failure
    event("summary", summary)
    return ok
}

@main
enum BikeReconstruct {
    static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.contains("--help") || args.contains("-h") {
            print(Options.help)
            return
        }
        do {
            if args.count == 2, args.first == "--write-browser-photos" {
                try BrowserPhotos.write(URL(fileURLWithPath: args[1]))
                return
            }
            let options = try Options(args)
            if await !reconstruct(options) { exit(EXIT_FAILURE) }
        } catch {
            stderr("bike-reconstruct: \(describe(error))")
            exit(EXIT_FAILURE)
        }
    }
}
