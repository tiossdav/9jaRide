import XCTest
@testable import NinejaCore

/// A pretend chat server: hands out the queued pages, then answers "nothing new" after a short wait, as a real held request would.
final class PretendChatServer: @unchecked Sendable {
    private let lock = NSLock()
    private var _pages: [ChatPage] = []
    private var _down = false, _open = true, _unread = 0, _next: Int64 = 100
    private var _read: [Int64] = [], _sentIds: [String] = []
    private var _sendFailsWith: ApiException?

    var pages: [ChatPage] { get { lock.lock(); defer { lock.unlock() }; return _pages } set { lock.lock(); _pages = newValue; lock.unlock() } }
    var down: Bool { get { lock.lock(); defer { lock.unlock() }; return _down } set { lock.lock(); _down = newValue; lock.unlock() } }
    var sendFailsWith: ApiException? { get { lock.lock(); defer { lock.unlock() }; return _sendFailsWith } set { lock.lock(); _sendFailsWith = newValue; lock.unlock() } }
    var read: [Int64] { lock.lock(); defer { lock.unlock() }; return _read }
    var sentIds: [String] { lock.lock(); defer { lock.unlock() }; return _sentIds }
    func queue(_ p: ChatPage) { lock.lock(); _pages.append(p); lock.unlock() }

    func fetch(_ after: Int64, _ wait: Int) async throws -> ChatPage {
        if down { throw ApiException(0, nil, "No connection") }
        lock.lock(); let next = _pages.isEmpty ? nil : _pages.removeFirst(); lock.unlock()
        if let next { return next }
        try? await Task.sleep(nanoseconds: 5_000_000)
        return ChatPage(messages: [], open: _open, unread: _unread, with: "Chidi")
    }

    func send(_ text: String, _ clientId: String) async throws -> ChatMessage {
        if let e = sendFailsWith { if e.code == "chat_closed" { lock.lock(); _open = false; lock.unlock() }; throw e } // a server that refuses a message because the trip is over also says so when asked
        lock.lock(); _sentIds.append(clientId); let id = _next; _next += 1; lock.unlock()
        return ChatMessage(id: id, mine: true, text: text, atIso: "2026-10-06T10:01:00Z")
    }

    func markRead(_ upTo: Int64) { lock.lock(); _read.append(upTo); lock.unlock() }
}

@MainActor
final class ControllerTests: XCTestCase {
    private func msg(_ id: Int64, _ mine: Bool, _ text: String) -> ChatMessage { ChatMessage(id: id, mine: mine, text: text, atIso: "2026-10-06T10:00:00Z") }

    private func controller(_ s: PretendChatServer, visible: @escaping @MainActor () -> Bool = { true }) -> ChatController {
        ChatController(fetch: { a, w in try await s.fetch(a, w) }, send: { t, c in try await s.send(t, c) }, markRead: { s.markRead($0) }, appVisible: visible,
                       pause: { _ in try? await Task.sleep(nanoseconds: 2_000_000) })
    }

