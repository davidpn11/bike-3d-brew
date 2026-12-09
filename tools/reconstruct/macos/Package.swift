// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BikeReconstruct",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "bike-reconstruct", targets: ["BikeReconstruct"])],
    targets: [.executableTarget(name: "BikeReconstruct")]
)
