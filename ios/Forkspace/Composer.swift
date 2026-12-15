import SwiftUI
import UIKit

/// A typing box that is a real UITextView we own, in place of SwiftUI's vertical TextField.
/// The TextField keeps its own copy of the words, so after a send it sometimes kept showing
/// them even though ours was empty, or the keyboard wrote them back a moment later. Here,
/// setting the text to "" empties the view itself, tells the keyboard the box changed (so a
/// pending spelling fix is dropped, not applied), and for a moment refuses the old words if
/// the keyboard tries to put them back.
struct Composer: UIViewRepresentable {
    @Binding var text: String
    @Binding var focused: Bool
    var placeholder: String
    var style: Font.TextStyle = .body
    var maxLines: Int = 6

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.delegate = context.coordinator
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
        #if DEBUG
        Self.test(v)
        #endif
        return v
    }

    static let testSend = Notification.Name("fs.composer.testSend")

    #if DEBUG
    /// `-typesend "words"`: type into the box the way the keyboard does, send, then have the
    /// keyboard try to write the words back (whole, and as a late spelling fix). The box must stay empty.
    private static func test(_ v: UITextView) {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "-typesend"), i + 1 < args.count else { return }
        let words = args[i + 1]
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            v.becomeFirstResponder()
            for ch in words { v.insertText(String(ch)) }
            print("FSTEST typed=[\(v.text ?? "")]")
            if args.contains("-typehold") { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                NotificationCenter.default.post(name: testSend, object: nil)
                print("FSTEST afterSend=[\(v.text ?? "")]")
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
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

    func updateUIView(_ v: UITextView, context: Context) {
        let c = context.coordinator
        c.parent = self
        let f = Look.shared.uiFont(style)
        if v.font != f { v.font = f }
        if v.accessibilityLabel != placeholder { v.accessibilityLabel = placeholder }
        if v.text != text {
            if text.isEmpty { c.clear(v) } else { c.put(v, text) }
        }
        if focused, !v.isFirstResponder, v.window != nil {
            DispatchQueue.main.async { v.becomeFirstResponder() }
        } else if !focused, v.isFirstResponder {
            DispatchQueue.main.async { v.resignFirstResponder() }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView v: UITextView, context: Context) -> CGSize? {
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
        /// The words just cleared away, for a moment after.
        private var gone: (text: String, at: Date)?
        init(_ p: Composer) { parent = p }

        /// Empty the box for real, and tell the keyboard, so it forgets the old words.
        func clear(_ v: UITextView) {
            gone = (v.text, Date())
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
            v.inputDelegate?.textDidChange(v)
            v.selectedRange = NSRange(location: (t as NSString).length, length: 0)
            v.invalidateIntrinsicContentSize()
        }

        private var fresh: String? {
            guard let g = gone else { return nil }
            if Date().timeIntervalSince(g.at) > 1.5 { gone = nil; return nil }
            return g.text
        }

        func textView(_ v: UITextView, shouldChangeTextIn range: NSRange, replacementText r: String) -> Bool {
            guard let old = fresh, v.text.isEmpty else { return true }
            // The keyboard fixing a word that is no longer there, or putting the sent words back.
            // You typing starts with one letter on an empty box, which still goes through.
            if range.length > 0 || Composer.echo(r, of: old) { return false }
            return true
        }

        func textViewDidChange(_ v: UITextView) {
            if let old = fresh, Composer.echo(v.text, of: old) {
                clear(v)
                return
            }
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
