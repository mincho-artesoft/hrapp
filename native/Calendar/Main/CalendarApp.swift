import ActivityKit
import BackgroundTasks
import EventKit
import SwiftUI
import SwiftData
import UIKit
import CoreLocation
import GoogleMobileAds
import WidgetKit
@preconcurrency import WeatherKit

@main
struct CalendarApp: App {

    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    @StateObject private var appPreferences = AppPreferences.shared

    @AppStorage("subscriptionStatus")
    private var storedSubscriptionStatusRaw: String = SubscriptionCategory.base.rawValue

    /// ✅ Persist-ва се между стартиранията. Първия път е false.
    @AppStorage("hasLaunchedBefore")
    private var hasLaunchedBefore: Bool = false

    @Environment(\.scenePhase) private var scenePhase

    @State private var hasRefreshedWidgetThisSession = false
    @State private var widgetRefreshTask: Task<Void, Never>?
    @State private var pendingSharedEvent: SharedEventImportPayload?
    @State private var pendingSharedCalendar: SharedCalendarInvitationPayload?
    @State private var pendingWebAuthChallenge: WebAuthChallengePayload?

    private let liveActivityRefreshInterval: UInt64 = 5 * 60 * 1_000_000_000

    // Това е вашият WeatherKit ViewModel
    @StateObject private var weatherVM = WeatherKitViewModel.shared

    // ВАЖНО: LocationManager тук се използва само за стартиране на сървисите,
    // но НЕ трябва да обновява времето директно от този файл.
    @StateObject private var locationManager = LocationManager()

    init() {
        #if DEBUG
        // Must run before RootView.init, which reads the persisted tab.
        MainActor.assumeIsolated {
            ScreenshotMode.applyIfNeeded()

            if ProcessInfo.processInfo.environment["CLOUD_CALENDARS_STORAGE_SELF_TEST"] == "1" {
                let succeeded = CalendarFeedSession.runStorageSelfTest()
                UserDefaults.standard.set(
                    succeeded,
                    forKey: "CloudCalendarsStorageSelfTestSucceeded"
                )
                print("📁 [CloudAccount] Protected storage self-test=\(succeeded)")
            }
        }

        // Xcode's App Clip local experience supplies this value. Supporting it
        // in the full app as well makes the handoff screen testable locally.
        if let rawURL = ProcessInfo.processInfo.environment["_XCAppClipURL"],
           let url = URL(string: rawURL) {
            if let webAuth = WebAuthChallengePayload(url: url) {
                _pendingWebAuthChallenge = State(initialValue: webAuth)
            } else if let calendar = SharedCalendarInvitationPayload(url: url) {
                _pendingSharedCalendar = State(initialValue: calendar)
            } else if let payload = SharedEventImportPayload(url: url) {
                _pendingSharedEvent = State(initialValue: payload)
            }
        }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            Group {
                #if DEBUG
                if PhysicalSharingAudit.requested {
                    PhysicalSharingAuditView()
                } else if LocalSharingE2ETest.requested {
                    LocalSharingE2ETestView()
                } else if ScreenshotSharingCaptureView.isRequested {
                    ScreenshotSharingCaptureView()
                } else if EventSurfaceFullScreen.destination != nil {
                    EventSurfaceFullScreen()
                } else if EventSurfaceSnapshotSupport.requested {
                    EventSurfaceSnapshots()
                } else if SimulatorCalendarTestSeeder.isRequested {
                    SimulatorCalendarTestSeedView()
                } else if UserDefaults.standard.bool(forKey: "EventEditorReferencePreview") {
                    AppLocalEventReferencePreview()
                } else {
                    RootView()
                }
                #else
                RootView()
                #endif
            }
                .calendarWindowLayout()
                .tint(.appBlue)
                .preferredColorScheme(appPreferences.theme.preferredColorScheme)
                .onAppear {
                    #if DEBUG
                    guard !PhysicalSharingAudit.requested, !LocalSharingE2ETest.requested,
                          EventSurfaceFullScreen.destination == nil,
                          EventSurfaceFullScreen.appScreen == nil,
                          !EventSurfaceSnapshotSupport.requested,
                          !UserDefaults.standard.bool(forKey: "EventEditorReferencePreview"),
                          !SimulatorCalendarTestSeeder.isRequested
                    else { return }
                    #endif
                    EventNotificationManager.shared.configure()
                    EventNotificationManager.shared.requestAuthorizationOnLaunch()
                    InvitationPushRegistration.shared.start()

                    // Логика за реклами
                    if SubscriptionManager.shared.subscriptionStatus == .base {
                        let shouldShowColdStartAd = hasLaunchedBefore
                        if !hasLaunchedBefore {
                            hasLaunchedBefore = true
                        }
                        Task { @MainActor in
                            let startedAt = Date()
                            await ConsentManager.shared.gatherConsentIfNeeded()
                            guard ConsentManager.shared.canRequestAds else { return }

                            await AppOpenAdManager.shared.loadAd()
                            InterstitialAdManager.shared.loadAd()

                            guard shouldShowColdStartAd else { return }
                            let remaining = 1.5 - Date().timeIntervalSince(startedAt)
                            if remaining > 0 {
                                try? await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000))
                            }
                            guard pendingSharedEvent == nil, pendingWebAuthChallenge == nil else { return }
                            AppOpenAdManager.shared.showAdIfAvailable()
                        }
                    }

