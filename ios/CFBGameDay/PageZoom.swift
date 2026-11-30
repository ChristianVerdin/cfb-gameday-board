import Foundation

/// Zoom steps for the board's web page (a viewport width and scale, so the page reflows like a browser).
/// Foundation only: the unit tests compile this file directly.
enum PageZoom {
    static let steps: [Double] = [0.5, 0.67, 0.75, 0.85, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0]
    static let minimum = steps.first!
    static let maximum = steps.last!
    static let actual = 1.0
    static let defaultsKey = "pageZoom"
    /// Posted (object: the new level) when one window changes the level, so every window follows.
    static let changed = Notification.Name("PageZoomChanged")

    static func clamp(_ value: Double) -> Double {
        guard value.isFinite else { return actual }
        return min(max(value, minimum), maximum)
    }

    /// The step nearest to `value`; ties go to the larger step.
    static func snap(_ value: Double) -> Double {
        let v = clamp(value)
        return steps.min { abs($0 - v) < abs($1 - v) || (abs($0 - v) == abs($1 - v) && $0 > $1) }!
    }

    static func stepUp(from value: Double) -> Double {
        steps.first { $0 > value + 0.001 } ?? maximum
    }

    static func stepDown(from value: Double) -> Double {
        steps.last { $0 < value - 0.001 } ?? minimum
    }

    static func percent(_ value: Double) -> Int { Int((value * 100).rounded()) }

    static func load(_ defaults: UserDefaults = .standard) -> Double {
        guard defaults.object(forKey: defaultsKey) != nil else { return actual }
        return clamp(defaults.double(forKey: defaultsKey))
    }

    static func save(_ value: Double, _ defaults: UserDefaults = .standard) {
        defaults.set(clamp(value), forKey: defaultsKey)
    }
}
