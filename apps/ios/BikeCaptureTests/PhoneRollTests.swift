import simd
import XCTest
@testable import BikeCapture

final class PhoneRollTests: XCTestCase {
    /// Upright portrait facing the horizon, as `ARCamera.transform` documents it: +x toward the charging port (down), +y to the user's
    /// right, +z out of the screen. Then rolled about the view axis (90 = that port to the right) and tilted (negative = looking down).
    private func roll(_ degrees: Float, tilt: Float = 0, previous: PhoneRoll = .upright) -> PhoneRoll {
        let upright = simd_float4x4(columns: (SIMD4(0, -1, 0, 0), SIMD4(1, 0, 0, 0), SIMD4(0, 0, 1, 0), SIMD4(0, 0, 0, 1)))
        let tilted = simd_float4x4(simd_quatf(angle: tilt * .pi / 180, axis: SIMD3<Float>(1, 0, 0)))
        let rolled = simd_float4x4(simd_quatf(angle: degrees * .pi / 180, axis: SIMD3<Float>(0, 0, 1)))
        return PhoneRoll(tilted * upright * rolled, previous: previous)
    }

    func testPortraitBothLandscapesAndFlat() {
        XCTAssertEqual(roll(0, previous: .landscape), .upright)
        XCTAssertEqual(roll(180), .upsideDown)
        XCTAssertEqual(roll(90), .landscape)
        XCTAssertEqual(roll(-90), .landscape)
        XCTAssertEqual(roll(0, tilt: -90, previous: .landscape), .flat, "straight down")
        XCTAssertEqual(roll(0, tilt: 90, previous: .landscape), .flat, "straight up")
        XCTAssertEqual(roll(90, tilt: -75), .flat, "the cockpit from above, held sideways")
    }

    func testThePassTiltsKeepTheirRoll() {
        // Pass 3 looks about 35° down, pass 4 about 25° up.
        for tilt: Float in [-35, 25] {
            XCTAssertEqual(roll(0, tilt: tilt, previous: .flat), .upright, "\(tilt)")
            XCTAssertEqual(roll(180, tilt: tilt, previous: .flat), .upsideDown, "\(tilt)")
            XCTAssertEqual(roll(-90, tilt: tilt, previous: .flat), .landscape, "\(tilt)")
        }
        XCTAssertEqual(roll(15, tilt: -35, previous: .flat), .upright, "not held dead straight")
    }

    func testBetweenTwoHoldsThePreviousOneStays() {
        XCTAssertEqual(roll(45, previous: .upright), .upright)
        XCTAssertEqual(roll(45, previous: .landscape), .landscape)
        XCTAssertEqual(roll(135, previous: .upsideDown), .upsideDown)
        XCTAssertEqual(roll(20, previous: .landscape), .upright)
        XCTAssertEqual(roll(70, previous: .upright), .landscape)
        XCTAssertEqual(roll(0, tilt: -60, previous: .upright), .upright)
        XCTAssertEqual(roll(0, tilt: -60, previous: .flat), .flat)
        XCTAssertEqual(roll(45, previous: .flat), .flat, "no hint on the way out of a look from above")
    }
}
