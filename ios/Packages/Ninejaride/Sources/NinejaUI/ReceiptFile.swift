#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

/// What the receipt file shows. It never has the driver's name, number or plate.
public struct ReceiptFileData: Sendable {
    public struct Line: Sendable { public var label: String; public var amountKobo: Int64; public var negative: Bool
        public init(_ label: String, _ amountKobo: Int64, negative: Bool = false) { self.label = label; self.amountKobo = amountKobo; self.negative = negative } }
    public var reference: String, dateText: String, timeText: String, pickup: String, dropoff: String, distance: String, duration: String, rideType: String
    public var lines: [Line], totalKobo: Int64, paymentMethod: String, paymentStatus: String, paid: Bool
    public init(reference: String, dateText: String, timeText: String, pickup: String, dropoff: String, distance: String, duration: String, rideType: String,
                lines: [Line], totalKobo: Int64, paymentMethod: String, paymentStatus: String, paid: Bool) {
        self.reference = reference; self.dateText = dateText; self.timeText = timeText; self.pickup = pickup; self.dropoff = dropoff; self.distance = distance; self.duration = duration
        self.rideType = rideType; self.lines = lines; self.totalKobo = totalKobo; self.paymentMethod = paymentMethod; self.paymentStatus = paymentStatus; self.paid = paid
    }
}

private let rcGreen = Color(red: 15 / 255, green: 90 / 255, blue: 20 / 255)
private let rcInk = Color(red: 22 / 255, green: 35 / 255, blue: 26 / 255)
private let rcMuted = Color(red: 92 / 255, green: 103 / 255, blue: 95 / 255)
private let rcRule = Color(red: 230 / 255, green: 227 / 255, blue: 218 / 255)
private let rcTint = Color(red: 238 / 255, green: 244 / 255, blue: 236 / 255)

