import Foundation
import RealityKit
import simd

/// A bike box in the recording's ARKit frame (meters, +Y up): centre, size along its own axes
/// (x = length, y = height, z = width) and a yaw about +Y.
struct RecordingBox {
    let center: SIMD3<Float>
    let size: SIMD3<Float>
    let yawDegrees: Float

    init(_ text: String) throws {
        let parts = text.split(separator: ",", omittingEmptySubsequences: false)
        let n = parts.compactMap { Float($0) }
        guard parts.count == 7, n.count == 7, n.allSatisfy(\.isFinite), n[3] > 0, n[4] > 0, n[5] > 0 else {
            throw CLIError("--obb needs cx,cy,cz,length,height,width,yawDegrees (recording frame, meters)")
        }
        center = SIMD3(n[0], n[1], n[2])
        size = SIMD3(n[3], n[4], n[5])
        yawDegrees = n[6]
    }

    var orientation: simd_quatf { simd_quatf(angle: yawDegrees * .pi / 180, axis: SIMD3(0, 1, 0)) }
}

/// Maps recording (ARKit) coordinates into the session's frame: x_session = scale · rotation(x_arkit) + translation.
struct Similarity {
    let rotation: simd_quatf
    let scale: Float
    let translation: SIMD3<Float>
    let frames: Int
    let medianResidual: Float

    /// Fits the similarity from cameras seen in both frames. Both are camera-to-world with the same camera axes,
    /// so each pair gives the world rotation directly; the mean of those (sign-aligned) is the rotation.
    init?(recording: [Int: simd_float4x4], session: [Int: PhotogrammetrySession.Pose]) {
        let ids = session.keys.filter { recording[$0] != nil }.sorted()
        guard ids.count >= 3 else { return nil }
        var sum = simd_quatf(vector: .zero)
        var arkit: [SIMD3<Float>] = []
        var mac: [SIMD3<Float>] = []
        for id in ids {
            let m = recording[id]!, pose = session[id]!
            let q = pose.rotation * simd_quatf(simd_float3x3(m.columns.0.xyz, m.columns.1.xyz, m.columns.2.xyz)).inverse
            sum.vector += simd_dot(sum.vector, q.vector) < 0 ? -q.vector : q.vector
            arkit.append(m.columns.3.xyz)
            mac.append(pose.translation)
        }
        guard simd_length(sum.vector) > 0 else { return nil }
        let rotation = sum.normalized
        let ca = arkit.reduce(.zero, +) / Float(ids.count), cm = mac.reduce(.zero, +) / Float(ids.count)
        var num: Float = 0, den: Float = 0
        for (a, m) in zip(arkit, mac) {
            let ra = rotation.act(a - ca)
            num += simd_dot(ra, m - cm)
            den += simd_length_squared(ra)
        }
        guard den > 0, num > 0 else { return nil }
        let scale = num / den, translation = cm - scale * rotation.act(ca)
        let residuals = zip(arkit, mac).map { simd_distance(scale * rotation.act($0) + translation, $1) }.sorted()
        (self.rotation, self.scale, self.translation) = (rotation, scale, translation)
        medianResidual = residuals[residuals.count / 2]
        frames = ids.count
    }

    /// RealityKit turns the box by `orientation` about the box's own centre (measured on a synthetic recording:
    /// an off-centre box landed where that reading predicts, not where a turn about the origin would put it).
    func orientedBounds(_ box: RecordingBox) -> OrientedBoundingBox {
        let orientation = rotation * box.orientation
        let center = scale * rotation.act(box.center) + translation
        let half = scale * box.size / 2
        return OrientedBoundingBox(orientation: orientation, boundingBox: BoundingBox(min: center - half, max: center + half))
    }
}

extension SIMD4 where Scalar == Float {
    var xyz: SIMD3<Float> { SIMD3(x, y, z) }
}