                    print("👀 onAppear — абонаментен панел: \(storedSubscriptionStatusRaw)")

                    if pendingSharedEvent == nil {
                        pendingSharedEvent = SharedEventImportHandoffStore.takePendingPayload()
                    }

                    #if DEBUG
                    if ScreenshotMode.isActive,
                       UserDefaults.standard.bool(forKey: "ScreenshotLiveActivity") {
                        Task { @MainActor in
                            CalendarLiveActivityManager.shared.stop()
                            try? await Task.sleep(for: .seconds(1))
                            CalendarLiveActivityManager.shared.start()
                            try? await Task.sleep(for: .seconds(2))
                            UNUserNotificationCenter.current().removeAllDeliveredNotifications()
                            UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
                        }
                    }
                    ScreenshotMode.stageCancelledInvite()
                    if let staged = ScreenshotMode.stagedInvite() {
                        pendingSharedEvent = staged
                        ScreenshotMode.markReady()
                    }
                    #endif
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    guard let url = activity.webpageURL else { return }
                    if let booking = BookingEmailLink(url: url) { booking.open(); return }
                    if let webAuth = WebAuthChallengePayload(url: url) {
                        pendingWebAuthChallenge = webAuth
                        return
                    }
                    if let calendar = SharedCalendarInvitationPayload(url: url) {
                        pendingSharedCalendar = calendar
                        return
                    }
                    Task {
                        guard let payload = await SharedEventImportPayload.resolve(url: url) else { return }
                        SharedEventImportHandoffStore.clearPendingPayload()
                        pendingSharedEvent = payload
                    }
                }
                .onOpenURL { url in
                    if let booking = BookingEmailLink(url: url) { booking.open(); return }
                    if let webAuth = WebAuthChallengePayload(url: url) {
                        pendingWebAuthChallenge = webAuth
                        return
                    }
                    if let calendar = SharedCalendarInvitationPayload(url: url) {
                        pendingSharedCalendar = calendar
                        return
                    }
                    Task {
                        guard let payload = await SharedEventImportPayload.resolve(url: url) else { return }
                        SharedEventImportHandoffStore.clearPendingPayload()
                        pendingSharedEvent = payload
                    }
                }
                .appSheet(item: $pendingSharedEvent) { payload in
                    SharedEventImportView(payload: payload)
                }
                .appSheet(item: $pendingSharedCalendar) { payload in
                    SharedCalendarInvitationView(payload: payload)
                }
                .appSheet(item: $pendingWebAuthChallenge) { challenge in
                    WebStudioAuthSheetView(initialChallenge: challenge)
                }
                // URL-driven invitation/auth sheets must use the same language
                // and formatting preferences as the calendar underneath.
                .environment(\.locale, appPreferences.presentationLocale)
                .environment(\.calendar, appPreferences.presentationCalendar)
                .environment(\.layoutDirection, appPreferences.layoutDirection)
        }
        .backgroundTask(.appRefresh(CalendarLiveActivityBackgroundRefreshTask.identifier)) {
            await CalendarLiveActivityBackgroundRefreshTask.run()
        }
        .onChange(of: storedSubscriptionStatusRaw) { _, _ in
            ConsentManager.shared.discardFullScreenAds()
            if SubscriptionManager.shared.subscriptionStatus == .base {
                Task { await ConsentManager.shared.gatherConsentIfNeeded() }
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            #if DEBUG
            guard !PhysicalSharingAudit.requested, !LocalSharingE2ETest.requested,
                  EventSurfaceFullScreen.destination == nil,
                  EventSurfaceFullScreen.appScreen == nil,
                  !EventSurfaceSnapshotSupport.requested,
                  !UserDefaults.standard.bool(forKey: "EventEditorReferencePreview"),
                  !SimulatorCalendarTestSeeder.isRequested
            else { return }
            #endif
            switch newPhase {
            case .active:
                print("App is active.")
                InvitationPushRegistration.shared.start()

                // Uses the same 20-second foreground cadence as the Google and
                // Microsoft sync loops. It pushes organiser edits and pulls
                // updated invite feeds, with an immediate pass on activation.
                SharedEventSyncManager.start()

                // Keep checking e-mail invitations while the app is visible.
                // The manager persists seen IDs, so each invitation can show
                // at most one local foreground notification.
                PendingEventInvitationManager.shared.startForegroundPolling()


                // ПРОВЕРКА ЗА РЕКЛАМИ
                if SubscriptionManager.shared.subscriptionStatus == .base {
                    let shouldShowForegroundAd = hasLaunchedBefore
                    if !hasLaunchedBefore {
                        hasLaunchedBefore = true
                    }
                    Task { @MainActor in
                        await ConsentManager.shared.gatherConsentIfNeeded()
                        guard ConsentManager.shared.canRequestAds else { return }
                        await AppOpenAdManager.shared.loadAd()
                        InterstitialAdManager.shared.loadAd()

                        guard shouldShowForegroundAd else { return }
                        try? await Task.sleep(for: .milliseconds(600))
                        guard pendingSharedEvent == nil else { return }
                        AppOpenAdManager.shared.showAdIfAvailable()
                    }
                }

                // Останалите процеси
                ReviewManager.appLaunched()
                CalendarViewModel.shared.startGoogleCalendarSync()
                CalendarViewModel.shared.startMicrosoftCalendarSync()

                setupGlobalState()
                EventNotificationManager.shared.refreshAuthorizationStatus()
                EventNotificationManager.shared.rescheduleUpcomingEventNotifications()
                Task {
                    await WeatherAlertNotificationManager.shared.checkForNewGPSAlerts(
                        force: true,
                        reason: "app-active"
                    )
                }
                refreshCalendarWidgetIfNeeded()
                CalendarLiveActivityManager.shared.update()
                startPeriodicCalendarWidgetRefresh()

            case .background:
                print("App in background.")
                CalendarLiveActivityManager.shared.update()
                CalendarLiveActivityBackgroundRefreshTask.schedule()
                CalendarViewModel.shared.stopGoogleCalendarSync()
                CalendarViewModel.shared.stopMicrosoftCalendarSync()
                SharedEventSyncManager.stop()
                PendingEventInvitationManager.shared.stopForegroundPolling()
                stopPeriodicCalendarWidgetRefresh()

            case .inactive:
                print("App is inactive.")

            @unknown default:
                break
            }
        }
    }

    // MARK: - Helper Methods

    private func setupGlobalState() {
        let locale = Locale.current
        let calendar = Calendar.current

        if let regionCode = locale.region?.identifier {
            GlobalState.region = regionCode
        }

        GlobalState.calendar = String(describing: calendar.identifier)

        // `GlobalState.firstWeekday` is owned by `applyFormattingPreferences()`
        // below, the same way `dateFormat` and `timeFormat` are. Assigning it
        // from `Calendar.current` here reverted the user's choice on every
        // return to the foreground; the `.system` case still re-resolves
        // against the device because this runs on each `.active` transition.
        appPreferences.applyFormattingPreferences()

        let nf = NumberFormatter()
        nf.locale = locale
        nf.numberStyle = .decimal
        let num = 1234567.89 as NSNumber
        GlobalState.numberFormat = nf.string(from: num) ?? ""

        CalendarWidgetStore.saveGlobalStateSnapshot(reload: false)
    }

    private func refreshCalendarWidgetIfNeeded() {
        guard !hasRefreshedWidgetThisSession else { return }
        hasRefreshedWidgetThisSession = true

        Task { @MainActor in
            await refreshCalendarWidgetIfInstalled()
        }
    }

    private func startPeriodicCalendarWidgetRefresh() {
        widgetRefreshTask?.cancel()
        widgetRefreshTask = Task { @MainActor in
            await refreshCalendarSurfaces()

            while !Task.isCancelled {
                do {
                    try await Task.sleep(nanoseconds: liveActivityRefreshInterval)
                } catch {
                    return
                }

                await refreshCalendarSurfaces()
            }
        }
    }

    private func stopPeriodicCalendarWidgetRefresh() {
        widgetRefreshTask?.cancel()
        widgetRefreshTask = nil
    }

    @MainActor
    private func refreshCalendarWidgetIfInstalled() async {
        await refreshCalendarSurfaces()
    }

    @MainActor
    private func refreshCalendarSurfaces() async {
        let hasInstalledCalendarWidget = await CalendarWidgetStore.hasInstalledCalendarWidget()

        if hasInstalledCalendarWidget {
            CalendarWidgetStore.saveWeatherSnapshot(
                symbol: weatherVM.currentSymbol,
                condition: weatherVM.currentConditionLocalizationKey.isEmpty
                    ? weatherVM.currentCondition
                    : weatherVM.currentConditionLocalizationKey,
                temperature: weatherVM.currentTemp,
                windDirectionDegrees: weatherVM.currentWindDirection?.degrees,
                windDirectionText: weatherVM.windDirectionAbbreviation(for: weatherVM.currentWindDirection),
                windSpeed: weatherVM.currentWindSpeed,
                pressure: weatherVM.currentPressure,
                uvIndex: weatherVM.currentUVIndex
            )
        }

        CalendarWidgetStore.saveUpcomingEventsSnapshot()
        CalendarLiveActivityManager.shared.update(refreshSnapshot: false)
    }
}

