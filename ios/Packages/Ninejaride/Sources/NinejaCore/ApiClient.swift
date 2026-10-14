import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// What the server said when a call did not succeed. `status` 0 means the phone could not reach it at all.
public struct ApiException: Error, LocalizedError, Sendable {
    public let status: Int
    public let code: String?
    public let message: String
    /// Set when the code was right but the number has no account yet: finish sign-up with this.
    public let ticket: String?
    /// The form field the problem belongs to, when the server says ("nin", "plate").
    public let field: String?

    public init(_ status: Int, _ code: String?, _ message: String, ticket: String? = nil, field: String? = nil) {
        self.status = status; self.code = code; self.message = message; self.ticket = ticket; self.field = field
    }

    public var isNetwork: Bool { status == 0 }
    public var errorDescription: String? { message }
}

/// How long the code the server just sent is. `testMode` is true while the server uses its fixed test code. `resendAfterSeconds` is how long the server makes
/// the person wait before another code. `sentTo` is "sms" or "email"; for email, `maskedEmail` is the address as a***@example.com.
public struct OtpInfo: Equatable, Sendable {
    public var codeLength: Int
    public var testMode: Bool
    public var resendAfterSeconds: Int
    public var sentTo: String
    public var maskedEmail: String?
    public init(codeLength: Int = 6, testMode: Bool = false, resendAfterSeconds: Int = 60, sentTo: String = "sms", maskedEmail: String? = nil) {
        self.codeLength = codeLength; self.testMode = testMode; self.resendAfterSeconds = resendAfterSeconds; self.sentTo = sentTo; self.maskedEmail = maskedEmail
    }
}

public struct Session: Equatable, Sendable {
    public var accessToken: String
    public var refreshToken: String
    public var role: String
    public init(accessToken: String, refreshToken: String, role: String) { self.accessToken = accessToken; self.refreshToken = refreshToken; self.role = role }
}

/// Where the sign-in is kept between launches. The apps use the Keychain; tests use memory.
public protocol SessionStorage: AnyObject, Sendable {
    func load() -> Session?
    func save(_ session: Session?)
}

public final class MemorySessionStorage: SessionStorage, @unchecked Sendable {
    private let lock = NSLock()
    private var value: Session?
    public init(_ initial: Session? = nil) { value = initial }
    public func load() -> Session? { lock.lock(); defer { lock.unlock() }; return value }
    public func save(_ session: Session?) { lock.lock(); defer { lock.unlock() }; value = session }
}

/// One HTTP round trip. A real one uses URLSession; tests use a pretend server.
public protocol HTTPTransport: Sendable {
    /// Throws when the server could not be reached at all.
    func send(_ request: URLRequest) async throws -> (data: Data, status: Int)
}

public final class URLSessionTransport: HTTPTransport, @unchecked Sendable {
    private let session: URLSession
    public init() {
        let c = URLSessionConfiguration.default
        c.httpCookieStorage = nil
        session = URLSession(configuration: c)
    }

    public func send(_ request: URLRequest) async throws -> (data: Data, status: Int) {
        try await withCheckedThrowingContinuation { cont in
            session.dataTask(with: request) { data, response, error in
                if let error { cont.resume(throwing: error); return }
                guard let http = response as? HTTPURLResponse else { cont.resume(throwing: URLError(.badServerResponse)); return }
                cont.resume(returning: (data ?? Data(), http.statusCode))
            }.resume()
        }
    }
}

/// A lock that can be waited for without blocking a thread. One per stored sign-in, shared by every client in the app (the driver app has two: the screens
/// and the location sender). Two renewals with the same refresh token would look like theft to the server and end the sign-in.
final class AsyncMutex: @unchecked Sendable {
    private let lock = NSLock()
    private var locked = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func acquire() async {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            lock.lock()
            if !locked { locked = true; lock.unlock(); c.resume() } else { waiters.append(c); lock.unlock() }
        }
    }

    func release() {
        lock.lock()
        if waiters.isEmpty { locked = false; lock.unlock() } else { let next = waiters.removeFirst(); lock.unlock(); next.resume() }
    }

    static func shared(_ key: String) -> AsyncMutex { MutexRegistry.shared.mutex(for: key) }
}

private final class MutexRegistry: @unchecked Sendable {
    static let shared = MutexRegistry()
    private let lock = NSLock()
    private var all: [String: AsyncMutex] = [:]
    func mutex(for key: String) -> AsyncMutex {
        lock.lock(); defer { lock.unlock() }
        if let m = all[key] { return m }
        let m = AsyncMutex(); all[key] = m; return m
    }
}

/// The one way the apps talk to the 9jaRide backend: sends the sign-in token, refreshes it when it has expired, and turns failures into `ApiException`.
/// Safe to share between the screens and a background task.
public final class ApiClient: @unchecked Sendable {
    public let baseURL: String
    private let appVersion: String
    private let storage: SessionStorage
    private let transport: HTTPTransport
    public let deviceId: String
    private let refreshGate: AsyncMutex
    private let wakeLock = NSLock()
    private var lastWake = Date.distantPast

