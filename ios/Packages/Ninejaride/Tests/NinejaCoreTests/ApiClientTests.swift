import XCTest
@testable import NinejaCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A pretend server: answers each request by calling `handler`, and remembers what it was asked.
final class FakeServer: HTTPTransport, @unchecked Sendable {
    struct Seen { var method: String; var path: String; var auth: String?; var body: String; var headers: [String: String] }
    private let lock = NSLock()
    private(set) var seen: [Seen] = []
    var handler: (Seen) throws -> (Int, String) = { _ in (200, "{}") }

    func send(_ request: URLRequest) async throws -> (data: Data, status: Int) {
        let url = request.url!
        let s = Seen(method: request.httpMethod ?? "GET", path: url.path + (url.query.map { "?" + $0 } ?? ""), auth: request.value(forHTTPHeaderField: "Authorization"),
                     body: String(decoding: request.httpBody ?? Data(), as: UTF8.self), headers: request.allHTTPHeaderFields ?? [:])
        lock.lock(); seen.append(s); lock.unlock()
        let (status, text) = try handler(s)
        return (Data(text.utf8), status)
    }
}

final class ApiClientTests: XCTestCase {
    private func make(_ server: FakeServer, session: Session? = Session(accessToken: "old", refreshToken: "r1", role: "rider")) -> (ApiClient, MemorySessionStorage) {
        let storage = MemorySessionStorage(session)
        return (ApiClient(baseURL: "https://api.test", appVersion: "1.2.3", storage: storage, deviceId: "dev-1", lockKey: UUID().uuidString, transport: server), storage)
    }

    func testEveryRequestSaysWhoIsAskingAndSendsTheToken() async throws {
        let s = FakeServer(); let (api, _) = make(s)
        _ = try await api.call("GET", "/me", auth: true)
        XCTAssertEqual(s.seen[0].auth, "Bearer old")
        XCTAssertEqual(s.seen[0].headers["X-App-Platform"], "ios")
        XCTAssertEqual(s.seen[0].headers["X-Device-Id"], "dev-1")
        XCTAssertEqual(s.seen[0].headers["X-App-Version"], "1.2.3")
    }

    func testASignedInCallWithoutASessionNeverReachesTheServer() async {
        let s = FakeServer(); let (api, _) = make(s, session: nil)
        do { _ = try await api.call("GET", "/me", auth: true); XCTFail("should throw") }
        catch let e as ApiException { XCTAssertEqual(e.status, 401); XCTAssertEqual(e.code, "signed_out") }
        catch { XCTFail("\(error)") }
        XCTAssertTrue(s.seen.isEmpty)
    }