@MainActor
private enum CalendarLiveActivityBackgroundRefreshTask {
    static let identifier = "com.deksan.calendarasd.refresh"
    private static let refreshInterval: TimeInterval = 5 * 60
    private static var schedulingUnavailable = false

    static func schedule() {
        guard !schedulingUnavailable else { return }

        guard UIApplication.shared.backgroundRefreshStatus == .available else {
            schedulingUnavailable = true
            print("Calendar Live Activity refresh was not scheduled because Background App Refresh is unavailable.")
            return
        }

        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: refreshInterval)

        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            let nsError = error as NSError
            if nsError.domain == BGTaskScheduler.errorDomain,
               nsError.code == BGTaskScheduler.Error.Code.unavailable.rawValue {
                schedulingUnavailable = true
            }
            print("Could not schedule Calendar Live Activity refresh: \(error.localizedDescription)")
        }
    }

    static func run() async {
        schedule()

        // Weather warning notifications intentionally use only the last real
        // GPS coordinate, never a selected or saved weather region.
        await WeatherAlertNotificationManager.shared.checkForNewGPSAlerts(
            reason: "background-refresh"
        )

        let eventStore = EKEventStore()
        let selectedCalendarIDs = CalendarWidgetStore.selectedCalendarIDs(for: eventStore)
        let snapshots = CalendarWidgetStore.makeUpcomingEventSnapshots(
            from: eventStore,
            selectedCalendarIDs: selectedCalendarIDs
        )

        CalendarWidgetStore.saveUpcomingEventSnapshots(snapshots)

        let state = CalendarLiveActivityManager.makeContentState(from: snapshots)
        let content = ActivityContent(
            state: state,
            staleDate: CalendarLiveActivityManager.staleDate(for: state)
        )

        for activity in Activity<CalendarLiveActivityAttributes>.activities {
            await activity.update(content)
        }
    }

    private static var canReadCalendar: Bool {
        let status = EKEventStore.authorizationStatus(for: .event)

        if #available(iOS 17.0, *) {
            return status == .fullAccess
        } else {
            return status == .authorized
        }
    }
}
