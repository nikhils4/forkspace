import SwiftUI
import UIKit

/// A typing box that is a real UITextView we own, in place of SwiftUI's vertical TextField.
/// The TextField keeps its own copy of the words, so after a send it could keep showing them, and
/// dictation or the keyboard could write them back seconds later. Here, sending closes the keyboard and
/// puts a brand new text view in the box. Only the view being typed in can receive words, so whatever
/// dictation or a spelling fix still has to say goes to the old view, which is gone. Nothing can reach
/// the new one until you tap it.
struct Composer: UIViewRepresentable {
    @Binding var text: String
    @Binding var focused: Bool
    var placeholder: String
    var style: Font.TextStyle = .body
    var maxLines: Int = 6

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> ComposerHost {
        let host = ComposerHost()
        let c = context.coordinator
        host.put(makeText(c))
        host.shown = { [weak host] in
            DispatchQueue.main.async { if c.parent.focused, let v = host?.text, !v.isFirstResponder { v.becomeFirstResponder() } }
        }
        #if DEBUG
        Self.test(host)
        #endif
        return host
    }

    fileprivate func makeText(_ c: Coordinator) -> ComposerText {
        let v = ComposerText()
        v.delegate = c
        v.backgroundColor = .clear
        v.textContainerInset = .zero
        v.textContainer.lineFragmentPadding = 0
        v.isScrollEnabled = false
        v.font = Look.shared.uiFont(style)
        v.textColor = UIColor(Color.fsText)
        v.tintColor = UIColor(Color.fsAccent)
        v.adjustsFontForContentSizeCategory = true
        v.accessibilityLabel = placeholder
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        v.text = text
        return v
    }

    static let testSend = Notification.Name("fs.composer.testSend")

    #if DEBUG
    /// `-typesend "words"`: type into the box, send, then write the words again the way dictation does
    /// when it finishes late: into the view it was typing in. The box must stay empty.
    private static func test(_ host: ComposerHost) {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "-typesend"), i + 1 < args.count else { return }
        let words = args[i + 1]
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            let old = host.text!
            old.becomeFirstResponder()
            for ch in words { old.insertText(String(ch)) }
            print("FSTEST typed=[\(old.text ?? "")]")
            if args.contains("-typehold") { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                NotificationCenter.default.post(name: testSend, object: nil)
                for wait in [0.0, 0.05, 0.3, 1, 3, 8] {
                    DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
                        old.insertText(words)
                        old.setMarkedText(words, selectedRange: NSRange(location: 0, length: 0))
                        print("FSTEST late\(wait)=[\(host.text.text ?? "")] swapped=\(host.text !== old) typing=\(host.text.isFirstResponder)")
                    }
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 9) {
                    host.text.becomeFirstResponder()
                    for ch in words { host.text.insertText(String(ch)) }
                    print("FSTEST again=[\(host.text.text ?? "")]")
                }
            }
        }
    }
    #endif

    func updateUIView(_ host: ComposerHost, context: Context) {
        let c = context.coordinator
        c.parent = self
        if text.isEmpty, !host.text.text.isEmpty {
            // Sent: the old view goes, with the keyboard and anything it still wants to write.
            let old = host.text!
            old.delegate = nil
            old.text = ""
            host.swap(for: makeText(c))
            DispatchQueue.main.async {
                // Not during the update: moving the keyboard there never finishes.
                old.resignFirstResponder()
                old.removeFromSuperview()
                if c.parent.focused { c.parent.focused = false }
            }
            return
        }
        let v = host.text!
        let f = Look.shared.uiFont(style)
        if v.font != f { v.font = f }
        if v.accessibilityLabel != placeholder { v.accessibilityLabel = placeholder }
        if v.text != text {
            // New words from outside: a saved draft, a quote, a message to edit.
            if v.markedTextRange != nil { v.unmarkText() }
            v.text = text
            v.selectedRange = NSRange(location: (text as NSString).length, length: 0)
            v.invalidateIntrinsicContentSize()
        }
        if focused, !v.isFirstResponder, v.window != nil {
            DispatchQueue.main.async { v.becomeFirstResponder() }
        } else if !focused, v.isFirstResponder {
            // Asked again a moment later: a box that was just tapped reports its focus a beat late.
            DispatchQueue.main.async { if !c.parent.focused { v.resignFirstResponder() } }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView host: ComposerHost, context: Context) -> CGSize? {
        let v = host.text!
        let width = proposal.width ?? 280
        let line = (v.font ?? Look.shared.uiFont(style)).lineHeight
        let fit = v.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let most = ceil(line * CGFloat(maxLines))
        let scroll = fit > most + 1
        if v.isScrollEnabled != scroll {
            v.isScrollEnabled = scroll
            if scroll { DispatchQueue.main.async { v.scrollRangeToVisible(v.selectedRange) } }
        }
        return CGSize(width: width, height: max(ceil(line), min(ceil(fit), most)))
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: Composer
        init(_ p: Composer) { parent = p }

        func textViewDidChange(_ v: UITextView) {
            if parent.text != v.text { parent.text = v.text }
            v.invalidateIntrinsicContentSize()
        }

        func textViewDidBeginEditing(_ v: UITextView) {
            if !parent.focused { DispatchQueue.main.async { self.parent.focused = true } }
        }

        func textViewDidEndEditing(_ v: UITextView) {
            if parent.focused { DispatchQueue.main.async { self.parent.focused = false } }
        }
    }
}

/// Holds the box's text view, so a new one can take its place.
final class ComposerHost: UIView {
    private(set) var text: ComposerText!
    /// On screen: a box that should have the keyboard from the start (a sheet opening) can take it now.
    var shown: (() -> Void)?

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { shown?() }
    }

    func put(_ v: ComposerText) {
        v.frame = bounds
        v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(v)
        text = v
    }

    /// The old view stays underneath, unseen, until the keyboard has left it.
    func swap(for v: ComposerText) {
        text.isHidden = true
        put(v)
    }
}

final class ComposerText: UITextView {}

/// The placeholder, drawn under the box while it's empty.
struct ComposerField: View {
    @Binding var text: String
    @Binding var focused: Bool
    var placeholder: String
    var style: Font.TextStyle = .body
    var maxLines: Int = 6

    var body: some View {
        Composer(text: $text, focused: $focused, placeholder: placeholder, style: style, maxLines: maxLines)
            .background(alignment: .topLeading) {
                if text.isEmpty {
                    Text(placeholder)
                        .font(.fs(style))
                        .foregroundStyle(Color.fsDim)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }
}