    public init(baseURL: String, appVersion: String, storage: SessionStorage, deviceId: String, lockKey: String = "session", transport: HTTPTransport = URLSessionTransport()) {
        self.baseURL = baseURL.hasSuffix("/") ? String(baseURL.dropLast()) : baseURL
        self.appVersion = appVersion; self.storage = storage; self.deviceId = deviceId; self.transport = transport
        self.refreshGate = AsyncMutex.shared(lockKey)
    }

    /// Read from storage every time, so a renewal made by the other client in the app is seen at once.
    public var session: Session? {
        get { storage.load() }
        set { storage.save(newValue) }
    }

    // MARK: one request

    private func raw(_ method: String, _ path: String, body: Data?, contentType: String? = "application/json", token: String?, headers: [String: String] = [:], timeout: TimeInterval = 15) async throws -> (Int, JSON) {
        guard let url = URL(string: baseURL + path) else { throw ApiException(0, nil, "That address is not valid.") }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = timeout
        req.setValue("ios", forHTTPHeaderField: "X-App-Platform")
        req.setValue(deviceId, forHTTPHeaderField: "X-Device-Id")
        req.setValue(appVersion, forHTTPHeaderField: "X-App-Version")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if method != "GET" && method != "HEAD" {
            req.httpBody = body ?? Data()
            if let contentType { req.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        }
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        do {
            let (data, status) = try await transport.send(req)
            return (status, Self.wrap(data))
        } catch let e as ApiException {
            throw e
        } catch {
            throw ApiException(0, nil, "No connection. Check your network and try again.")
        }
    }

    /// Some routes answer with a list; callers that need one read it from "items".
    static func wrap(_ data: Data) -> JSON {
        guard let json = JSON(parsing: data) else { return .object([:]) }
        if case .object = json { return json }
        return .object(["items": json])
    }

    /// The server's complaint as an exception. Its "message" is usually one sentence, but a request that failed the checks on its fields sends a LIST of
    /// them; that is shown as the first problem.
    static func failure(_ status: Int, _ o: JSON) -> ApiException {
        let message: String
        if let m = o["message"]?.string { message = m }
        else if let first = o["message"]?.array?.compactMap({ $0.string }).first { message = "Please check what you entered: \(first)" }
        else { message = "Something went wrong (\(status))." }
        return ApiException(status, o["code"]?.string, message, ticket: o["registrationTicket"]?.string, field: o["field"]?.string)
    }

    // MARK: waking a sleeping server

    /// A hosted server on a free plan goes to sleep when idle and takes up to a minute or two to start again. This asks it to start and waits for it
    /// to answer. True when it did.
    public func wake() async -> Bool {
        guard let (status, _) = try? await raw("GET", "/health", body: nil, token: nil, timeout: 100) else { return false }
        return (200..<300).contains(status)
    }

    /// One request; if the phone cannot reach the server it wakes it (at most once every two minutes) and tries again.
    private func send(_ method: String, _ path: String, body: Data?, token: String?, headers: [String: String], timeout: TimeInterval) async throws -> (Int, JSON) {
        do { return try await raw(method, path, body: body, token: token, headers: headers, timeout: timeout) }
        catch let e as ApiException {
            wakeLock.lock()
            let recently = Date().timeIntervalSince(lastWake) < 120
            if e.isNetwork && !recently { lastWake = Date() }
            wakeLock.unlock()
            guard e.isNetwork, !recently else { throw e }
            if !(await wake()) { throw ApiException(0, nil, "Cannot reach the server. Check your internet connection and try again.") }
            return try await raw(method, path, body: body, token: token, headers: headers, timeout: timeout)
        }
    }

    /// Calls the API. With `auth`, a 401 triggers one token refresh and one retry. `patient` is for requests the server holds open on purpose.
    @discardableResult
    public func call(_ method: String, _ path: String, body: JSON? = nil, auth: Bool = false, headers: [String: String] = [:], patient: Bool = false) async throws -> JSON {
        let before = auth ? session : nil
        if auth && before == nil { throw ApiException(401, "signed_out", "You have been signed out. Please sign in again.") }
        let data = body?.encoded()
        let timeout: TimeInterval = patient ? 40 : 15
        var (status, obj) = try await send(method, path, body: data, token: before?.accessToken, headers: headers, timeout: timeout)
        if auth, status == 401, let before, await refresh(stale: before) {
            (status, obj) = try await raw(method, path, body: data, token: session?.accessToken, headers: headers, timeout: timeout)
        }
        if !(200..<300).contains(status) { throw Self.failure(status, obj) }
        return obj
    }

    /// Swap the refresh token for a new pair. One at a time: a refresh token works once, and reusing it ends the login.
    private func refresh(stale: Session) async -> Bool {
        await refreshGate.acquire()
        defer { refreshGate.release() }
        guard let current = session else { return false }
        if current.accessToken != stale.accessToken { return true } // another caller already refreshed
        guard let (status, obj) = try? await raw("POST", "/auth/refresh", body: JSON.object(["refreshToken": .string(current.refreshToken)]).encoded(), token: nil) else { return false }
        if status == 200, let access = obj["accessToken"]?.string, let refreshToken = obj["refreshToken"]?.string {
            session = Session(accessToken: access, refreshToken: refreshToken, role: current.role)
            return true
        }
        if status == 401 { session = nil } // the login is over; the app sends the person back to sign in
        return false
    }

    // MARK: files

    /// Sends one file (a photo or PDF) as the form field "file". Signed in, with the same one retry after a token refresh.
    public func upload(_ path: String, data: Data, filename: String, mime: String, fields: [String: String] = [:]) async throws -> JSON {
        let boundary = "ninejaride-\(UUID().uuidString)"
        var body = Data()
        func add(_ s: String) { body.append(Data(s.utf8)) }
        for (k, v) in fields.sorted(by: { $0.key < $1.key }) { add("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(k)\"\r\n\r\n\(v)\r\n") }
        add("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(filename.replacingOccurrences(of: "\"", with: ""))\"\r\nContent-Type: \(mime)\r\n\r\n")
        body.append(data)
        add("\r\n--\(boundary)--\r\n")
        let type = "multipart/form-data; boundary=\(boundary)"
        let before = session
        var (status, obj) = try await raw("POST", path, body: body, contentType: type, token: before?.accessToken, timeout: 60)
        if status == 401, let before, await refresh(stale: before) {
            (status, obj) = try await raw("POST", path, body: body, contentType: type, token: session?.accessToken, timeout: 60)
        }
        if !(200..<300).contains(status) { throw Self.failure(status, obj) }
        return obj
    }

    /// Fetches a private file (such as a profile photo) as bytes, signed in.
    public func download(_ path: String) async throws -> Data {
        func fetch(_ token: String?) async throws -> (Int, Data) {
            guard let url = URL(string: baseURL + path) else { throw ApiException(0, nil, "That address is not valid.") }
            var req = URLRequest(url: url)
            req.timeoutInterval = 30
            if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
            do { let (d, s) = try await transport.send(req); return (s, d) }
            catch { throw ApiException(0, nil, "No connection. Check your network and try again.") }
        }
        let before = session
        var (status, data) = try await fetch(before?.accessToken)
        if status == 401, let before, await refresh(stale: before) { (status, data) = try await fetch(session?.accessToken) }
        if !(200..<300).contains(status) { throw ApiException(status, nil, "Could not load the file.") }
        return data
    }

    // MARK: signing in, shared by both apps

    /// `signUp` asks the server to refuse a number that already has an account BEFORE sending a code.
    public func requestOtp(phone: String, byEmail: Bool, signUp: Bool = false) async throws -> OtpInfo {
        let o = try await call("POST", "/auth/otp/request", body: ["phone": .string(phone), "channel": byEmail ? "email" : "sms", "purpose": signUp ? "signup" : "signin"])
        return OtpInfo(codeLength: o["codeLength"]?.int ?? 6, testMode: o["testMode"]?.bool == true, resendAfterSeconds: o["resendAfterSeconds"]?.int ?? 60, sentTo: o["sentTo"]?.string ?? "sms", maskedEmail: o["maskedEmail"]?.string)
    }

    /// Signs in with the code. For a number with no account the server answers 422 with a registration ticket (`ApiException.ticket`).
    public func verifyOtp(phone: String, code: String) async throws -> Session {
        saveLogin(try await call("POST", "/auth/otp/verify", body: ["phone": .string(phone), "code": .string(code)]))
    }

    /// `email` is optional; when given, the welcome message is emailed as well as texted.
    public func register(ticket: String, role: String, fullName: String, email: String? = nil) async throws -> Session {
        var body: [String: JSON] = ["registrationTicket": .string(ticket), "role": .string(role), "fullName": .string(fullName)]
        if let email, !email.trimmingCharacters(in: .whitespaces).isEmpty { body["email"] = .string(email) }
        return saveLogin(try await call("POST", "/auth/register", body: .object(body)))
    }

    private func saveLogin(_ o: JSON) -> Session {
        let s = Session(accessToken: o["accessToken"]?.string ?? "", refreshToken: o["refreshToken"]?.string ?? "", role: o["role"]?.string ?? "")
        session = s
        return s
    }

    public func logout() async {
        guard let s = session else { return }
        _ = try? await call("POST", "/auth/logout", body: ["refreshToken": .string(s.refreshToken)])
        session = nil
    }
}
