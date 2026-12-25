#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

/// Which letters a text box starts in capitals (the same four choices as SwiftUI's, but comparable, so the typed text can be corrected too).
public enum Caps {
    case words, sentences, characters, never
    var input: TextInputAutocapitalization {
        switch self { case .words: return .words; case .sentences: return .sentences; case .characters: return .characters; case .never: return .never }
    }
}

/// A labelled text box in the design's style.
public struct InputField: View {
    let label: String?
    @Binding var text: String
    let placeholder: String
    let keyboard: UIKeyboardType
    let capitalization: Caps
    let secure: Bool
    let error: String?
    let maxLength: Int?
    let lines: ClosedRange<Int>
    /// The live check of a number against other people's: a spinner, a green tick or a red cross at the end of the box. Left out: nothing is shown.
    let status: FieldCheck?
    /// An amount of naira: shown with thousands separators as it is typed (1000 becomes 1,000), stored as plain digits.
    let money: Bool
    /// Not editable: drawn flat and dimmed.
    let enabled: Bool
    /// Readable but not editable here.
    let readOnly: Bool
    @FocusState private var focused: Bool

    public init(_ label: String? = nil, text: Binding<String>, placeholder: String = "", keyboard: UIKeyboardType = .default, capitalization: Caps = .sentences, secure: Bool = false, error: String? = nil, maxLength: Int? = nil, lines: ClosedRange<Int> = 1...1, money: Bool = false, enabled: Bool = true, readOnly: Bool = false, status: FieldCheck? = nil) {
        self.status = status; self.label = label; _text = text; self.placeholder = placeholder; self.keyboard = money ? .numberPad : keyboard; self.capitalization = capitalization; self.secure = secure; self.error = error; self.maxLength = maxLength; self.lines = lines
        self.money = money; self.enabled = enabled; self.readOnly = readOnly
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let label { Txt(label, 13, 600, color: C.muted) }
            Group {
                if secure { SecureField(placeholder, text: $text) }
                else if lines.upperBound > 1 { TextField(placeholder, text: $text, axis: .vertical).lineLimit(lines) }
                else if money { TextField(placeholder, text: Binding(get: { groupThousands(text) }, set: { text = moneyDigits($0) })) }
                else { TextField(placeholder, text: $text) }
            }
            .disabled(!enabled || readOnly)
            .focused($focused)
            .font(appFont(15, 500))
            .foregroundStyle(C.ink)
            .keyboardType(keyboard)
            .textInputAutocapitalization(capitalization.input)
            .autocorrectionDisabled(keyboard != .default)
            .padding(.trailing, status == nil ? 0 : 30)
            .padding(.horizontal, 14).padding(.vertical, 13)
            .background(enabled && !readOnly ? C.raised : C.surface, in: RoundedRectangle(cornerRadius: 14))
            .opacity(enabled ? 1 : 0.6)
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(error != nil ? C.red : (focused ? C.green : C.border), lineWidth: focused || error != nil ? 1.5 : 1))
            .overlay(alignment: .trailing) { if let status { CheckBadge(status: status).padding(.trailing, 13) } }
            .onChange(of: text) { _, v in
                if let m = maxLength, v.count > m { text = String(v.prefix(m)); return }
                // the keyboard only starts a capital as a hint; this also corrects pasted text and keyboards that ignore it (length is unchanged, so the cursor stays)
                if !secure && !money && keyboard == .default {
                    let fixed = capitalization == .words ? capitaliseWords(v) : capitalization == .sentences ? capitaliseSentences(v) : v
                    if fixed != v { text = fixed }
                }
            }
            if let error { Txt(error, 12.5, 500, color: C.redText) }
        }
    }
}

