import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

/// Settings. For now: Destination Mode, where a driver picks a place and is offered only the rides going there ("Preferred Route"), twice a day.
struct SettingsScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let mode = vm.destinationMode
        let on = mode.active != nil
        let spent = mode.usesLeft == 0 && !on
        ScreenPage {
            VStack(alignment: .leading, spacing: 16) {
                ScreenHeader("Settings", onBack: { vm.pop() })
                VStack(alignment: .leading, spacing: 16) {
                    CardBox {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(spacing: 12) {
                                RoundIconTile(Ic.route, tint: on ? .white : C.greenAccent, bg: on ? C.greenAccent : C.greenTint, size: 44, iconSize: 22)
                                VStack(alignment: .leading, spacing: 1) {
                                    Txt("Destination Mode", 16, 800)
                                    Txt(on ? "On" : "Off", 12.5, 600, color: on ? C.greenAccent : C.muted)
                                }
                            }
                            Txt("Going somewhere? Choose a place and you will be offered only orders whose drop-off is there. Pickups stay near you.", 13, 500, color: C.muted)
                            if let a = mode.active {
                                HStack(spacing: 10) {
                                    Icon24(Ic.pin, C.orange, 20)
                                    Txt(a.label, 14, 700, maxLines: 2)
                                }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.bg, in: RoundedRectangle(cornerRadius: 14))
                            }
                            Btn(on ? "Turn off Preferred Route" : "Preferred Route", kind: on ? .outline : .primary, enabled: on || !spent) { vm.preferredRouteTapped() }
                            Txt(spent ? "Preferred Route used \(mode.limit) of \(mode.limit) today. Back tomorrow." : on ? "It ends when you go offline." : "\(mode.usesLeft) of \(mode.limit) uses left today.", 12.5, 500, color: spent ? C.redText : C.muted)
                        }
                    }
                }.padding(.horizontal, 20)
                Spacer(minLength: 0)
            }
        }
        .task { vm.loadDestinationMode() }
        .fullScreenCover(isPresented: $vm.routePicking) {
            DestinationPicker(current: nil, near: vm.devicePoint, error: vm.routeError, title: "Preferred Route", currentPrefix: "", placeholder: "Search for a place",
                              onPick: { p in vm.choosePreferredRoute(p) }, onClose: { vm.routePicking = false })
        }
    }
}
