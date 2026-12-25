#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

// MARK: - chat

/// The trip chat, the same for rider and driver. `quick` are the one-tap replies.
public struct ChatScreen: View {
    let chat: ChatController
    let title: String
    let quick: [String]
    let onClose: () -> Void
    @State private var draft = ""

    public init(chat: ChatController, title: String, quick: [String], onClose: @escaping () -> Void) { self.chat = chat; self.title = title; self.quick = quick; self.onClose = onClose }

    public var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader(title, onBack: onClose)
                if chat.reconnecting { Txt("Trying to reconnect...", 12.5, 600, color: C.orange).padding(.vertical, 4) }
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 8) {
                            if !chat.loaded { SkeletonChat() } // the chat keeps asking by itself until it arrives
                            if chat.loaded && chat.messages.isEmpty {
                                Txt("No messages yet. Say hello or use a quick reply.", 13.5, 500, color: C.muted, align: .center).padding(.top, 40)
                            }
                            ForEach(chat.messages) { m in bubble(m).id(m.id) }
                        }
                        .padding(.horizontal, 16).padding(.vertical, 10)
                    }
                    .onChange(of: chat.messages.count) { _, _ in if let last = chat.messages.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } } }
                }
                if chat.open {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack { ForEach(quick, id: \.self) { q in PillChoice(q, selected: false) { chat.sendText(q) } } }.padding(.horizontal, 16)
                    }
                    HStack(spacing: 10) {
                        TextField("Message", text: $draft, axis: .vertical).lineLimit(1...4).font(appFont(15, 500)).foregroundStyle(C.ink)
                            .padding(.horizontal, 14).padding(.vertical, 11).background(C.raised, in: RoundedRectangle(cornerRadius: 22)).overlay(RoundedRectangle(cornerRadius: 22).stroke(C.border))
                        Button {
                            let t = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !t.isEmpty else { return }
                            draft = ""; chat.sendText(t)
                        } label: { Icon24(Ic.send, .white, 20).frame(width: 46, height: 46).background(C.green, in: Circle()) }
                        .buttonStyle(.plain).accessibilityLabel("Send")
                    }
                    .padding(.horizontal, 16).padding(.vertical, 10)
                } else {
                    Txt("This trip is over, so the chat is closed.", 13, 600, color: C.muted, align: .center).frame(maxWidth: .infinity).padding(16)
                }
            }
        }
        .onAppear { chat.screen(true) }
        .onDisappear { chat.screen(false) }
    }

    private func bubble(_ m: ChatMessage) -> some View {
        HStack {
            if m.mine { Spacer(minLength: 50) }
            VStack(alignment: m.mine ? .trailing : .leading, spacing: 3) {
                Txt(m.text, 14.5, 500, color: m.mine ? .white : C.ink)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(m.mine ? C.green : C.surface, in: RoundedRectangle(cornerRadius: 18))
                    .overlay(RoundedRectangle(cornerRadius: 18).stroke(m.mine ? .clear : C.border))
                if m.state == .sending { Txt("Sending...", 11, 500, color: C.faint) }
                if m.state == .failed {
                    Button { chat.retry(m) } label: { Txt(m.error ?? "Not sent. Tap to try again.", 11.5, 600, color: C.redText) }.buttonStyle(.plain)
                }
            }
            if !m.mine { Spacer(minLength: 50) }
        }
    }
}

// MARK: - changing the drop-off

/// Search for a new drop-off. Used by the rider; the driver only sees the notice.
public struct DestinationPicker: View {
    let current: String?
    let near: MapPoint?
    let error: String?
    let title: String
    let currentPrefix: String
    let placeholder: String
    let onPick: (Place) -> Void
    let onClose: () -> Void
    @State private var query = ""
    @State private var results: [Place] = []
    @State private var searching = false
    @State private var job: Task<Void, Never>?

    /// The words default to changing the destination; the driver's "Heading out" and "Heading home" places use the same picker with their own.
    public init(current: String?, near: MapPoint?, error: String?, title: String = "Edit destination", currentPrefix: String = "Now going to:", placeholder: String = "Where to instead?",
                onPick: @escaping (Place) -> Void, onClose: @escaping () -> Void) {
        self.current = current; self.near = near; self.error = error; self.title = title; self.currentPrefix = currentPrefix; self.placeholder = placeholder; self.onPick = onPick; self.onClose = onClose
    }

