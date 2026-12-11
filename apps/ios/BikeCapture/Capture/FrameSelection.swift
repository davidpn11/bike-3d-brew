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

    func distance(from other: Self) -> Float {
        let offset = transform.columns.3 - other.transform.columns.3
        return simd_length(SIMD3(offset.x, offset.y, offset.z))
    }

    func angle(from other: Self) -> Float {
        let dot = abs(simd_dot(simd_quatf(transform).vector, simd_quatf(other.transform).vector))
        return 2 * acos(min(1, dot))
    }
}
