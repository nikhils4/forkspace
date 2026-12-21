import SwiftUI
import UIKit

// Select text in an answer, then Ask: a side question answered beside the step, never added to
// the thread (the desktop's ask mode). Or Reply with quote: the selection goes into your reply.

struct SelectionActions {
    var ask: (String) -> Void
    var quote: (String) -> Void
    var save: ((String) -> Void)? = nil
}

private struct SelectionActionsKey: EnvironmentKey { static let defaultValue: SelectionActions? = nil }
extension EnvironmentValues {
    var selectionActions: SelectionActions? {
        get { self[SelectionActionsKey.self] }
        set { self[SelectionActionsKey.self] = newValue }
    }
}

/// Text you can select, with Ask and Reply with quote in the selection menu.
struct SelectableText: UIViewRepresentable {
    let text: AttributedString
    var style: Font.TextStyle = .callout
    var bold = false
    var mono = false
    var dim = false
    @Environment(\.selectionActions) private var actions
    @Environment(\.colorScheme) private var scheme

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.isEditable = false
        v.isSelectable = true
        v.isScrollEnabled = false
        v.backgroundColor = .clear
        v.textContainerInset = .zero
        v.textContainer.lineFragmentPadding = 0
        v.delegate = context.coordinator
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return v
    }

    func updateUIView(_ v: UITextView, context: Context) {
        let c = context.coordinator
        c.actions = actions
        v.tintColor = Look.shared.ui(\.accent)
        // Drawn again on every page update: build the styled text only when something it shows changed.
        let key = Look.shared.uiFont(style, bold: bold, mono: mono).description + "|\(dim)|\(scheme == .dark)"
        guard c.shown != text || c.shownKey != key else { return }
        c.shown = text
        c.shownKey = key
        c.sized = nil
        v.attributedText = render()
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        let w = proposal.width ?? uiView.window?.bounds.width ?? 360
        if let s = context.coordinator.sized, s.width == w { return s }
        let s = uiView.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude))
        let out = CGSize(width: w, height: ceil(s.height))
        context.coordinator.sized = out
        return out
    }

    /// Markdown's inline marks (bold, italic, code, links) in the app's fonts and colours.
    private func render() -> NSAttributedString {
        let look = Look.shared
        let trait = UITraitCollection(userInterfaceStyle: scheme == .dark ? .dark : .light)
        let ink = look.ui(dim ? \.dim : \.text).resolvedColor(with: trait)
        let base = look.uiFont(style, bold: bold, mono: mono)
        let para = NSMutableParagraphStyle()
        para.lineSpacing = 3
        let out = NSMutableAttributedString()
        for run in text.runs {
            let piece = String(text[run.range].characters)
            var font = base
            var attrs: [NSAttributedString.Key: Any] = [.foregroundColor: ink, .paragraphStyle: para]
            if let intent = run.inlinePresentationIntent {
                if intent.contains(.code) {
                    font = look.uiFont(Markdown.smaller(style), mono: true)
                    attrs[.backgroundColor] = look.ui(\.raised).resolvedColor(with: trait)
                }
                var traits = font.fontDescriptor.symbolicTraits
                if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
                if intent.contains(.emphasized) { traits.insert(.traitItalic) }
                if let d = font.fontDescriptor.withSymbolicTraits(traits) { font = UIFont(descriptor: d, size: font.pointSize) }
                if intent.contains(.strikethrough) { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            }
            if let link = run.link { attrs[.link] = link }
            attrs[.font] = font
            out.append(NSAttributedString(string: piece, attributes: attrs))
        }
        return out
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var actions: SelectionActions?
        /// What the view shows now, and its measured size at the last width.
        var shown: AttributedString?
        var shownKey = ""
        var sized: CGSize?

        func textView(_ tv: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let actions, range.length > 0 else { return UIMenu(children: suggestedActions) }
            let picked = (tv.text as NSString).substring(with: range).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !picked.isEmpty else { return UIMenu(children: suggestedActions) }
            let ask = UIAction(title: "Ask", image: UIImage(systemName: "questionmark.bubble")) { _ in
                tv.selectedRange = NSRange(location: range.location, length: 0)
                actions.ask(picked)
            }
            let quote = UIAction(title: "Reply with quote", image: UIImage(systemName: "text.quote")) { _ in
                tv.selectedRange = NSRange(location: range.location, length: 0)
                actions.quote(picked)
            }
            var mine = [ask, quote]
            if let save = actions.save {
                mine.append(UIAction(title: "Save for my Mac", image: UIImage(systemName: "bookmark")) { _ in
                    tv.selectedRange = NSRange(location: range.location, length: 0)
                    save(picked)
                })
            }
            return UIMenu(children: mine + suggestedActions)
        }
    }
}

/// What the ask sheet is about: a step, the text you picked, and (for a follow-up) its conversation.
struct AskTarget: Identifiable, Hashable {
    let id = UUID()
    let step: String
    let quote: String
    var root: String?
}

