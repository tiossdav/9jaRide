import Foundation
import NinejaCore

extension DriverViewModel {
    /// Shows one calendar day (Nigeria time) on the Daily earnings screen: the server works the figures out for that day alone.
    public func showEarningsDay(_ day: Date) {
        let d = nigeriaCalendar.startOfDay(for: day)
        earningsDay = d; dayEarnings = nil
        let key = Self.dayKey(d)
        Task { [weak self] in
            guard let self else { return }
            // asked again by itself until it arrives, while the driver is still on that day; an answer for a day they have left is ignored
            let r = await loadUntilDone(wanted: { [weak self] in self?.earningsDay == d && self?.shown == true }, { try await self.api.dayEarnings(date: key) })
            if let r, self.earningsDay == d { self.dayEarnings = r }
        }
    }

    static func dayKey(_ d: Date) -> String {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = nigeriaTime; f.dateFormat = "yyyy-MM-dd"
        return f.string(from: d)
    }
}
