#if os(iOS)
import UIKit

/// Install once per editing window, including sheets and additional iPad scenes.
@MainActor
final class AppEditingDismissal: NSObject {
    static let shared = AppEditingDismissal()

    private override init() {
        super.init()
        for name in [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(began(_:)), name: name, object: nil)
        }
    }

    @objc private func began(_ notification: Notification) {
        guard let editor = notification.object as? UIView, let window = editor.window else { return }
        if let tap = window.gestureRecognizers?.compactMap({ $0 as? OutsideEditingTap }).first {
            tap.editor = editor
        } else {
            window.addGestureRecognizer(OutsideEditingTap(editor: editor))
        }
    }
}

@MainActor
private final class OutsideEditingTap: UITapGestureRecognizer, UIGestureRecognizerDelegate {
    weak var editor: UIView?
    private weak var originalEditor: UIView?

    init(editor: UIView) {
        self.editor = editor
        super.init(target: nil, action: nil)
        addTarget(self, action: #selector(dismissEditor))
        delegate = self
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let editor, editor.isFirstResponder, editor.window === view else { return false }
        var target = touch.view
        while let current = target {
            if current === editor || current is UITextField || current is UISearchBar ||
                (current as? UITextView)?.isEditable == true { return false }
            target = current.superview
        }
        originalEditor = editor
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    @objc private func dismissEditor() {
        // A row or button may have focused another input during this tap.
        guard let originalEditor, originalEditor === editor, originalEditor.isFirstResponder else { return }
        originalEditor.resignFirstResponder()
    }
}
#elseif os(macOS)
import AppKit

@MainActor
enum AppEditingDismissal {
    static let monitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { event in
        if !event.modifierFlags.contains(.control), let window = event.window {
            let point = event.locationInWindow
            MainActor.assumeIsolated { dismissIfOutside(window: window, point: point) }
        }
        return event
    }

    static func dismissIfOutside(window: NSWindow, point: NSPoint) {
        guard let editor = window.firstResponder as? NSTextView, editor.isEditable,
              let content = window.contentView else { return }
        // hitTest expects coordinates in the receiver's superview.
        var target = content.hitTest(content.superview?.convert(point, from: nil) ?? point)
        guard target != nil else { return }
        while let view = target {
            if view === editor || (view as? NSTextField)?.isEditable == true ||
                (view as? NSTextView)?.isEditable == true { return }
            target = view.superview
        }
        window.makeFirstResponder(nil)
    }
}
#endif
