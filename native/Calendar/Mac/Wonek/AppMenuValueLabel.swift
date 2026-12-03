#if os(macOS)
import SwiftUI

/// A borderless AppKit menu lays out its own, smaller title. The button style
/// lets SwiftUI draw the same value and trailing chevrons as the iOS editor.
struct CalendarEditorValueMenu<Options: View>: View {
    let title: LocalizedStringKey
    let value: Text
    @ViewBuilder let options: () -> Options

    var body: some View {
        Menu(content: options) {
            CalendarEventEditorMenuValue(text: value)
                .font(CalendarTypography.body)
                .frame(minHeight: 30)
                .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .accessibilityLabel(Text(title))
        .accessibilityValue(value)
    }
}
#endif
