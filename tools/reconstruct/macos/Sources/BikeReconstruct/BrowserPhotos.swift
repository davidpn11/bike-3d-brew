import Foundation
import ImageIO
import UniformTypeIdentifiers

enum BrowserPhotos {
    struct Job: Decodable {
        let input: String
        let output: String
    }

    static func write(_ jobs: URL) throws {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 2048,
        ]
        for job in try JSONDecoder().decode([Job].self, from: Data(contentsOf: jobs)) {
            autoreleasepool {
                let output = URL(fileURLWithPath: job.output)
                guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: job.input) as CFURL, nil),
                      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
                      let dest = CGImageDestinationCreateWithURL(output as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
                else { return }
                CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
                if !CGImageDestinationFinalize(dest) {
                    try? FileManager.default.removeItem(at: output)
                }
            }
        }
    }
}
