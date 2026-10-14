import Foundation

public struct MapPoint: Equatable, Hashable, Codable, Sendable {
    public var lat: Double
    public var lng: Double
    public init(_ lat: Double, _ lng: Double) { self.lat = lat; self.lng = lng }
    public init(lat: Double, lng: Double) { self.lat = lat; self.lng = lng }
}

/// One manoeuvre: what to do, where, and the kind (turn, roundabout, arrive...) so a screen can pick an arrow.
public struct RouteStep: Equatable, Sendable {
    public var instruction: String
    public var at: MapPoint
    public var type: String
    public init(_ instruction: String, at: MapPoint, type: String) { self.instruction = instruction; self.at = at; self.type = type }
}

/// A road route: the line to draw, and how far and how long it is (what the fare quote needs). `estimated` is true when the map service could not be
/// reached and the numbers are a straight-line guess, so a screen never pretends a guess is a road route.
public struct RouteInfo: Equatable, Sendable {
    public var points: [MapPoint]
    public var distanceM: Int
    public var durationS: Int
    public var estimated: Bool
    /// Turn-by-turn instructions, when asked for and the map provider has them.
    public var steps: [RouteStep]
    public init(points: [MapPoint], distanceM: Int, durationS: Int, estimated: Bool = false, steps: [RouteStep] = []) {
        self.points = points; self.distanceM = distanceM; self.durationS = durationS; self.estimated = estimated; self.steps = steps
    }
}

/// The apps' connection to the 9jaRide server's map service. Place search, addresses for a pin and road routes all go through the server, so the provider's
/// key for them stays on the server and never ships inside an app. Each app sets `client` once, when it starts.
public enum MapsGateway {
    private static let lock = NSLock()
    private static var current: ApiClient?
    public static var client: ApiClient? {
        get { lock.lock(); defer { lock.unlock() }; return current }
        set { lock.lock(); defer { lock.unlock() }; current = newValue }
    }
}

/// Google's "encoded polyline" format: a whole road line packed into one short string.
public enum PolylineCodec {
    public static func decode(_ encoded: String) -> [MapPoint] {
        let bytes = Array(encoded.utf8)
        var points: [MapPoint] = []
        var index = 0, lat = 0, lng = 0
        while index < bytes.count {
            var result = 0, shift = 0, b = 0
            repeat {
                if index >= bytes.count { return points }
                b = Int(bytes[index]) - 63; index += 1
                result |= (b & 0x1f) << shift
                shift += 5
            } while b >= 0x20
            lat += (result & 1) != 0 ? ~(result >> 1) : (result >> 1)
            result = 0; shift = 0
            repeat {
                if index >= bytes.count { return points }
                b = Int(bytes[index]) - 63; index += 1
                result |= (b & 0x1f) << shift
                shift += 5
            } while b >= 0x20
            lng += (result & 1) != 0 ? ~(result >> 1) : (result >> 1)
            points.append(MapPoint(Double(lat) / 1e5, Double(lng) / 1e5))
        }
        return points
    }
}

/// Road routes, from the map provider the 9jaRide server is set to use. The app does not know or care which one.
public enum Routing {
    public static func route(from: MapPoint, to: MapPoint) async -> [MapPoint] { await routeInfo(from: from, to: to).points }

    /// Distance, time and the line to draw. If the server cannot answer, a straight line at city speed stands in and is marked `estimated`.
    public static func routeInfo(from: MapPoint, to: MapPoint, withSteps: Bool = false) async -> RouteInfo {
        let km = haversineKm(from, to)
        let straight = RouteInfo(points: [from, to], distanceM: Int(km * 1000), durationS: Int(km / 25.0 * 3600), estimated: true)
        guard let client = MapsGateway.client else { return straight }
        var body: [String: JSON] = ["from": ["lat": .number(from.lat), "lng": .number(from.lng)], "to": ["lat": .number(to.lat), "lng": .number(to.lng)]]
        if withSteps { body["steps"] = true }
        guard let answer = try? await client.call("POST", "/maps/route", body: .object(body), auth: true) else { return straight }
        return parse(answer, fallback: straight)
    }

    /// The server's answer as a route. Anything unusable gives `fallback`.
    public static func parse(_ o: JSON, fallback: RouteInfo) -> RouteInfo {
        guard let distance = o["distanceM"]?.double.map({ Int($0) }), let duration = o["durationS"]?.double.map({ Int($0) }) else { return fallback }
        let line = o["polyline"]?.string.map { PolylineCodec.decode($0) } ?? []
        let source = o["source"]?.string
        let real = source != nil && source != "estimate" && line.count >= 2
        let steps: [RouteStep] = (o["steps"]?.array ?? []).compactMap { st in
            guard let text = st["instruction"]?.string, let lat = st["lat"]?.double, let lng = st["lng"]?.double else { return nil }
            return RouteStep(text, at: MapPoint(lat, lng), type: st["type"]?.string ?? "")
        }
        return RouteInfo(points: line.count >= 2 ? line : fallback.points, distanceM: distance, durationS: duration, estimated: !real, steps: real ? steps : [])
    }

