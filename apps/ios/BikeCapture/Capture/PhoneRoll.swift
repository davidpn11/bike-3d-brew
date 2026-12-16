import simd

/// How the phone is held, read from the world-up part of the camera's own axes (the session's `.gravity` alignment makes world +Y up).
/// ARKit fixes camera space to the device (`ARCamera.transform`): +x runs along the long edge from the front camera to the charging
/// port, +y along the short edge, +z out of the screen. So x carries the vertical in portrait and y in landscape.
enum PhoneRoll {
    case upright, upsideDown, landscape
    /// Looking nearly straight down or up: neither edge is vertical, so the roll means nothing.
    case flat

    /// Between two holds (rolled 27° to 63°, or tilted 57° to 66° from vertical) `previous` stays, so the state doesn't flicker there.
    init(_ transform: simd_float4x4, previous: PhoneRoll = .upright) {
        let x = transform.columns.0.y, y = transform.columns.1.y
        let strong = max(abs(x), abs(y)), weak = min(abs(x), abs(y))
        if strong < 0.4 {
            self = .flat
        } else if strong < 0.55 || strong < 2 * weak {
            self = previous
        } else if abs(y) > abs(x) {
            self = .landscape
        } else {
            self = x < 0 ? .upright : .upsideDown
        }
    }
}