/// A side conversation: the text you asked about, each question and answer, room for follow-ups.
struct AskSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let target: AskTarget
    @State private var root: String?
    @State private var question = ""
    @State private var sending = false
    @State private var confirmDrop = false
    @State private var focused = false

    private var thread: [SideQ] {
        guard let root else { return [] }
        let all = link.detail?.steps.first { $0.id == target.step }?.asides ?? []
        return all.filter { $0.id == root || $0.root == root }.sorted { ($0.at ?? 0) < ($1.at ?? 0) }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        Text(target.quote)
                            .font(.fs(.subheadline))
                            .foregroundStyle(.secondary)
                            .lineLimit(8)
                            .padding(.leading, 12)
                            .overlay(alignment: .leading) { Capsule().fill(Color.fsAccent.opacity(0.6)).frame(width: 3) }
                        if thread.isEmpty && !sending {
                            Text("Ask anything about this. The answer stays here, beside the step, and isn't added to the thread.")
                                .font(.fs(.footnote)).foregroundStyle(.tertiary)
                        }
                        ForEach(thread) { a in turn(a) }
                        if sending && thread.isEmpty { ProgressView().frame(maxWidth: .infinity) }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(16)
                }
                .onChange(of: thread.last?.answer) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            }
            .safeAreaInset(edge: .bottom) { composer }
            .background(Color.fsPage)
            .navigationTitle(root == nil ? "Ask" : "Side question")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                if let root {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(role: .destructive) { confirmDrop = true } label: { Image(systemName: "trash") }
                            .accessibilityLabel("Delete this side question")
                            .confirmationDialog("Delete this side question?", isPresented: $confirmDrop, titleVisibility: .visible) {
                                Button("Delete", role: .destructive) {
                                    link.dropAside(step: target.step, id: root)
                                    dismiss()
                                }
                            }
                    }
                }
            }
            .onAppear {
                root = target.root
                if root == nil { focused = true }
                #if DEBUG
                let args = CommandLine.arguments
                if let i = args.firstIndex(of: "-askq"), i + 1 < args.count { question = args[i + 1]; send() }
                #endif
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func turn(_ a: SideQ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Spacer(minLength: 40)
                Text(a.question)
                    .font(.fs(.subheadline))
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(Color.fsAccent.opacity(0.14), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            if !a.answer.isEmpty { Markdown(text: a.answer).font(.fs(.subheadline)) }
            if a.busy == true {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(a.doing ?? "Thinking…").font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            if let e = a.error { Label(e, systemImage: "exclamationmark.triangle").font(.fs(.footnote)).foregroundStyle(.fsDel) }
            if let p = a.pending {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Wants to use \(p.tool)", systemImage: "hand.raised.fill").font(.fs(.footnote).weight(.semibold)).foregroundStyle(StageStyle.amber)
                    if let w = p.what, !w.isEmpty { Text(w).font(.fsMono(.caption)).lineLimit(4) }
                    HStack {
                        Button("Deny", role: .destructive) { link.answerAside(step: target.step, id: a.id, requestId: p.requestId, decision: "deny") }
                            .buttonStyle(.bordered)
                        Button("Allow") {
                            Task {
                                guard await confirmOwner("Allow \(p.tool) on \(Machine.your)") else { return }
                                link.answerAside(step: target.step, id: a.id, requestId: p.requestId, decision: "allow")
                            }
                        }
                        .buttonStyle(.borderedProminent).tint(Color.fsAdd)
                    }
                    .controlSize(.small)
                }
                .padding(10)
                .background(StageStyle.amber.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            }
        }
    }

    private func send() {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !sending else { return }
        question = ""
        sending = true
        link.askAside(step: target.step, quote: target.quote, question: q, root: root, failed: { if question.isEmpty { question = q } }) { id in
            sending = false
            if root == nil { root = id }
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            ComposerField(text: $question, focused: $focused, placeholder: root == nil ? "What do you want to know?" : "Follow up…", maxLines: 5)
                .padding(.horizontal, 14).padding(.vertical, 9)
                .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            Button(action: send) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 36)
                    .background(question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Color.gray.opacity(0.4) : Color.fsAccent, in: Circle())
            }
            .disabled(question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(.bar)
    }
}

/// The side questions on a step, shown under it; tap one to open its conversation.
struct AsideMarks: View {
    let step: Step
    let open: (AskTarget) -> Void

    var body: some View {
        let firsts = step.asides.filter { $0.root == nil }
        if !firsts.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(firsts) { a in
                    let replies = step.asides.filter { $0.root == a.id }.count
                    Button { open(AskTarget(step: step.id, quote: a.quote, root: a.id)) } label: {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: a.busy == true ? "ellipsis.bubble" : "questionmark.bubble").foregroundStyle(Color.fsAccent)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(a.question).font(.fs(.footnote).weight(.medium)).lineLimit(1)
                                Text(a.answer.isEmpty ? AttributedString("“\(a.quote)”") : Markdown.inline(a.answer)).font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(2)
                            }
                            Spacer(minLength: 0)
                            if replies > 0 { Text("+\(replies)").font(.fs(.caption2).monospacedDigit()).foregroundStyle(.secondary) }
                            if a.pending != nil { Image(systemName: "hand.raised.fill").font(.fs(.caption)).foregroundStyle(StageStyle.amber) }
                        }
                        .padding(10)
                        .background(Color.fsAccent.opacity(0.07), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}
