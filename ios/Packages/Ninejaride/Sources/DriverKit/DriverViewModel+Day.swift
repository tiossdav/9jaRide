import Foundation
import NinejaCore

extension DriverViewModel {
    /// Shows one calendar day (Nigeria time) on the Daily earnings screen: the server works the figures out for that day alone.
    public func showEarningsDay(_ day: Date) {
        let d = nigeriaCalendar.startOfDay(for: day)
        earningsDay = d; dayEarnings = nil; dayFailed = false
        let key = Self.dayKey(d)
        Task {
            do {
                let r = try await api.dayEarnings(date: key)
                if earningsDay == d { dayEarnings = r } // an answer for a day the driver has already left is ignored
            } catch { if earningsDay == d { dayFailed = true } }
        }
    }

    static func dayKey(_ d: Date) -> String {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = nigeriaTime; f.dateFormat = "yyyy-MM-dd"
        return f.string(from: d)
    }
}