/// The little icon for a live check, at the end of an input box.
struct CheckBadge: View {
    let status: FieldCheck
    var body: some View {
        Group {
            switch status {
            case .checking:
                ProgressView().controlSize(.small).tint(C.faint).accessibilityLabel("Checking")
            case .ok:
                Circle().fill(Color(red: 0.12, green: 0.54, blue: 0.23)).frame(width: 22, height: 22)
                    .overlay(Image(systemName: "checkmark").font(.system(size: 11, weight: .heavy)).foregroundStyle(.white))
                    .accessibilityElement(children: .ignore).accessibilityLabel("Available")
            case .taken:
                Circle().fill(Color(red: 0.89, green: 0.30, blue: 0.30)).frame(width: 22, height: 22)
                    .overlay(Image(systemName: "xmark").font(.system(size: 10, weight: .heavy)).foregroundStyle(.white))
                    .accessibilityElement(children: .ignore).accessibilityLabel("Already registered")
            }
        }
        .frame(width: 22, height: 22)
    }
}

/// A phone number box: the Nigerian flag in front, the number as the person types it (11 digits starting with 0), shown in groups like 0803 000 0010.
public struct PhoneField: View {
    @Binding var digits: String
    let error: String?
    @FocusState private var focused: Bool
    public init(digits: Binding<String>, error: String? = nil) { _digits = digits; self.error = error }

    private static func grouped(_ d: String) -> String {
        var out = ""
        for (i, c) in d.enumerated() { if i == 4 || i == 7 { out.append(" ") }; out.append(c) }
        return out
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Txt("Mobile number", 13, 600, color: C.muted)
            HStack(spacing: 10) {
                Txt("🇳🇬", 15, 500)
                TextField("0803 000 0010", text: Binding(get: { Self.grouped(digits) }, set: { digits = onlyDigits($0, max: 11) }))
                    .focused($focused).keyboardType(.numberPad).textContentType(.telephoneNumber)
                    .font(appFont(15, 500)).foregroundStyle(C.ink)
                    // the number pad has no return key and would sit over Continue: it goes away once the number is complete, or with Done
                    .onChange(of: digits) { _, d in if d.count == 11 { focused = false } }
                    .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Done") { focused = false }.font(appFont(15, 700)) } }
            }
            .padding(.horizontal, 14).padding(.vertical, 13)
            .background(C.raised, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(error != nil ? C.red : (focused ? C.green : C.border), lineWidth: focused || error != nil ? 1.5 : 1))
            if let error { Txt(error, 12.5, 500, color: C.redText) }
        }
    }
}

/// A plate number box that shows the plate in capitals and as the design lays it out.
public struct PlateField: View {
    @Binding var text: String
    let error: String?
    public init(text: Binding<String>, error: String? = nil) { _text = text; self.error = error }
    public var body: some View {
        // what is kept is the plain plate (KJA482AB); what the driver reads is laid out with its dash (KJA-482AB), whether typed, pasted or restored from a draft
        InputField("Plate number", text: Binding(get: { formatPlate(text) }, set: { text = normalizePlate($0) }), placeholder: "ABC-123XY", capitalization: .characters, error: error, maxLength: 12)
    }
}

/// The date picker, in the shadcn/ui Date Picker's design: an outline button with a calendar icon that reads "Pick a date" until one is chosen, and a calendar card
/// with the month and year as dropdowns and arrows either side. A date is chosen from the calendar instead of typed, so an impossible date can never be entered.
/// Holds "yyyy-MM-dd" text, which is what the server takes.
public struct DateField: View {
    let label: String
    @Binding var text: String
    let range: ClosedRange<Date>
    let error: String?
    @State private var showing = false
    @State private var picked = Date()

    public init(_ label: String, text: Binding<String>, range: ClosedRange<Date>, error: String? = nil) { self.label = label; _text = text; self.range = range; self.error = error }

