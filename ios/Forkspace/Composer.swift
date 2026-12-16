import SwiftUI
import UIKit

/// A typing box that is a real UITextView we own, in place of SwiftUI's vertical TextField.
/// The TextField keeps its own copy of the words, so after a send it sometimes kept showing
/// them even though ours was empty, or the keyboard wrote them back a moment later. Here,
/// clearing the box puts a brand new text view in its place. Whatever still holds the old one
/// (dictation finishing seconds later, a pending spelling fix) writes into a view that's gone.
/// And if the sent words reach the new box anyway, they're refused.
struct Composer: UIViewRepresentable {
    @Binding var text: String
    @Binding var focused: Bool
    var placeholder: String
    var style: Font.TextStyle = .body
    var maxLines: Int = 6

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> ComposerHost {
        let host = ComposerHost()
        host.put(makeText(context.coordinator))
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
    /// `-typesend "words"`: type into the box the way the keyboard does, send, then have the
    /// keyboard try to write the words back (whole, and as a late spelling fix). The box must stay empty.
    private static func test(_ host: ComposerHost) {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "-typesend"), i + 1 < args.count else { return }
        let words = args[i + 1]
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            let v = host.text!
            v.becomeFirstResponder()
            for ch in words { v.insertText(String(ch)) }
            print("FSTEST typed=[\(v.text ?? "")]")
            if args.contains("-typehold") { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                NotificationCenter.default.post(name: testSend, object: nil)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { print("FSTEST afterSend=[\(host.text.text ?? "")] keyboard=\(host.text.isFirstResponder)") }
                if args.contains("-typelate") {
                    // Dictation finishing seconds later, and writing the whole message in again.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
                        v.insertText(words)
                        print("FSTEST lateOld=[\(host.text.text ?? "")] swapped=\(host.text !== v) keyboard=\(host.text.isFirstResponder)")
                        host.text.insertText(words)
                        print("FSTEST lateNew=[\(host.text.text ?? "")]")
                        for ch in "please check" { host.text.insertText(String(ch)) }
                        print("FSTEST typedSameStart=[\(host.text.text ?? "")]")
                    }
                    return
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                    let v = host.text!
                    v.insertText(words)
                    print("FSTEST echoWhole=[\(v.text ?? "")]")
                    let last = (words as NSString).range(of: " ", options: .backwards)
                    if last.location != NSNotFound, let start = v.position(from: v.beginningOfDocument, offset: last.location + 1),
                       let end = v.position(from: start, offset: (words as NSString).length - last.location - 1),
                       let r = v.textRange(from: start, to: end) {
                        v.replace(r, withText: "fixed")
                    }
                    print("FSTEST echoFix=[\(v.text ?? "")]")
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                        v.insertText("n")
                        v.insertText("e")
                        v.insertText("w")
                        print("FSTEST typedAgain=[\(v.text ?? "")]")
                    }
                }
            }
        }
    }
    #endif

    func updateUIView(_ host: ComposerHost, context: Context) {
        let c = context.coordinator
        c.parent = self
        if text.isEmpty, !host.text.text.isEmpty {
            let old = host.text!
            c.sent(old.text)
            c.clear(old)
            // Not now: moving the keyboard during a SwiftUI update never finishes.
            DispatchQueue.main.async {
                if host.text === old, old.text.isEmpty { host.put(makeText(c)) }
            }
        }
        let v = host.text!
        let f = Look.shared.uiFont(style)
        if v.font != f { v.font = f }
        if v.accessibilityLabel != placeholder { v.accessibilityLabel = placeholder }
        if v.text != text {
            c.put(v, text)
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
        /// The words just sent, for a while after.
        private var gone: (text: String, at: Date)?
        /// How long the box was before this change, to tell words arriving at once from typing.
        private var was = 0
        init(_ p: Composer) { parent = p }

        func sent(_ t: String) { gone = (t, Date()); was = 0 }

        /// Empty the box again, after sent words came back, and tell the keyboard so it forgets them.
        func clear(_ v: UITextView) {
            was = 0
            if v.markedTextRange != nil { v.unmarkText() }
            v.inputDelegate?.selectionWillChange(v)
            v.inputDelegate?.textWillChange(v)
            v.text = ""
            v.inputDelegate?.textDidChange(v)
            v.inputDelegate?.selectionDidChange(v)
            v.invalidateIntrinsicContentSize()
        }

        /// New words from outside (a saved draft, a quote, words put back after a failed send).
        func put(_ v: UITextView, _ t: String) {
            gone = nil
            if v.markedTextRange != nil { v.unmarkText() }
            v.inputDelegate?.textWillChange(v)
            v.text = t
            was = (t as NSString).length
            v.inputDelegate?.textDidChange(v)
            v.selectedRange = NSRange(location: (t as NSString).length, length: 0)
            v.invalidateIntrinsicContentSize()
        }

        private func sentWithin(_ seconds: TimeInterval) -> String? {
            guard let g = gone, Date().timeIntervalSince(g.at) < seconds else { return nil }
            return g.text
        }
        private var fresh: String? { sentWithin(1.5) }

        func textView(_ v: UITextView, shouldChangeTextIn range: NSRange, replacementText r: String) -> Bool {
            guard let old = fresh, v.text.isEmpty else { return true }
            // The keyboard fixing a word that is no longer there, or putting the sent words back.
            // You typing starts with one letter on an empty box, which still goes through.
            if (v as? ComposerText)?.pasting == true { return true }
            if range.length > 0 || Composer.echo(r, of: old) { return false }
            return true
        }

        func textViewDidChange(_ v: UITextView) {
            let now = (v.text as NSString).length
            let arrived = now - was
            let pasted = (v as? ComposerText)?.pasting == true
            // Dictation can finish long after you send. Most of the message arriving in one go, into an
            // empty box, is that, not typing or a paste.
            let late = sentWithin(20).map { !pasted && was == 0 && $0.count >= 8 && arrived * 2 >= ($0 as NSString).length && Composer.echo(v.text, of: $0) } ?? false
            if late || (!pasted && fresh.map { Composer.echo(v.text, of: $0) } == true) {
                clear(v)
                if !parent.text.isEmpty { parent.text = "" }
                return
            }
            was = now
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

    /// Words arriving right after a send that are the sent words again (whole, or with a spelling
    /// fix applied): the keyboard writing them back, not you typing. You type one letter at a time.
    static func echo(_ t: String, of s: String) -> Bool {
        let a = t.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let b = s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard a.count > 1, !b.isEmpty else { return false }
        if a == b { return true }
        // A piece of what was sent, several letters at once: written back, not typed.
        if a.count >= 4, b.contains(a) { return true }
        // A spelling fix changes the last word or so: the start still matches.
        let head = min(a.count, b.count, 12)
        return head >= 2 && a.prefix(head) == b.prefix(head) && abs(a.count - b.count) <= max(4, b.count / 4)
    }
}

/// Holds the box's text view, so a new one can take its place. The keyboard moves to the new one
/// before the old one leaves, so it stays up.
final class ComposerHost: UIView {
    private(set) var text: ComposerText!

    func put(_ v: ComposerText) {
        let old = text
        v.frame = bounds
        v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(v)
        text = v
        guard let old else { return }
        old.delegate = nil
        if old.isFirstResponder { UIView.performWithoutAnimation { _ = v.becomeFirstResponder() } }
        old.removeFromSuperview()
    }
}

/// A text view that knows when words come from Paste, which is always you.
final class ComposerText: UITextView {
    private(set) var pasting = false
    override func paste(_ sender: Any?) {
        pasting = true
        super.paste(sender)
        pasting = false
    }
}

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
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }
}
