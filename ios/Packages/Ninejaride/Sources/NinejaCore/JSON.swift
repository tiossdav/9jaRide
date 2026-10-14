import Foundation

/// A piece of JSON of any shape. The server's answers vary a lot and the apps read them loosely (a missing field is "nothing", not a crash),
/// the same way the Android apps read `JsonObject`. Request bodies are written with the literals: `["phone": "+2348031234567", "amount": 5]`.
public enum JSON: Equatable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSON])
    case object([String: JSON])

    /// Reads JSON text. Returns nil when it is not JSON at all.
    public init?(parsing data: Data) {
        guard !data.isEmpty, let v = try? JSONDecoder().decode(JSON.self, from: data) else { return nil }
        self = v
    }

    public init?(parsing text: String) { self.init(parsing: Data(text.utf8)) }

    public subscript(key: String) -> JSON? {
        if case .object(let o) = self { return o[key] }
        return nil
    }

    public subscript(index: Int) -> JSON? {
        if case .array(let a) = self, a.indices.contains(index) { return a[index] }
        return nil
    }

    /// The text of a string. Numbers and booleans are NOT turned into text (a number is not a name).
    public var string: String? { if case .string(let s) = self { return s }; return nil }
    public var double: Double? { if case .number(let n) = self, n.isFinite { return n }; return nil }
    public var int: Int? { double.flatMap { abs($0) < 9e15 ? Int($0) : nil } }
    public var long: Int64? { double.flatMap { abs($0) < 9e15 ? Int64($0) : nil } }
    public var bool: Bool? { if case .bool(let b) = self { return b }; return nil }
    public var array: [JSON]? { if case .array(let a) = self { return a }; return nil }
    public var object: [String: JSON]? { if case .object(let o) = self { return o }; return nil }
    public var isNull: Bool { if case .null = self { return true }; return false }

    /// The array under `key`, or an empty one.
    public func items(_ key: String = "items") -> [JSON] { self[key]?.array ?? [] }

    /// The JSON text of this value.
    public func encoded() -> Data { (try? JSONEncoder().encode(self)) ?? Data("null".utf8) }
    public var text: String { String(decoding: encoded(), as: UTF8.self) }
}

extension JSON: Codable {
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSON].self) { self = .array(a) }
        else if let o = try? c.decode([String: JSON].self) { self = .object(o) }
        else { throw DecodingError.dataCorruptedError(in: c, debugDescription: "not JSON") }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }
}

extension JSON: ExpressibleByStringLiteral { public init(stringLiteral value: String) { self = .string(value) } }
extension JSON: ExpressibleByIntegerLiteral { public init(integerLiteral value: Int) { self = .number(Double(value)) } }
extension JSON: ExpressibleByFloatLiteral { public init(floatLiteral value: Double) { self = .number(value) } }
extension JSON: ExpressibleByBooleanLiteral { public init(booleanLiteral value: Bool) { self = .bool(value) } }
extension JSON: ExpressibleByNilLiteral { public init(nilLiteral: ()) { self = .null } }
extension JSON: ExpressibleByArrayLiteral { public init(arrayLiteral elements: JSON...) { self = .array(elements) } }
extension JSON: ExpressibleByDictionaryLiteral { public init(dictionaryLiteral elements: (String, JSON)...) { self = .object(Dictionary(elements, uniquingKeysWith: { _, last in last })) } }

public extension JSON {
    static func str(_ s: String?) -> JSON { s.map { .string($0) } ?? .null }
    static func num(_ n: Double) -> JSON { .number(n) }
    static func num(_ n: Int64) -> JSON { .number(Double(n)) }
}