    private static let fmt: DateFormatter = {
        // day first, "06/07/1990": the form checks, the saved draft and what the server sends back are all written this way (as on Android)
        let f = DateFormatter(); f.dateFormat = "dd/MM/yyyy"; f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "Africa/Lagos"); return f
    }()

    private static let shown: DateFormatter = {
        let f = DateFormatter(); f.dateFormat = "d MMMM yyyy"; f.locale = Locale(identifier: "en_GB"); f.timeZone = TimeZone(identifier: "Africa/Lagos"); return f
    }()

    public var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Txt(label, 13, 600, color: C.muted)
            Button { if let d = Self.fmt.date(from: text) { picked = min(max(d, range.lowerBound), range.upperBound) } else { picked = min(max(Date(), range.lowerBound), range.upperBound) }; showing = true } label: {
                HStack(spacing: 10) {
                    Icon24(Ic.calendar, C.muted, 18)
                    Txt(Self.fmt.date(from: text).map { Self.shown.string(from: $0) } ?? "Pick a date", 15, 500, color: text.isEmpty ? C.muted : C.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14).padding(.vertical, 14)
                .background(C.surface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(error != nil ? C.red : C.border, lineWidth: error != nil ? 1.5 : 1))
            }
            .buttonStyle(.plain)
            if let error { Txt(error, 12.5, 500, color: C.redText) }
        }
        .sheet(isPresented: $showing) {
            VStack(spacing: 12) {
                DatePicker("", selection: $picked, in: range, displayedComponents: .date).datePickerStyle(.graphical).labelsHidden()
                Btn("Done") { text = Self.fmt.string(from: picked); showing = false }
            }
            .padding(20).presentationDetents([.medium])
        }
    }
}

/// Six boxes for the sign-in code, filled by one hidden text field, so the system's "code from text message" suggestion works.
public struct OtpBoxes: View {
    @Binding var code: String
    let length: Int
    let error: Bool
    @FocusState private var focused: Bool
    public init(code: Binding<String>, length: Int = 4, error: Bool = false) { _code = code; self.length = length; self.error = error }
    public var body: some View {
        ZStack {
            TextField("", text: $code).focused($focused).keyboardType(.numberPad).textContentType(.oneTimeCode).opacity(0.01)
                .onChange(of: code) { _, v in let d = onlyDigits(v, max: length); if d != v { code = d } }
            HStack(spacing: 10) {
                ForEach(0..<length, id: \.self) { i in
                    let ch = i < code.count ? String(code[code.index(code.startIndex, offsetBy: i)]) : ""
                    Txt(ch, 22, 700, align: .center).frame(width: 54, height: 60)
                        .background(C.raised, in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(error ? C.red : (i == code.count && focused ? C.green : C.border), lineWidth: i == code.count && focused ? 2 : 1))
                }
            }
            .allowsHitTesting(false)
        }
        .contentShape(Rectangle()).onTapGesture { focused = true }
        .onAppear { focused = true }
        .accessibilityElement(children: .ignore).accessibilityLabel("Sign-in code, \(code.count) of \(length) digits")
    }
}

/// A big tappable choice with a title and a line of help, one of several.
public struct ChoiceCard: View {
    let title: String
    let detail: String?
    let selected: Bool
    let action: () -> Void
    public init(_ title: String, detail: String? = nil, selected: Bool, action: @escaping () -> Void) { self.title = title; self.detail = detail; self.selected = selected; self.action = action }
    public var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) { Txt(title, 15, 700); if let detail { Txt(detail, 12.5, 500, color: C.muted) } }
                Spacer()
                Circle().stroke(selected ? C.green : C.border, lineWidth: 2).frame(width: 22, height: 22).overlay { if selected { Circle().fill(C.green).frame(width: 12, height: 12) } }
            }
            .padding(14)
            .background(selected ? C.greenTint : C.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(selected ? C.green : C.border, lineWidth: selected ? 1.5 : 1))
        }
        .buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A small rounded choice, for rows of options.