    func testAnExpiredTokenIsRenewedOnceAndTheCallIsRepeated() async throws {
        let s = FakeServer(); let (api, storage) = make(s)
        s.handler = { r in
            if r.path == "/auth/refresh" { return (200, #"{"accessToken":"new","refreshToken":"r2"}"#) }
            return r.auth == "Bearer new" ? (200, #"{"ok":true}"#) : (401, #"{"message":"expired"}"#)
        }
        let o = try await api.call("GET", "/wallet", auth: true)
        XCTAssertEqual(o["ok"]?.bool, true)
        XCTAssertEqual(storage.load(), Session(accessToken: "new", refreshToken: "r2", role: "rider"))
        XCTAssertEqual(s.seen.map(\.path), ["/wallet", "/auth/refresh", "/wallet"])
    }

    func testTwoCallsThatExpireTogetherSpendTheRefreshTokenOnlyOnce() async throws {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { r in
            if r.path == "/auth/refresh" { return (200, #"{"accessToken":"new","refreshToken":"r2"}"#) }
            return r.auth == "Bearer new" ? (200, "{}") : (401, "{}")
        }
        async let a = api.call("GET", "/a", auth: true)
        async let b = api.call("GET", "/b", auth: true)
        _ = try await (a, b)
        XCTAssertEqual(s.seen.filter { $0.path == "/auth/refresh" }.count, 1)
    }

    func testARefusedRefreshEndsTheLogin() async {
        let s = FakeServer(); let (api, storage) = make(s)
        s.handler = { r in r.path == "/auth/refresh" ? (401, "{}") : (401, #"{"message":"expired"}"#) }
        do { _ = try await api.call("GET", "/wallet", auth: true); XCTFail("should throw") } catch let e as ApiException { XCTAssertEqual(e.status, 401) } catch { XCTFail("\(error)") }
        XCTAssertNil(storage.load()) // the app sends the person back to sign in
    }

    func testTheServersComplaintIsTurnedIntoWords() async {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { _ in (409, #"{"message":"This number already has an account. Please sign in instead.","code":"phone_registered"}"#) }
        do { _ = try await api.call("POST", "/auth/otp/request", body: ["phone": "+2348031234567"]); XCTFail("should throw") }
        catch let e as ApiException { XCTAssertEqual(e.status, 409); XCTAssertEqual(e.code, "phone_registered"); XCTAssertTrue(e.message.contains("sign in")) } catch { XCTFail("\(error)") }
    }

    func testAListOfFieldProblemsIsShownAsTheFirstOne() async {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { _ in (400, #"{"message":["nin must be shorter than or equal to 11 characters","email must be an email"],"error":"Bad Request"}"#) }
        do { _ = try await api.call("POST", "/driver/application", body: [:], auth: true); XCTFail("should throw") }
        catch let e as ApiException { XCTAssertEqual(e.message, "Please check what you entered: nin must be shorter than or equal to 11 characters") } catch { XCTFail("\(error)") }
    }

    func testAnEmptyErrorBodyStillGivesAMessage() async {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { _ in (502, "") }
        do { _ = try await api.call("GET", "/health"); XCTFail("should throw") } catch let e as ApiException { XCTAssertEqual(e.message, "Something went wrong (502).") } catch { XCTFail("\(error)") }
    }

    func testAListAnswerIsReadFromItems() async throws {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { _ in (200, #"[{"id":"a"},{"id":"b"}]"#) }
        let o = try await api.call("GET", "/rides", auth: true)
        XCTAssertEqual(o.items().compactMap { $0["id"]?.string }, ["a", "b"])
    }

    func testTheRegistrationTicketIsKeptOnTheError() async {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { _ in (422, #"{"message":"registration required","code":"registration_required","registrationTicket":"tick"}"#) }
        do { _ = try await api.verifyOtp(phone: "+2348031234567", code: "123456"); XCTFail("should throw") }
        catch let e as ApiException { XCTAssertEqual(e.ticket, "tick"); XCTAssertEqual(e.code, "registration_required") } catch { XCTFail("\(error)") }
    }

    func testSigningInKeepsTheSessionAndOtpRequestsAreReadWell() async throws {
        let s = FakeServer(); let (api, storage) = make(s, session: nil)
        s.handler = { r in
            if r.path == "/auth/otp/request" { return (200, #"{"sent":true,"sentTo":"email","maskedEmail":"a***@example.com","expiresInSeconds":300,"resendAfterSeconds":60,"codeLength":6,"testMode":false}"#) }
            return (200, #"{"accessToken":"a1","refreshToken":"r1","role":"driver"}"#)
        }
        let info = try await api.requestOtp(phone: "+2348031234567", byEmail: true)
        XCTAssertEqual(info, OtpInfo(codeLength: 6, testMode: false, resendAfterSeconds: 60, sentTo: "email", maskedEmail: "a***@example.com"))
        XCTAssertTrue(s.seen[0].body.contains(#""channel":"email""#))
        XCTAssertTrue(s.seen[0].body.contains(#""purpose":"signin""#))
        let session = try await api.verifyOtp(phone: "+2348031234567", code: "123456")
        XCTAssertEqual(session.role, "driver")
        XCTAssertEqual(storage.load()?.accessToken, "a1")
    }

    func testASignUpCodeAsksTheServerToCheckTheNumberFirst() async throws {
        let s = FakeServer(); let (api, _) = make(s, session: nil)
        _ = try await api.requestOtp(phone: "+2348031234567", byEmail: false, signUp: true)
        XCTAssertTrue(s.seen[0].body.contains(#""purpose":"signup""#))
        XCTAssertTrue(s.seen[0].body.contains(#""channel":"sms""#))
    }

    func testRegisteringSendsTheEmailOnlyWhenThereIsOne() async throws {
        let s = FakeServer(); let (api, _) = make(s, session: nil)
        s.handler = { _ in (200, #"{"accessToken":"a","refreshToken":"r","role":"rider"}"#) }
        _ = try await api.register(ticket: "t", role: "rider", fullName: "Ada Obi", email: "  ")
        XCTAssertFalse(s.seen[0].body.contains("email"))
        _ = try await api.register(ticket: "t", role: "rider", fullName: "Ada Obi", email: "ada@example.com")
        XCTAssertTrue(s.seen[1].body.contains(#""email":"ada@example.com""#))
    }

    func testNoConnectionWakesTheServerOnceAndTriesAgain() async throws {
        let s = FakeServer(); let (api, _) = make(s)
        var failures = 1
        s.handler = { r in
            if r.path == "/health" { return (200, "{}") }
            if failures > 0 { failures -= 1; throw URLError(.notConnectedToInternet) }
            return (200, #"{"ok":true}"#)
        }
        let o = try await api.call("GET", "/app/config")
        XCTAssertEqual(o["ok"]?.bool, true)
        XCTAssertEqual(s.seen.map(\.path), ["/app/config", "/health", "/app/config"])
    }

    func testNoConnectionAtAllIsReportedAsNoConnection() async {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { _ in throw URLError(.notConnectedToInternet) }
        do { _ = try await api.call("GET", "/app/config"); XCTFail("should throw") } catch let e as ApiException { XCTAssertTrue(e.isNetwork) } catch { XCTFail("\(error)") }
    }

    func testAnUploadIsAMultipartFormWithTheFile() async throws {
        let s = FakeServer(); let (api, _) = make(s)
        s.handler = { _ in (200, #"{"id":"file-1"}"#) }
        let o = try await api.upload("/files", data: Data("JPEGDATA".utf8), filename: "licence.jpg", mime: "image/jpeg")
        XCTAssertEqual(o["id"]?.string, "file-1")
        XCTAssertTrue(s.seen[0].headers["Content-Type"]?.hasPrefix("multipart/form-data; boundary=") == true)
        XCTAssertTrue(s.seen[0].body.contains(#"name="file"; filename="licence.jpg""#))
        XCTAssertTrue(s.seen[0].body.contains("JPEGDATA"))
        XCTAssertEqual(s.seen[0].auth, "Bearer old")
    }

    func testJsonLiteralsAndAccessors() {
        let j: JSON = ["a": 1, "b": "text", "c": [true, nil], "d": 2.5]
        XCTAssertEqual(j["a"]?.int, 1)
        XCTAssertEqual(j["b"]?.string, "text")
        XCTAssertEqual(j["c"]?[0]?.bool, true)
        XCTAssertTrue(j["c"]?[1]?.isNull == true)
        XCTAssertEqual(j["d"]?.double, 2.5)
        XCTAssertNil(j["a"]?.string) // a number is not text
        XCTAssertNil(j["missing"])
        let round = JSON(parsing: j.text)
        XCTAssertEqual(round, j)
        XCTAssertEqual(JSON(parsing: #"{"big":50000000000}"#)?["big"]?.long, 50_000_000_000)
    }
}
