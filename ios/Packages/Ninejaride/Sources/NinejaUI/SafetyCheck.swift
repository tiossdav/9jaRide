#if canImport(SwiftUI)
import SwiftUI

/// "Are you okay?": asked of both the rider and the driver when the car has not moved for 5 minutes. A traffic jam is fine: one tap closes it and nobody else hears.
/// "I need help" tells the team at once. Either person answering is enough.
public struct SafetyCheckSheet: View {
    let onFine: () -> Void
    let onNeedHelp: () -> Void
    public init(onFine: @escaping () -> Void, onNeedHelp: @escaping () -> Void) { self.onFine = onFine; self.onNeedHelp = onNeedHelp }
    public var body: some View {
        SheetOverlay {
            VStack(alignment: .leading, spacing: 8) {
                Txt("Are you okay?", 20, 800)
                Txt("The car has not moved for a few minutes. If you are just in traffic, tap the first button.", 14, 500, color: C.muted)
                Btn("I am fine, still on the way") { onFine() }.padding(.top, 10)
                Btn("I need help", kind: .danger) { onNeedHelp() }
            }.padding(20).frame(maxWidth: .infinity, alignment: .leading).background(C.surface)
        }
    }
}
#endif
