import Foundation
import NinejaCore

extension DriverViewModel {
    public func loadHeading() {
        Task { [weak self] in
            guard let self, let s = try? await self.api.headingState() else { return }
            self.heading = s
        }
    }

    /// A tap on one of the two places: switch it on or off, or choose the place first when none is saved.
    public func tapHeading(_ kind: HeadingKind) {
        if heading.spot(kind) == nil { headingError = nil; headingPicking = kind } else { setHeading(heading.active == kind ? nil : kind) }
    }

    public func changeHeadingPlace(_ kind: HeadingKind) { headingError = nil; headingPicking = kind }

    public func setHeading(_ kind: HeadingKind?) {
        Task { [weak self] in
            guard let self else { return }
            do { self.heading = try await self.api.setHeadingActive(kind) }
            catch let e as ApiException { self.say("Could not change this", e.message) }
            catch { self.say("Could not change this", "Please check your connection and try again.") }
        }
    }

    /// The driver chose a place for one of the two: it is saved and switched on, since choosing it means they want orders there.
    public func saveHeading(_ kind: HeadingKind, _ place: Place) async {
        headingError = nil
        do {
            _ = try await api.saveHeading(kind, place)
            heading = try await api.setHeadingActive(kind)
            headingPicking = nil
        } catch let e as ApiException {
            headingError = e.message.isEmpty ? "We could not save that place. Please try again." : e.message
        } catch {
            headingError = "We could not save that place. Please try again."
        }
    }

    public func removeHeading(_ kind: HeadingKind) {
        Task { [weak self] in
            guard let self else { return }
            if let s = try? await self.api.removeHeading(kind) { self.heading = s }
        }
    }
}