    /// Waits (up to two seconds) for something that happens in the background.
    private func eventually(_ what: String = "", _ ok: @MainActor () -> Bool) async {
        for _ in 0..<1200 { if ok() { return }; try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTFail("never happened: \(what)")
    }

    func testShowsEachMessageOnceAndCountsWhatIsUnread() async {
        let s = PretendChatServer(); let chat = controller(s)
        s.queue(ChatPage(messages: [msg(1, false, "Where are you?")], open: true, unread: 1, with: "Chidi"))
        s.queue(ChatPage(messages: [msg(1, false, "Where are you?"), msg(2, false, "Hello?")], open: true, unread: 2, with: "Chidi")) // 1 is repeated: shown once
        chat.start("r1")
        await eventually("two messages") { chat.messages.count == 2 }
        XCTAssertEqual(chat.messages.map(\.text), ["Where are you?", "Hello?"])
        XCTAssertEqual(chat.unread, 2)
        XCTAssertTrue(chat.loaded)
        XCTAssertEqual(chat.other, "Chidi")
        chat.stop()
    }

    func testOpeningTheChatMarksWhatCameAsRead() async {
        let s = PretendChatServer(); let chat = controller(s)
        s.queue(ChatPage(messages: [msg(5, false, "Hi")], open: true, unread: 1, with: "Chidi"))
        chat.start("r1")
        await eventually("message") { chat.messages.count == 1 }
        chat.screen(true)
        await eventually("marked read") { s.read == [5] }
        XCTAssertEqual(chat.unread, 0)
        chat.stop()
    }

    func testASentMessageIsShownAtOnceThenConfirmedWithoutDoubling() async {
        let s = PretendChatServer(); let chat = controller(s)
        chat.start("r1")
        await eventually("loaded") { chat.loaded }
        chat.sendText("  On my way  ")
        XCTAssertEqual(chat.messages.count, 1)
        XCTAssertEqual(chat.messages[0].state, .sending)
        XCTAssertEqual(chat.messages[0].text, "On my way")
        await eventually("sent") { chat.messages.first?.state == .sent }
        XCTAssertEqual(chat.messages.count, 1)
        XCTAssertEqual(chat.messages[0].id, 100)
        // the same message coming back in the next poll is not added again
        s.queue(ChatPage(messages: [msg(100, true, "On my way")], open: true, unread: 0, with: "Chidi"))
        try? await Task.sleep(nanoseconds: 80_000_000)
        XCTAssertEqual(chat.messages.count, 1)
        chat.sendText("   ")
        XCTAssertEqual(chat.messages.count, 1) // a blank message is not sent
        chat.stop()
    }

    func testAFailedMessageStaysAndCanBeSentAgainWithTheSameId() async {
        let s = PretendChatServer(); let chat = controller(s)
        chat.start("r1")
        await eventually("loaded") { chat.loaded }
        s.sendFailsWith = ApiException(0, nil, "No connection")
        chat.sendText("Hello")
        await eventually("failed") { chat.messages.first?.state == .failed }
        let failed = chat.messages[0]
        XCTAssertTrue(failed.error!.contains("No connection"))
        s.sendFailsWith = nil
        chat.retry(failed)
        await eventually("sent after retry") { chat.messages.first?.state == .sent }
        XCTAssertEqual(chat.messages.count, 1)
        XCTAssertEqual(s.sentIds, [failed.clientId!]) // the server can tell it is the same message
        chat.stop()
    }

    func testKeepsTryingWhenTheConnectionDropsAndRecovers() async {
        let s = PretendChatServer(); let chat = controller(s)
        chat.start("r1")
        await eventually("loaded") { chat.loaded }
        XCTAssertFalse(chat.reconnecting)
        s.down = true
        await eventually("reconnecting") { chat.reconnecting }
        s.down = false
        s.queue(ChatPage(messages: [msg(7, false, "Still there?")], open: true, unread: 1, with: "Chidi"))
        await eventually("recovered") { !chat.reconnecting && chat.messages.count == 1 }
        XCTAssertEqual(chat.messages.map(\.text), ["Still there?"])
        chat.stop()
    }

    func testClosesWhenTheTripIsOverAndRefusesNewMessages() async {
        let s = PretendChatServer(); let chat = controller(s)
        s.queue(ChatPage(messages: [], open: false, unread: 0, with: "Chidi"))
        chat.start("r1")
        await eventually("closed") { !chat.open }
        chat.sendText("late")
        XCTAssertTrue(chat.messages.isEmpty)
        chat.stop()
        // and a server that says closed while the person was typing
        let s2 = PretendChatServer(); let c2 = controller(s2)
        c2.start("r2")
        await eventually("loaded") { c2.loaded }
        s2.sendFailsWith = ApiException(409, "chat_closed", "Chat is only open while the trip is on.")
        c2.sendText("one more")
        await eventually("failed") { c2.messages.first?.state == .failed }
        XCTAssertFalse(c2.open)
        c2.stop()
    }

    func testStaysQuietWhileTheAppIsNotOnScreen() async {
        let s = PretendChatServer()
        var visible = false
        let chat = controller(s, visible: { visible })
        s.queue(ChatPage(messages: [msg(1, false, "Hi")], open: true, unread: 1, with: "Chidi"))
        chat.start("r1")
        try? await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertTrue(chat.messages.isEmpty) // nothing is asked for while the app is in the pocket
        visible = true
        await eventually("shown") { chat.messages.count == 1 }
        chat.stop()
    }

    // MARK: drop-off changes

    private func change(_ id: String) -> DestinationChange {
        DestinationChange(id: id, oldAddress: "Old Place", newPoint: MapPoint(6.4, 3.44), newAddress: "New Place", remainingDistanceM: 4800, remainingDurationS: 900, estimated: false, deltaExpectedKobo: 12_000)
    }

    private func destination(_ changed: ChangedBox = ChangedBox()) -> DestinationController {
        DestinationController(client: { fatalError("no network in this test") }, rideId: { "r1" }, busy: BusyTracker(), onChanged: { changed.ids.append($0.id) })
    }

    final class ChangedBox { var ids: [String] = [] }

    func testTheFirstLookAtATripOnlyLearnsWhereThingsStand() {
        let box = ChangedBox(); let c = destination(box)
        c.observe(version: "d1", changes: [change("d1")]) // an old change found when the app opens is not news
        XCTAssertNil(c.notice)
        XCTAssertTrue(box.ids.isEmpty)
    }

    func testALaterChangeIsAnnouncedOnceAndTheRouteIsRefreshed() {
        let box = ChangedBox(); let c = destination(box)
        c.observe(version: "", changes: [])
        c.observe(version: "d1", changes: [change("d1")])
        XCTAssertEqual(c.notice?.id, "d1")
        XCTAssertEqual(box.ids, ["d1"])
        c.dismiss()
        c.observe(version: "d1", changes: [change("d1")]) // the same version arriving again says nothing
        XCTAssertNil(c.notice)
        XCTAssertEqual(box.ids.count, 1)
        c.observe(version: "d2", changes: [change("d2"), change("d1")])
        XCTAssertEqual(c.notice?.id, "d2")
    }

    func testLeavingTheTripForgetsEverything() {
        let c = destination()
        c.observe(version: "", changes: []); c.observe(version: "d1", changes: [change("d1")])
        c.picking = true
        c.clear()
        XCTAssertNil(c.notice); XCTAssertFalse(c.picking)
        c.observe(version: "d1", changes: [change("d1")]) // the next trip starts from a first look again
        XCTAssertNil(c.notice)
    }

    func testTheServersChangeIsReadWithItsDistanceAndWhetherItIsAGuess() {
        let o = JSON(parsing: #"{"id":"x","oldAddress":"A","newDropoff":{"lat":6.5,"lng":3.4,"address":"B"},"remainingDistanceM":9100,"remainingDurationS":1300,"routeSource":"estimate","deltaExpectedKobo":-5000}"#)!
        let parsed = parseDestinationChange(o)!
        XCTAssertEqual(parsed.newAddress, "B"); XCTAssertEqual(parsed.remainingDistanceM, 9100)
        XCTAssertTrue(parsed.estimated)
        XCTAssertEqual(parsed.deltaExpectedKobo, -5000) // a closer place makes the trip cheaper
        XCTAssertNil(parseDestinationChange(nil))
    }

    func testThePleaseWaitCoverShowsWhileWorkRunsAndAlwaysGoesAway() async {
        let t = BusyTracker()
        XCTAssertNil(t.message)
        let job = Task { @MainActor in
            await t.run("Please wait while your document is being uploaded...") { try? await Task.sleep(nanoseconds: 80_000_000) }
        }
        try? await Task.sleep(nanoseconds: 20_000_000)
        XCTAssertEqual(t.message, "Please wait while your document is being uploaded...")
        let second: Int? = await t.run("a second tap") { 1 }
        XCTAssertNil(second) // not started twice
        _ = await job.value
        XCTAssertNil(t.message)
        // a failure also clears it, and still reaches the caller
        struct Boom: Error {}
        do { _ = try await t.run("x") { () async throws -> Int in throw Boom() }; XCTFail("should throw") } catch { XCTAssertTrue(error is Boom) }
        XCTAssertNil(t.message); XCTAssertFalse(t.isBusy)
    }
}
