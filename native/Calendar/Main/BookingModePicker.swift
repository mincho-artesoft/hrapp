import SwiftUI

extension Notification.Name {
    static let openBookingNotification = Notification.Name("openBookingNotification")
}

enum BookingViewMode: String {
    case appointments, availability

    static let preferenceKey = "SelectedBookingViewMode"
}

/// Both choices open the bookings workspace, which retains its own saved section.
struct CalendarViewMenuSelection: DynamicProperty {
    @AppStorage(BookingViewMode.preferenceKey) private var bookingMode: BookingViewMode = .appointments

    func value(for tab: Int) -> Int {
        tab == CalendarHeaderMode.bookings.rawValue && bookingMode == .availability
            ? CalendarHeaderMode.bookingCalendars.rawValue : tab
    }

    @MainActor func select(_ choice: Int, open: (Int) -> Void) {
        switch CalendarHeaderMode(rawValue: choice) {
        case .bookings: bookingMode = .appointments
        case .bookingCalendars:
            if BookingHostAccess.allowed == false {
                BookingHostAccess.showSubscriptions()
                return
            }
            bookingMode = .availability
        default: open(choice); return
        }
        open(CalendarHeaderMode.bookings.rawValue)
    }
}