    public var body: some View {
        ScreenPage {
            VStack(alignment: .leading, spacing: 12) {
                ScreenHeader(title, onBack: onClose)
                VStack(alignment: .leading, spacing: 12) {
                    if let current { Txt("\(currentPrefix) \(current)", 13, 500, color: C.muted) }
                    InputField(text: $query, placeholder: placeholder, capitalization: .words)
                    if let error { Txt(error, 12.5, 600, color: C.redText) }
                    if searching { ProgressView().tint(C.green) }
                    ScrollView {
                        VStack(spacing: 0) {
                            ForEach(Array(results.enumerated()), id: \.offset) { _, p in
                                Button { onPick(p) } label: {
                                    HStack(spacing: 12) {
                                        RoundIconTile(Ic.pin, tint: C.greenAccent, bg: C.greenTint, size: 38)
                                        Txt(p.address, 14, 600, maxLines: 2)
                                        Spacer(minLength: 0)
                                    }.padding(.vertical, 8).contentShape(Rectangle())
                                }.buttonStyle(.plain)
                                DividerLine()
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
            }
        }
        .onChange(of: query) { _, q in
            job?.cancel()
            let text = q.trimmingCharacters(in: .whitespaces)
            guard text.count >= 3 else { results = []; return }
            job = Task {
                try? await Task.sleep(nanoseconds: 350_000_000)
                if Task.isCancelled { return }
                searching = true
                let found = (try? await Geocoding.search(text, near: near)) ?? []
                if !Task.isCancelled { results = found; searching = false }
            }
        }
    }
}

/// "The destination changed" notice shown to both sides, with the new fare effect.
public struct DestinationNotice: View {
    let change: DestinationChange
    let audience: String // "rider" or "driver"
    let onClose: () -> Void
    public init(change: DestinationChange, audience: String, onClose: @escaping () -> Void) { self.change = change; self.audience = audience; self.onClose = onClose }
    public var body: some View {
        VStack(spacing: 12) {
            Txt("Destination changed", 19, 800, align: .center)
            Txt(change.newAddress ?? "A new destination", 14.5, 700, align: .center)
            Txt("\(distanceText(change.remainingDistanceM)) · about \(max(1, change.remainingDurationS / 60)) min left\(change.estimated ? " (estimate)" : "")", 13, 500, color: C.muted, align: .center)
            if audience == "rider" && change.deltaExpectedKobo != 0 {
                Txt(change.deltaExpectedKobo > 0 ? "The expected fare goes up by \(naira(change.deltaExpectedKobo))." : "The expected fare goes down by \(naira(-change.deltaExpectedKobo)).", 13, 600, color: C.muted, align: .center)
            }
            Btn("OK", action: onClose)
        }
        .padding(22).frame(maxWidth: .infinity).background(C.surface).accessibilityAddTraits(.isModal)
    }
}

/// A red dot with a count, for unread chat messages.
public struct ChatBadge: View {
    let count: Int
    public init(_ count: Int) { self.count = count }
    public var body: some View {
        if count > 0 { Txt(count > 9 ? "9+" : "\(count)", 10.5, 800, color: .white, align: .center).frame(minWidth: 18, minHeight: 18).padding(.horizontal, 3).background(C.red, in: Capsule()).accessibilityLabel("\(count) unread") }
    }
}

/// "Edit destination" button; opens the picker held by the controller.
public struct EditDestinationButton: View {
    let controller: DestinationController
    public init(_ controller: DestinationController) { self.controller = controller }
    public var body: some View {
        Button { controller.picking = true } label: {
            HStack(spacing: 8) { Icon24(Ic.edit, C.greenAccent, 18); Txt("Edit destination", 14, 700, color: C.greenAccent) }
                .frame(maxWidth: .infinity).padding(.vertical, 11).background(C.greenTint, in: RoundedRectangle(cornerRadius: 14))
        }.buttonStyle(.plain)
    }
}

// MARK: - inbox

public struct InboxList: View {
    let messages: [InboxMessage]
    let onOpen: (InboxMessage) -> Void
    let onBack: () -> Void
    /// False until the messages have arrived: a skeleton shows until then, not "No messages yet".
    let loaded: Bool
    @State private var openId: String?
    public init(messages: [InboxMessage], loaded: Bool = true, onOpen: @escaping (InboxMessage) -> Void, onBack: @escaping () -> Void) { self.messages = messages; self.loaded = loaded; self.onOpen = onOpen; self.onBack = onBack }
    public var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Inbox", onBack: onBack)
                if messages.isEmpty && !loaded {
                    SkeletonList(rows: 4, trailing: false).padding(20)
                    Spacer()
                } else if messages.isEmpty {
                    Txt("No messages yet.", 14, 500, color: C.muted, align: .center).frame(maxWidth: .infinity).padding(.top, 60)
                    Spacer()
                } else {
                    ScrollView {
                        VStack(spacing: 10) {
                            ForEach(messages) { m in
                                Button { openId = openId == m.id ? nil : m.id; if !m.read { onOpen(m) } } label: {
                                    CardBox {
                                        HStack(alignment: .top) {
                                            if !m.read { Circle().fill(C.green).frame(width: 9, height: 9).padding(.top, 6) }
                                            VStack(alignment: .leading, spacing: 4) {
                                                Txt(m.title, 15, 700); Txt(m.day, 11.5, 500, color: C.faint)
                                                Txt(m.body, 14, 500, color: C.muted, maxLines: openId == m.id ? nil : 2).padding(.top, 4)
                                                HStack(spacing: 4) {
                                                    Txt(openId == m.id ? "Show less" : "Read more", 12, 700, color: C.greenAccent)
                                                    Icon24(openId == m.id ? Ic.arrowUpIos : Ic.arrowDownIos, C.greenAccent, 11, stroke: 2.6)
                                                }.frame(maxWidth: .infinity, alignment: .trailing)
                                            }
                                            Spacer(minLength: 0)
                                        }
                                    }
                                }.buttonStyle(.plain)
                            }
                        }.padding(20)
                    }
                }
            }
        }
    }
}

// MARK: - report a problem and feedback

public struct ReportForm: View {
    let tripLabel: String?
    let sending: Bool
    let notice: String?
    let reports: [MyReport]
    let onSend: (_ topic: String, _ message: String) -> Void
    let onBack: () -> Void
    var footerView: AnyView?
    public func footer<V: View>(_ v: V) -> ReportForm { var c = self; c.footerView = AnyView(v); return c }
    /// When set, the report is about this one thing (no choice of topic is shown) and the box starts with `initialMessage`.
    let fixedTopic: String?
    @State private var topic = "trip"
    @State private var message: String