    public static func haversineKm(_ a: MapPoint, _ b: MapPoint) -> Double {
        let r = 6371.0
        let dLat = (b.lat - a.lat) * .pi / 180
        let dLng = (b.lng - a.lng) * .pi / 180
        let s1 = sin(dLat / 2), s2 = sin(dLng / 2)
        let h = s1 * s1 + cos(a.lat * .pi / 180) * cos(b.lat * .pi / 180) * s2 * s2
        return 2 * r * asin(sqrt(h))
    }

    /// The point `fraction` (0...1) of the way along a polyline, measured by length.
    public static func pointAt(_ route: [MapPoint], _ fraction: Double) -> MapPoint {
        guard let first = route.first, let last = route.last else { return MapPoint(0, 0) }
        if route.count == 1 || fraction <= 0 { return first }
        if fraction >= 1 { return last }
        func d(_ a: MapPoint, _ b: MapPoint) -> Double { hypot(b.lat - a.lat, (b.lng - a.lng) * cos(a.lat * .pi / 180)) }
        let seg = zip(route, route.dropFirst()).map { d($0, $1) }
        let total = seg.reduce(0, +)
        if total == 0 { return first }
        var left = fraction * total
        for i in seg.indices {
            if left <= seg[i] {
                let t = seg[i] == 0 ? 0 : left / seg[i]
                return MapPoint(route[i].lat + (route[i + 1].lat - route[i].lat) * t, route[i].lng + (route[i + 1].lng - route[i].lng) * t)
            }
            left -= seg[i]
        }
        return last
    }
}

/// Where a car is along the road it is following, like a navigation app: the point on the road nearest the GPS reading, how far it is from the road, and the
/// road still ahead. Distances are in metres. A small local projection is used, accurate to well under a metre over city distances.
public struct RouteFix: Equatable, Sendable {
    /// The car's place, moved onto the road.
    public var onRoad: MapPoint
    /// How far the GPS reading is from the road. Large means the car has left the route.
    public var offRouteM: Double
    /// Road still to drive, from `onRoad` to the end.
    public var remainingM: Double
    /// The road still ahead, starting at `onRoad`: what to draw.
    public var ahead: [MapPoint]
}

/// The next thing to do on the road, and how far away it is.
public struct NextTurn: Equatable, Sendable {
    public var instruction: String
    public var distanceM: Int
    public var type: String
}

public enum RouteProgress {
    /// A manoeuvre stays on the banner until the car is this far beyond it, so a jumpy GPS reading does not skip a turn the driver is still making.
    static let passedM = 12.0
    /// Further than this from the road (after a couple of readings) means the driver took another way: route again.
    public static let offRouteM = 50.0
    private static let metresPerDegree = 111_195.0

    /// The next manoeuvre ahead of a car, like the banner in a navigation app. Each step is placed along the road by projecting it onto the line; the first
    /// one the car has not yet passed is the next turn. Nil when there are no steps, or the road is not known.
    public static func nextTurn(route: [MapPoint], steps: [RouteStep], car: MapPoint) -> NextTurn? {
        if route.count < 2 || steps.isEmpty { return nil }
        let total = lengthM(route)
        guard let carFix = locate(route, car) else { return nil }
        let carAlong = total - carFix.remainingM
        var best: (along: Double, step: RouteStep)?
        for st in steps {
            guard let fix = locate(route, st.at) else { continue }
            let along = total - fix.remainingM
            if along >= carAlong - passedM && (best == nil || along < best!.along) { best = (along, st) }
        }
        guard let best else { return nil }
        return NextTurn(instruction: best.step.instruction, distanceM: max(0, Int(best.along - carAlong)), type: best.step.type)
    }

    /// Total length of a road, in metres.
    public static func lengthM(_ route: [MapPoint]) -> Double {
        zip(route, route.dropFirst()).reduce(0) { $0 + Routing.haversineKm($1.0, $1.1) * 1000 }
    }

    /// Projects `p` onto `route`. Nil when there is no road to follow.
    public static func locate(_ route: [MapPoint], _ p: MapPoint) -> RouteFix? {
        if route.count < 2 { return nil }
        let kx = metresPerDegree * cos(p.lat * .pi / 180) // metres per degree of longitude here
        var best = -1
        var bestT = 0.0
        var bestD = Double.greatestFiniteMagnitude
        for i in 0..<(route.count - 1) {
            let a = route[i], b = route[i + 1]
            let ax = (a.lng - p.lng) * kx, ay = (a.lat - p.lat) * metresPerDegree
            let bx = (b.lng - p.lng) * kx, by = (b.lat - p.lat) * metresPerDegree
            let dx = bx - ax, dy = by - ay
            let len2 = dx * dx + dy * dy
            let t = len2 == 0 ? 0.0 : min(1.0, max(0.0, -(ax * dx + ay * dy) / len2))
            let cx = ax + t * dx, cy = ay + t * dy
            let d = (cx * cx + cy * cy).squareRoot()
            if d < bestD { bestD = d; best = i; bestT = t }
        }
        let a = route[best], b = route[best + 1]
        let onRoad = MapPoint(a.lat + (b.lat - a.lat) * bestT, a.lng + (b.lng - a.lng) * bestT)
        let ahead = [onRoad] + Array(route[(best + 1)...])
        return RouteFix(onRoad: onRoad, offRouteM: bestD, remainingM: lengthM(ahead), ahead: ahead)
    }

