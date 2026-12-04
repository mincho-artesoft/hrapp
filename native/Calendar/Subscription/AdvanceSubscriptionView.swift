import SwiftUI

// MARK: - Advance Subscription View
struct AdvanceSubscriptionView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(LocalizedStringKey("Advanced Plan"))
                .font(CalendarTypography.title.bold())

            VStack(alignment: .leading, spacing: 8) {
                FeatureRow(feature: "All Base Plan features")
                FeatureRow(feature: "Ads Free")
                FeatureRow(feature: "Create booking calendar")
            }

            Spacer()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
    }
}