    public init(tripLabel: String?, sending: Bool, notice: String?, reports: [MyReport], fixedTopic: String? = nil, initialMessage: String = "", onSend: @escaping (String, String) -> Void, onBack: @escaping () -> Void) {
        self.tripLabel = tripLabel; self.sending = sending; self.notice = notice; self.reports = reports; self.onSend = onSend; self.onBack = onBack
        self.fixedTopic = fixedTopic; self._message = State(initialValue: initialMessage)
    }

    public var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Report a problem", onBack: onBack)
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if let tripLabel { Chip(tripLabel) }
                        if fixedTopic == nil {
                            Txt("What is it about?", 13, 600, color: C.muted)
                            FlowRow(spacing: 8) { ForEach(reportTopics, id: \.code) { t in PillChoice(t.label, selected: topic == t.code) { topic = t.code } } }
                        }
                        InputField("Tell us what happened", text: $message, placeholder: "Write here", maxLength: 1000, lines: 4...8)
                        if let notice { Txt(notice, 13, 600, color: C.greenAccent) }
                        Btn(sending ? "Sending..." : "Send report", enabled: !sending && message.trimmingCharacters(in: .whitespacesAndNewlines).count >= 5) { onSend(fixedTopic ?? topic, message) }
                        if !reports.isEmpty {
                            Txt("Your reports", 15, 800).padding(.top, 10)
                            ForEach(reports) { r in
                                CardBox {
                                    HStack { Txt(r.code, 13, 700); Spacer(); Chip(r.status.capitalized) }
                                    Txt(r.message, 13.5, 500, color: C.muted).padding(.top, 6)
                                    if let res = r.resolution { Txt("Our reply: \(res)", 13.5, 600).padding(.top, 6) }
                                }
                            }
                        }
                        if let footerView { footerView.padding(.top, 8) }
                    }.padding(20)
                }
            }
        }
    }
}

