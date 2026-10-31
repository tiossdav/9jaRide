#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

/// The person's referral code with a Share button, how many people they have brought in, and, until their first trip, a box to enter the code of whoever brought them.
/// Both the rider and the driver app show it; the rules (500 naira each after the new person's first finished trip) are set by admin and arrive from the server.
public struct ReferralPanel: View {
    let client: ApiClient
    let shareText: (String) -> String
    @State private var code = ""
    @State private var broughtIn = 0
    @State private var finished = 0
    @State private var rewardKobo: Int64 = 0
    @State private var canApply = false
    @State private var loaded = false
    @State private var failed = false
    @State private var entered = ""
    @State private var problem: String?
    @State private var saved = false
    @State private var busy = false

    public init(client: ApiClient, shareText: @escaping (String) -> String) { self.client = client; self.shareText = shareText }

    public var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !loaded {
                Txt(failed ? "Your referral code is not available right now." : "Getting your referral code...", 13.5, 500, color: C.muted)
            } else {
                CardBox {
                    Txt("YOUR REFERRAL CODE", 11, 500, color: C.muted, spacing: 1)
                    Txt(code, 30, 800, color: C.greenAccent, spacing: 3)
                    Txt(rewardKobo > 0 ? "You and the person you bring each get \(naira(rewardKobo)) after their first finished trip." : "Share your code with a friend.", 13.5, 500, color: C.muted)
                    if broughtIn > 0 { Txt("\(broughtIn) brought in  -  \(finished) finished a first trip", 12.5, 600) }
                    ShareLink(item: shareText(code)) {
                        Txt("Share my code", 16, 700, color: .white, align: .center).frame(maxWidth: .infinity).frame(height: 52).background(C.green, in: RoundedRectangle(cornerRadius: 16))
                    }.padding(.top, 8)
                }
                if canApply && !saved {
                    CardBox {
                        Txt("Did someone refer you?", 15, 800)
                        Txt("Enter their code before your first trip, so you both get the reward.", 12.5, 500, color: C.muted)
                        InputField("Their referral code", text: $entered, placeholder: "For example K7M2QX", capitalization: .characters, error: problem, maxLength: 12)
                            .onChange(of: entered) { _, v in
                                let clean = String(v.uppercased().filter { $0.isLetter || $0.isNumber }.prefix(12))
                                if clean != v { entered = clean }
                                problem = nil
                            }
                        Btn(busy ? "Saving..." : "Save code", enabled: entered.count >= 4 && !busy) { Task { await apply() } }.padding(.top, 6)
                    }
                }
                if saved { Txt("Thanks. Your code is saved. You both get the reward after your first finished trip.", 13.5, 600, color: C.greenAccent) }
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            let o = try await client.call("GET", "/referral", auth: true)
            code = o["code"]?.string ?? ""; broughtIn = o["broughtIn"]?.int ?? 0; finished = o["finishedFirstTrip"]?.int ?? 0
            rewardKobo = o["rewardKobo"]?.long ?? 0; canApply = o["canApplyCode"]?.bool ?? false
            loaded = true
        } catch { failed = true }
    }

    private func apply() async {
        busy = true; defer { busy = false }
        do { _ = try await client.call("POST", "/referral/apply", body: .object(["code": .string(entered)]), auth: true); saved = true }
        catch let e as ApiException { problem = e.message }
        catch { problem = "Could not save the code. Please try again." }
    }
}
#endif
