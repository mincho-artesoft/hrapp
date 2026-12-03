import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

struct DialogAction {
    let label: Text
    let role: ButtonRole?
    let perform: () -> Void

    init(_ key: LocalizedStringKey, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(label: Text(key), role: role, perform: action)
    }

    init(label: Text, role: ButtonRole? = nil, perform: @escaping () -> Void = {}) {
        self.label = label
        self.role = role
        self.perform = perform
    }
}

@resultBuilder enum DialogActions {
    static func buildExpression(_ action: DialogAction) -> [DialogAction] { [action] }
    static func buildExpression(_ actions: [DialogAction]) -> [DialogAction] { actions }
    static func buildBlock(_ parts: [DialogAction]...) -> [DialogAction] { parts.flatMap { $0 } }
    static func buildEither(first: [DialogAction]) -> [DialogAction] { first }
    static func buildEither(second: [DialogAction]) -> [DialogAction] { second }
}

struct AppDialog {
    let title: Text?
    let message: Text?
    let actions: [DialogAction]

    init(title: Text?, message: Text? = nil, @DialogActions actions: () -> [DialogAction]) {
        self.title = title
        self.message = message
        self.actions = actions()
    }
}

extension View {
    func appDialog(_ title: Text, isPresented: Binding<Bool>,
                   @DialogActions actions: () -> [DialogAction], message: () -> Text? = { nil }) -> some View {
        background(DialogAnchor(dialog: isPresented.wrappedValue ? AppDialog(title: title, message: message(), actions: actions) : nil,
                                close: { isPresented.wrappedValue = false }).frame(width: 0, height: 0))
    }

    func appDialog<Item>(_ title: Text, isPresented: Binding<Bool>, presenting item: Item?,
                         @DialogActions actions: (Item) -> [DialogAction], message: (Item) -> Text? = { _ in nil }) -> some View {
        let dialog = item.map { value in
            AppDialog(title: title, message: message(value)) { actions(value) }
        }
        return background(DialogAnchor(dialog: isPresented.wrappedValue ? dialog : nil,
                                       close: { isPresented.wrappedValue = false }).frame(width: 0, height: 0))
    }

    func appDialog<Item>(item: Binding<Item?>, content: (Item) -> AppDialog) -> some View {
        background(DialogAnchor(dialog: item.wrappedValue.map(content), close: { item.wrappedValue = nil })
            .frame(width: 0, height: 0))
    }
}

private struct DialogButtonStyle: ButtonStyle {
    let cancel: Bool
    let danger: Bool
    @ScaledMetric(relativeTo: .body) private var buttonSize: CGFloat = 16
    @Environment(\.colorScheme) private var scheme
    func makeBody(configuration: Configuration) -> some View {
        let blue = Color(red: 0.11, green: 0.36, blue: 0.85)
        let red = Color(red: 0.77, green: 0.16, blue: 0.2)
        configuration.label
            .font(.system(size: buttonSize, weight: .semibold))
            .foregroundStyle(cancel ? Color.primary : .white)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(cancel ? Color.primary.opacity(scheme == .dark ? 0.10 : 0.06) : danger ? red : blue,
                        in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.72 : 1)
    }
}

private struct DialogCard: View {
    let dialog: AppDialog
    let select: (DialogAction) -> Void
    @Environment(\.colorScheme) private var scheme
    @AccessibilityFocusState private var readingTitle: Bool
    @ScaledMetric(relativeTo: .headline) private var titleSize: CGFloat = 20
    @ScaledMetric(relativeTo: .body) private var messageSize: CGFloat = 15

    private var cancel: DialogAction? {
        dialog.actions.first { $0.role == .cancel } ?? (dialog.actions.count == 1 ? dialog.actions.first : nil)
    }
    private func dismiss() {
        if let cancel, cancel.role != .destructive { select(cancel) }
    }
    private var contents: some View {
        VStack(spacing: 0) {
            if let title = dialog.title {
                title.font(.system(size: titleSize, weight: .bold))
                    .accessibilityAddTraits(.isHeader).accessibilityFocused($readingTitle)
            }
            if let message = dialog.message {
                message.font(.system(size: messageSize))
                    .foregroundStyle(scheme == .dark ? Color(white: 0.75) : Color(white: 0.35))
                    .padding(.top, dialog.title == nil ? 0 : 8)
            }
            VStack(spacing: 8) {
                ForEach(dialog.actions.indices, id: \.self) { index in
                    let action = dialog.actions[index]
                    let isCancel = action.role == .cancel && dialog.actions.count > 1
                    Button(role: action.role, action: { select(action) }) { action.label }
                        .buttonStyle(DialogButtonStyle(cancel: isCancel, danger: action.role == .destructive))
                        .keyboardShortcut(action.role == .cancel || dialog.actions.count == 1 ? .cancelAction : nil)
                }
            }.padding(.top, 22)
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 18).padding(.top, 24).padding(.bottom, 18)
    }