    /// Time left, scaled from the route's own estimate by the share of road still ahead. Whole minutes, at least one.
    public static func minutesLeft(routeDurationS: Int, routeLengthM: Double, remainingM: Double) -> Int {
        if routeLengthM <= 0 { return 1 }
        return max(1, Int((Double(routeDurationS) * (remainingM / routeLengthM) / 60.0).rounded(.up)))
    }
}

/// A place the rider can pick: the words shown, and where it is.
public struct Place: Equatable, Sendable {
    public var address: String
    public var point: MapPoint
    /// How far from the person who searched, when known.
    public var distanceKm: Double?
    public init(address: String, point: MapPoint, distanceKm: Double? = nil) { self.address = address; self.point = point; self.distanceKm = distanceKm }
}

/// Turns words into places and places into words, through the 9jaRide server, which asks whichever map provider it is set to use. The search is
/// Nigeria-wide; the phone sends where it is and the server puts matches near that spot first.
public enum Geocoding {
    /// Names Nigerians use that map data does not know: the search is made with the full name instead.
    private static let aliases: [String: String] = [
        "vi": "Victoria Island, Lagos", "v.i": "Victoria Island, Lagos", "mm2": "Murtala Muhammed Airport Terminal 2, Lagos", "mma": "Murtala Muhammed International Airport, Lagos",
        "unilag": "University of Lagos, Akoka", "lasu": "Lagos State University, Ojo", "yaba tech": "Yaba College of Technology", "oau": "Obafemi Awolowo University, Ile-Ife",
        "ui": "University of Ibadan", "uniben": "University of Benin", "unn": "University of Nigeria, Nsukka", "abu": "Ahmadu Bello University, Zaria",
        "unical": "University of Calabar", "uniport": "University of Port Harcourt", "futa": "Federal University of Technology, Akure",
        "nnamdi azikiwe airport": "Nnamdi Azikiwe International Airport, Abuja", "third mainland": "Third Mainland Bridge, Lagos",
    ]

    public static func expand(_ q: String) -> String { aliases[q.trimmingCharacters(in: .whitespaces).lowercased()] ?? q }

    /// What a person would say: the place's name, then its address without the country.
    public static func label(name: String, address: String) -> String {
        let where_ = address.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && $0 != "Nigeria" && !$0.allSatisfy({ $0.isNumber }) }.joined(separator: ", ")
        if where_.isEmpty { return name }
        if where_.lowercased().hasPrefix(name.lowercased()) { return where_ }
        return "\(name), \(where_)"
    }

    public static func parse(_ o: JSON) -> [Place] {
        (o["places"]?.array ?? []).compactMap { p in
            guard let lat = p["lat"]?.double, let lng = p["lng"]?.double, let name = p["name"]?.string else { return nil }
            return Place(address: label(name: name, address: p["address"]?.string ?? ""), point: MapPoint(lat, lng), distanceKm: p["distanceM"]?.double.map { $0 / 1000.0 })
        }
    }

    private static let queryAllowed: CharacterSet = {
        var s = CharacterSet.urlQueryAllowed
        s.remove(charactersIn: "&=+?#/")
        return s
    }()

    /// Places matching `query`, best first, as the server ranks them. `near` is the phone's position when it has one. Throws the server's own message (for
    /// example that search is not set up) so the screen can say what is wrong.
    public static func search(_ query: String, near: MapPoint?) async throws -> [Place] {
        guard let client = MapsGateway.client else { return [] }
        let q = expand(query.trimmingCharacters(in: .whitespaces))
        if q.count < 2 { return [] }
        let encoded = q.addingPercentEncoding(withAllowedCharacters: queryAllowed) ?? q
        let where_ = near.map { "&lat=\($0.lat)&lng=\($0.lng)" } ?? ""
        return parse(try await client.call("GET", "/maps/places?q=\(encoded)\(where_)", auth: true))
    }

    /// The address for a point, or nil if none could be found.
    public static func reverse(_ point: MapPoint) async -> String? {
        guard let client = MapsGateway.client,
              let o = try? await client.call("GET", "/maps/reverse?lat=\(point.lat)&lng=\(point.lng)", auth: true),
              let address = o["address"]?.string else { return nil }
        var text = label(name: "", address: address)
        if text.hasPrefix(", ") { text.removeFirst(2) }
        return text.isEmpty ? nil : text
    }
}