public struct PillChoice: View {
    let text: String
    let selected: Bool
    let action: () -> Void
    public init(_ text: String, selected: Bool, action: @escaping () -> Void) { self.text = text; self.selected = selected; self.action = action }
    public var body: some View {
        Button(action: action) {
            Txt(text, 13.5, 600, color: selected ? .white : C.ink, maxLines: 1).padding(.horizontal, 14).padding(.vertical, 9)
                .background(selected ? C.green : C.surface, in: Capsule()).overlay(Capsule().stroke(selected ? C.green : C.border, lineWidth: 1))
        }
        .buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A row in a list: icon, title, a line below, and an arrow.
public struct MenuRow: View {
    let paths: [String]
    let title: String
    let detail: String?
    let tint: Color
    let danger: Bool
    let action: () -> Void
    public init(_ paths: [String], _ title: String, detail: String? = nil, tint: Color = C.greenAccent, danger: Bool = false, action: @escaping () -> Void) { self.paths = paths; self.title = title; self.detail = detail; self.tint = tint; self.danger = danger; self.action = action }
    public var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                RoundIconTile(paths, tint: danger ? C.redText : tint, bg: danger ? C.redCard : C.greenTint, size: 42, round: false, iconSize: 22)
                VStack(alignment: .leading, spacing: 2) { Txt(title, 15, 600, color: danger ? C.redText : C.ink); if let detail { Txt(detail, 12.5, 500, color: C.muted) } }
                Spacer()
                Icon24(Ic.chevron, C.faint, 18)
            }
            .padding(.vertical, 10).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// A line with a name on the left and an amount on the right.
public struct MoneyLine: View {
    let label: String
    let amount: String
    let bold: Bool
    let color: Color
    public init(_ label: String, _ amount: String, bold: Bool = false, color: Color = C.ink) { self.label = label; self.amount = amount; self.bold = bold; self.color = color }
    public var body: some View { HStack { Txt(label, bold ? 15 : 14, bold ? 700 : 500, color: bold ? color : C.muted); Spacer(); Txt(amount, bold ? 16 : 14, bold ? 800 : 600, color: color) } }
}

/// Two places joined by a line: pick-up above, drop-off below.
public struct RouteBlock: View {
    let from: String
    let to: String
    public init(from: String, to: String) { self.from = from; self.to = to }
    public var body: some View {
        // the rail is drawn behind the text, so it is exactly as tall as the two addresses and never stretches to fill a tall card
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 1) { Txt("Pickup", 11.5, 600, color: C.faint); Txt(from, 14.5, 600) }
            VStack(alignment: .leading, spacing: 1) { Txt("Destination", 11.5, 600, color: C.faint); Txt(to, 14.5, 600) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 24)
        .background(alignment: .leading) {
            VStack(spacing: 0) {
                Circle().fill(C.green).frame(width: 12, height: 12)
                Rectangle().fill(C.border).frame(width: 2).frame(maxHeight: .infinity)
                RoundedRectangle(cornerRadius: 3).fill(C.orange).frame(width: 12, height: 12)
            }.padding(.vertical, 5)
        }
    }
}

/// Title row at the top of a screen, with an optional back button.
public struct ScreenHeader: View {
    let title: String
    let onBack: (() -> Void)?
    let trailing: AnyView?
    public init(_ title: String, onBack: (() -> Void)? = nil, trailing: AnyView? = nil) { self.title = title; self.onBack = onBack; self.trailing = trailing }
    public var body: some View {
        HStack(spacing: 12) {
            if let onBack { CircleIconButton(Ic.back, "Back", action: onBack) }
            Txt(title, 20, 800, maxLines: 2).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            if let trailing { trailing }
        }
        .padding(.horizontal, 20).padding(.vertical, 10)
    }
}

/// The page every plain screen sits on.
public struct ScreenPage<Content: View>: View {
    let content: Content
    public init(@ViewBuilder _ content: () -> Content) { self.content = content() }
    public var body: some View { ZStack { C.bg.ignoresSafeArea(); content } }
}
#endif
