import Foundation
import simd

struct FrameSelection {
    let time: Double
    let transform: simd_float4x4

    func shouldSave(after last: Self?, trackingNormal: Bool, hasDepth: Bool, shutter: Bool) -> Bool {
        guard trackingNormal, hasDepth else { return false }
        guard !shutter, let last else { return true }
        return time - last.time >= 0.5 &&
            (distance(from: last) >= 0.04 || angle(from: last) >= 3 * .pi / 180)
    }

    /// Hand shake, not walking: ~6°/s turns a 12 MP still about 2 px during the 1/125 s shutter the recording caps exposure at.
    static let steadyRadiansPerSecond: Float = 0.1
    static let steadyMetersPerSecond: Float = 0.1

    /// Whether the camera is still enough for a sharp photo, measured against the stream frame just before.
    func isSteady(since previous: Self) -> Bool {
        let dt = Float(time - previous.time)
        guard dt > 0 else { return false }
        return angle(from: previous) / dt < Self.steadyRadiansPerSecond && distance(from: previous) / dt < Self.steadyMetersPerSecond
    }

    func distance(from other: Self) -> Float {
        let offset = transform.columns.3 - other.transform.columns.3
        return simd_length(SIMD3(offset.x, offset.y, offset.z))
    }

    func angle(from other: Self) -> Float {
        // atan2, not acos of the dot product: acos near 1 resolves only ~0.04° in Float, too coarse for steadiness.
        let delta = simd_quatf(transform) * simd_quatf(other.transform).inverse
        return 2 * atan2(simd_length(delta.imag), abs(delta.real))
    }
}

/// Close-ups need the lens to focus: the phone cannot below about 0.4 m, so the shutter warns instead of saving a soft still.
enum CloseUpCheck {
    static let minimumDistance: Float = 0.4
    /// A second tap this soon after the warning saves anyway (LiDAR can misread glossy parts).
    static let overrideWindow: TimeInterval = 5

    enum Decision: Equatable { case save, warn }

    static func decide(distance: Float?, warnedAt: TimeInterval?, now: TimeInterval) -> Decision {
        guard let distance, distance < minimumDistance else { return .save }
        if let warnedAt, now - warnedAt <= overrideWindow { return .save }
        return .warn
    }
}