    var body: some View {
        ZStack {
            Color.black.opacity(0.42).ignoresSafeArea().onTapGesture { dismiss() }.accessibilityHidden(true)
            ViewThatFits(in: .vertical) {
                contents
                ScrollView { contents }
            }
            .frame(maxWidth: 356)
            .background(scheme == .dark ? Color(white: 0.125) : .white)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .compositingGroup()
            .shadow(color: .black.opacity(0.18), radius: 24, y: 10)
            .padding(16)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { dismiss() }
        .onAppear { readingTitle = true }
    }
}

private struct DialogLayer: View {
    let dialog: AppDialog
    let select: (DialogAction) -> Void
    @ObservedObject private var preferences = AppPreferences.shared
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        DialogCard(dialog: dialog, select: select)
            .environment(\.colorScheme, preferences.theme.preferredColorScheme ?? scheme)
            .environment(\.locale, preferences.presentationLocale)
            .environment(\.calendar, preferences.presentationCalendar)
            .environment(\.layoutDirection, preferences.layoutDirection)
    }
}

// A button can be inside a scrolling row, popover or sheet. Mount its card
// in that particular window, never in a global "first" scene or the row bounds.
#if os(iOS)
private typealias AnchorView = UIView
private struct DialogAnchor: UIViewRepresentable {
    let dialog: AppDialog?
    let close: () -> Void
    func makeUIView(context: Context) -> DialogMount { DialogMount() }
    func updateUIView(_ view: DialogMount, context: Context) { view.update(dialog, close) }
    static func dismantleUIView(_ view: DialogMount, coordinator: ()) { view.removeCard() }
}
#else
private typealias AnchorView = NSView
private struct DialogAnchor: NSViewRepresentable {
    let dialog: AppDialog?
    let close: () -> Void
    func makeNSView(context: Context) -> DialogMount { DialogMount() }
    func updateNSView(_ view: DialogMount, context: Context) { view.update(dialog, close) }
    static func dismantleNSView(_ view: DialogMount, coordinator: ()) { view.removeCard() }
}
#endif

private final class DialogMount: AnchorView {
    #if os(iOS)
    private var host: UIHostingController<DialogLayer>?
    override func didMoveToWindow() { super.didMoveToWindow(); sync() }
    #else
    private var host: NSHostingView<DialogLayer>?
    private weak var previous: NSResponder?
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); sync() }
    #endif
    private var dialog: AppDialog?
    private var close: (() -> Void)?

    func update(_ dialog: AppDialog?, _ close: @escaping () -> Void) {
        self.dialog = dialog
        self.close = close
        sync()
    }

    private func sync() {
        guard let window, let dialog else { removeCard(); return }
        let layer = DialogLayer(dialog: dialog) { [weak self] action in
            guard let self, self.host != nil else { return }
            self.removeCard()
            // Some actions read the pending item from the binding.
            action.perform()
            self.close?()
        }
        if let host { host.rootView = layer; return }
        #if os(iOS)
        window.endEditing(true)
        let controller = UIHostingController(rootView: layer)
        host = controller
        controller.view.backgroundColor = .clear
        controller.view.accessibilityViewIsModal = true
        controller.view.frame = window.bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        window.addSubview(controller.view)
        #else
        guard let container = window.contentView else { return }
        previous = window.firstResponder
        let card = NSHostingView(rootView: layer)
        host = card
        card.frame = container.bounds
        card.autoresizingMask = [.width, .height]
        container.addSubview(card)
        window.makeFirstResponder(card)
        #endif
    }

    func removeCard() {
        #if os(iOS)
        host?.view.removeFromSuperview()
        #else
        host?.removeFromSuperview()
        if let previous { window?.makeFirstResponder(previous); self.previous = nil }
        #endif
        host = nil
    }
}

#if os(iOS)
// UIKit timeline and sharing flows use exactly the same SwiftUI card.
final class AppDialogController: UIViewController {
    private let heading: String?
    private let detail: String?
    private var actions = [DialogAction]()
    init(title: String?, message: String?) {
        heading = title
        detail = message
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
        modalTransitionStyle = .crossDissolve
    }
    required init?(coder: NSCoder) { nil }

    func add(_ label: String, role: ButtonRole? = nil, perform: @escaping () -> Void = {}) {
        actions.append(DialogAction(label: Text(verbatim: label), role: role, perform: perform))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let dialog = AppDialog(title: heading.map(Text.init(verbatim:)), message: detail.map(Text.init(verbatim:))) { actions }
        let child = UIHostingController(rootView: DialogLayer(dialog: dialog) { [weak self] choice in
            guard let self, !self.isBeingDismissed else { return }
            self.dismiss(animated: true, completion: choice.perform)
        })
        addChild(child)
        child.view.backgroundColor = .clear
        child.view.frame = view.bounds
        child.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(child.view)
        child.didMove(toParent: self)
    }
}
#endif