/// Lays children out left to right and wraps them.
public struct FlowRow<Content: View>: View {
    let spacing: CGFloat
    let content: Content
    public init(spacing: CGFloat = 8, @ViewBuilder content: () -> Content) { self.spacing = spacing; self.content = content() }
    public var body: some View { FlowLayout(spacing: spacing) { content } }
}

struct FlowLayout: Layout {
    var spacing: CGFloat
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? 320
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for s in subviews {
            let sz = s.sizeThatFits(.unspecified)
            if x + sz.width > w, x > 0 { x = 0; y += row + spacing; row = 0 }
            x += sz.width + spacing; row = max(row, sz.height)
        }
        return CGSize(width: w, height: y + row)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for s in subviews {
            let sz = s.sizeThatFits(.unspecified)
            if x + sz.width > bounds.maxX, x > bounds.minX { x = bounds.minX; y += row + spacing; row = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sz))
            x += sz.width + spacing; row = max(row, sz.height)
        }
    }
}

/// Stars and a comment, after a trip.
public struct FeedbackForm: View {
    let title: String
    let tags: [String]
    @Binding var rating: Int
    @Binding var picked: Set<String>
    @Binding var comment: String
    let sent: Bool
    let onSend: () -> Void
    public init(title: String, tags: [String], rating: Binding<Int>, picked: Binding<Set<String>>, comment: Binding<String>, sent: Bool, onSend: @escaping () -> Void) {
        self.title = title; self.tags = tags; _rating = rating; _picked = picked; _comment = comment; self.sent = sent; self.onSend = onSend
    }
    public var body: some View {
        VStack(spacing: 14) {
            Txt(title, 18, 800, align: .center)
            HStack(spacing: 8) {
                ForEach(1...5, id: \.self) { i in
                    Button { rating = i } label: { StarFilled(i <= rating ? C.orangeIcon : C.disabled, 36) }.buttonStyle(.plain).accessibilityLabel("\(i) star\(i == 1 ? "" : "s")")
                }
            }
            FlowRow(spacing: 8) { ForEach(tags, id: \.self) { t in PillChoice(t, selected: picked.contains(t)) { if picked.contains(t) { picked.remove(t) } else { picked.insert(t) } } } }
            InputField(text: $comment, placeholder: "Anything else? (optional)", maxLength: 500, lines: 2...4)
            Btn(sent ? "Thank you" : "Send", enabled: !sent, action: onSend)
        }
    }
}

// MARK: - receipt

public struct ReceiptView: View {
    public struct Line: Identifiable { public let id = UUID(); public let label: String; public let amount: String; public let bold: Bool
        public init(_ label: String, _ amount: String, bold: Bool = false) { self.label = label; self.amount = amount; self.bold = bold } }
    let from: String
    let to: String
    let whenText: String
    let lines: [Line]
    let payable: String
    let discount: String?
    let paidWith: String
    let onBack: () -> Void
    let onReport: (() -> Void)?
    public init(from: String, to: String, whenText: String, lines: [Line], payable: String, discount: String?, paidWith: String, onBack: @escaping () -> Void, onReport: (() -> Void)? = nil) {
        self.from = from; self.to = to; self.whenText = whenText; self.lines = lines; self.payable = payable; self.discount = discount; self.paidWith = paidWith; self.onBack = onBack; self.onReport = onReport
    }
    public var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Receipt", onBack: onBack)
                ScrollView {
                    VStack(spacing: 14) {
                        CardBox {
                            Txt(whenText, 12.5, 600, color: C.faint).padding(.bottom, 10)
                            RouteBlock(from: from, to: to)
                        }
                        CardBox {
                            VStack(spacing: 10) {
                                ForEach(lines) { l in MoneyLine(l.label, l.amount, bold: l.bold) }
                                if let discount { MoneyLine("Discount", discount, color: C.greenAccent) }
                                DividerLine()
                                MoneyLine("Total", payable, bold: true)
                                MoneyLine("Paid with", paidWith)
                            }
                        }
                        if let onReport { Btn("Report a problem with this trip", kind: .outline, action: onReport) }
                    }.padding(20)
                }
            }
        }
    }
}
#endif