/// The receipt as a page: Trip details, Journey, Fare details, Payment method. Laid out for a 400-unit width and scaled by `width / 400`, so the same view makes the picture and the A4 page.
struct ReceiptFileView: View {
    let d: ReceiptFileData
    let logo: Image
    let width: CGFloat
    private var k: CGFloat { width / 400 }
    private func f(_ size: CGFloat, _ weight: Int = 500) -> Font { appFont(size * k, weight) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 6 * k) {
                    logo.resizable().scaledToFit().frame(height: 28 * k)
                    Text("RIDE RECEIPT").font(f(9.5, 700)).tracking(1.4 * k).foregroundStyle(rcMuted)
                }
                Spacer()
                Text("Trip \(d.reference)").font(f(11, 700)).foregroundStyle(rcMuted).padding(.top, 4 * k)
            }
            rule
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 2 * k) {
                    Text("Total paid").font(f(11)).foregroundStyle(rcMuted)
                    Text(naira(d.totalKobo)).font(f(28, 700)).foregroundStyle(rcInk)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 4 * k) {
                    Text("COMPLETED").font(f(11, 700)).tracking(0.6 * k).foregroundStyle(rcGreen)
                    Text([d.dateText, d.timeText].filter { !$0.isEmpty }.joined(separator: " · ")).font(f(11)).foregroundStyle(rcMuted)
                }
            }
            rule
            heading("TRIP DETAILS")
            Grid(alignment: .leading, horizontalSpacing: 20 * k, verticalSpacing: 12 * k) {
                GridRow { detail("Ride type", d.rideType); detail("Distance", d.distance) }
                GridRow { detail("Duration", d.duration); detail("Trip No.", d.reference) }
            }
            rule
            heading("JOURNEY")
            // Each place has its own marker level with its name; the dashed line runs from the first marker down to the second.
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 12 * k) {
                    Circle().stroke(rcGreen, lineWidth: 2 * k).frame(width: 12 * k, height: 12 * k).frame(width: 14 * k).padding(.top, 2 * k)
                    VStack(alignment: .leading, spacing: 2 * k) { Text(d.pickup).font(f(12.5, 700)).foregroundStyle(rcInk); Text("Pickup point").font(f(11)).foregroundStyle(rcMuted) }.padding(.bottom, 18 * k)
                    Spacer(minLength: 0)
                }
                .background(alignment: .topLeading) {
                    GeometryReader { g in
                        Path { p in p.move(to: CGPoint(x: 7 * k, y: 18 * k)); p.addLine(to: CGPoint(x: 7 * k, y: g.size.height + 2 * k)) }
                            .stroke(Color(white: 0.72), style: StrokeStyle(lineWidth: 1.5 * k, dash: [3 * k, 3 * k]))
                    }
                }
                HStack(alignment: .top, spacing: 12 * k) {
                    Rectangle().fill(rcInk).frame(width: 11 * k, height: 11 * k).frame(width: 14 * k).padding(.top, 3 * k)
                    VStack(alignment: .leading, spacing: 2 * k) { Text(d.dropoff).font(f(12.5, 700)).foregroundStyle(rcInk); Text("Drop-off point").font(f(11)).foregroundStyle(rcMuted) }
                    Spacer(minLength: 8 * k)
                    Text(d.timeText).font(f(11)).foregroundStyle(rcMuted)
                }
            }
            rule
            heading("FARE DETAILS")
            ForEach(Array(d.lines.enumerated()), id: \.offset) { _, l in
                HStack(alignment: .top) {
                    Text(l.label).font(f(12)).foregroundStyle(l.negative ? rcGreen : rcMuted)
                    Spacer(minLength: 12 * k)
                    Text((l.negative ? "−" : "") + naira(l.amountKobo)).font(f(12, 700)).foregroundStyle(l.negative ? rcGreen : rcInk)
                }.padding(.vertical, 3.5 * k)
            }
            Rectangle().fill(rcRule).frame(height: 1).padding(.vertical, 8 * k)
            HStack { Text("Total paid").font(f(13.5, 700)).foregroundStyle(rcInk); Spacer(); Text(naira(d.totalKobo)).font(f(14, 700)).foregroundStyle(rcInk) }
            HStack {
                VStack(alignment: .leading, spacing: 3 * k) { Text("PAYMENT METHOD").font(f(10, 700)).tracking(0.8 * k).foregroundStyle(rcMuted); Text(d.paymentMethod).font(f(12.5, 700)).foregroundStyle(rcInk) }
                Spacer()
                Text(d.paid ? "Paid in full" : d.paymentStatus).font(f(11, 700)).foregroundStyle(d.paid ? rcGreen : rcMuted)
            }.padding(.horizontal, 14 * k).padding(.vertical, 12 * k).background(rcTint, in: RoundedRectangle(cornerRadius: 14 * k)).padding(.top, 14 * k)
            Rectangle().fill(rcRule).frame(height: 1).padding(.top, 20 * k)
            VStack(spacing: 4 * k) {
                Text("Thank you for riding with 9jaRide Pro.").font(f(10.5)).foregroundStyle(rcMuted)
                Text("For help with this trip, contact support in the app.").font(f(10.5)).foregroundStyle(rcMuted)
            }.frame(maxWidth: .infinity).padding(.top, 12 * k)
        }
        .frame(width: width, alignment: .leading)
    }

    private var rule: some View { Rectangle().fill(rcRule).frame(height: 1).padding(.vertical, 14 * k) }
    private func heading(_ s: String) -> some View { Text(s).font(f(10.5, 700)).tracking(1 * k).foregroundStyle(rcGreen).padding(.bottom, 10 * k) }
    private func detail(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1 * k) { Text(label).font(f(11)).foregroundStyle(rcMuted); Text(value).font(f(12.5, 700)).foregroundStyle(rcInk) }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Makes the receipt a file the rider can send: a picture (PNG) or an A4 page (PDF), written to the temporary folder.
public enum ReceiptFile {
    @MainActor public static func picture(_ data: ReceiptFileData, logo: Image) -> URL? {
        let page = ReceiptFileView(d: data, logo: logo, width: 400).padding(30).background(Color.white)
        let renderer = ImageRenderer(content: page)
        renderer.scale = 3
        guard let png = renderer.uiImage?.pngData() else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("9jaRide-receipt-\(safe(data.reference)).png")
        return (try? png.write(to: url)) == nil ? nil : url
    }

    @MainActor public static func pdf(_ data: ReceiptFileData, logo: Image) -> URL? {
        // A4 wide, and at least A4 tall: the receipt is 400 wide, centred, and a long one makes the page taller instead of being cut off
        let page = ReceiptFileView(d: data, logo: logo, width: 400).padding(.top, 56).padding(.bottom, 40).frame(width: 595).frame(minHeight: 842, alignment: .top).background(Color.white)
        let renderer = ImageRenderer(content: page)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("9jaRide-receipt-\(safe(data.reference)).pdf")
        var ok = false
        renderer.render { size, draw in
            var box = CGRect(x: 0, y: 0, width: size.width, height: size.height)
            guard let ctx = CGContext(url as CFURL, mediaBox: &box, nil) else { return }
            ctx.beginPDFPage(nil); draw(ctx); ctx.endPDFPage(); ctx.closePDF(); ok = true
        }
        return ok ? url : nil
    }

    private static func safe(_ ref: String) -> String { let s = ref.filter { $0.isLetter || $0.isNumber || $0 == "-" }; return s.isEmpty ? "trip" : s }
}
#endif
