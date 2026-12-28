import SwiftUI

/// One of an agent's pull requests, in the Mac's own words (Forkspace 0.175).
struct PrLine: Codable, Hashable, Identifiable {
    let number: Int
    var title: String?
    let url: String
    let label: String
    /// Its colour: done (merged), ok, bad, warn, fix, run. Nothing: grey.
    var kind: String?
    var working: Bool?
    /// The line its own chat is on, once it has one.
    var branch: String?
    /// It asks for your OK in its own chat.
    var waits: Bool?
    /// The question for you, and what the agent would do.
    var need: String?
    var suggest: String?
    /// Each comment: what was said, the fix, and what it will do once you say yes (Forkspace 0.187).
    var points: [PrPoint]?
    /// The fix is done on the Mac: you push it.
    var push: Bool?
    /// With push: the commands it left for you to run (Forkspace 0.220).
    var commands: [String]?
    /// What git on the Mac says isn't on GitHub yet: commits not pushed, files not committed.
    var local: PrLocal?
    /// What moves it on: your answer, or sending it to the agent again ("fix").
    var how: String?

    var id: String { url }
    var color: Color {
        switch kind {
        case "done": .fsMerged
        case "ok": .fsAdd
        case "bad": .fsDel
        case "warn": StageStyle.amber
        case "fix", "run": .fsAccent
        default: .fsDim
        }
    }
}

/// What git says is on the Mac and not on GitHub.
struct PrLocal: Codable, Hashable { let ahead: Int; let dirty: Int }

/// One comment on a pull request, for you to decide on.
struct PrPoint: Codable, Hashable { let said: String; var fix: String?; var plan: String? }

/// A step Forkspace started by itself from what's on GitHub: what came in, without the instructions around it.
struct AutoStep: Codable, Hashable { let title: String; var lines: [String] }

/// A pull request under its agent in the list. Tap: its own chat. It glows softly while the agent works on it.
struct PrRow: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(\.accessibilityReduceMotion) private var still
    let agent: String
    let pr: PrLine
    @State private var glow = false

    var body: some View {
        Button { link.openLine(agent, pr.branch); router.open(.agent(agent)) } label: {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.pull").font(.fs(.caption2).weight(.semibold)).foregroundStyle(pr.color)
                Text(verbatim: "#\(pr.number)").font(.fs(.caption).monospacedDigit().weight(.medium)).foregroundStyle(Color.fsText).fixedSize()
                Text(pr.title ?? "Pull request").font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(1)
                Spacer(minLength: 4)
                Text(pr.label).font(.fs(.caption2).weight(.semibold)).foregroundStyle(pr.color).lineLimit(1).fixedSize()
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background {
                if pr.working == true {
                    RoundedRectangle(cornerRadius: 9, style: .continuous).fill(pr.color.opacity(0.14))
                        .opacity(still ? 0.7 : glow ? 1 : 0.25)
                        .onAppear { if !still { withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { glow = true } } }
                        .onDisappear { glow = false }
                }
            }
            .padding(.leading, 30).padding(.trailing, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Pull request \(pr.number), \(pr.title ?? ""), \(pr.label)")
    }
}

/// Every pull request of an agent, as lines under it.
struct PrRows: View {
    let agent: Agent
    var body: some View {
        if let prs = agent.prs, !prs.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(prs) { PrRow(agent: agent.id, pr: $0) }
                if let n = agent.morePrs, n > 0 {
                    Text("\(n) older").font(.fs(.caption2)).foregroundStyle(.tertiary).padding(.leading, 58).padding(.vertical, 4)
                }
            }
            .padding(.bottom, 6)
        }
    }
}

/// Above the reply box, only while a pull request needs you: the question, what the agent would do, and the
/// way on. It folds to one line. It goes as soon as you answer, and the × puts it away without answering.
/// `here`: shown in its own chat. Anywhere else it's one line, and the way on is its chat.
struct PrNeed: View {
    @Environment(Link.self) private var link
    @Environment(\.openURL) private var openURL
    let agent: String
    let pr: PrLine
    let here: Bool
    @State private var folded: Bool
    @State private var sent = false

    init(agent: String, pr: PrLine, here: Bool) {
        self.agent = agent; self.pr = pr; self.here = here
        _folded = State(initialValue: !here)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text(runs ? "For you to run" : "Needs you").font(.fs(.footnote).weight(.semibold)).foregroundStyle(tint).fixedSize()
                if !here { Text(verbatim: "#\(pr.number)").font(.fs(.footnote).monospacedDigit()).foregroundStyle(Color.fsDim).fixedSize() }
                if folded {
                    Text(pr.need ?? "").font(.fs(.footnote)).foregroundStyle(Color.fsText).lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        .onTapGesture { fold() }
                } else {
                    Spacer(minLength: 0)
                }
                if folded && !here { if runs { yes("I ran them") { act("refresh") } } else { yes("Answer") { link.openLine(agent, pr.branch) } } }
                icon(folded ? "chevron.up" : "chevron.down", folded ? "Show it" : "Fold to one line", fold)
                if pr.waits != true { icon("xmark", "Put this away") { link.prDo(agent, pr, "hide") } }
            }
            if !folded {
                ViewThatFits(in: .vertical) {
                    words
                    ScrollView { words }
                }
                .frame(maxHeight: 260)
                .fixedSize(horizontal: false, vertical: true)
                go
            }
        }
        .padding(.leading, 14).padding(.trailing, 6).padding(.top, 6).padding(.bottom, folded ? 6 : 14)
        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(tint.opacity(0.45)))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(runs ? "Pull request \(pr.number) has commands for you to run" : "Pull request \(pr.number) needs you")
    }

    /// Commands for you to run: a to-do in its own colour, never a question.
    private var runs: Bool { pr.push == true && pr.waits != true }
    private var tint: Color { runs ? .fsAccent : StageStyle.amber }
    private var left: String? {
        guard let l = pr.local, l.ahead > 0 || l.dirty > 0 else { return nil }
        let parts = [l.ahead > 0 ? "\(l.ahead) commit\(l.ahead == 1 ? "" : "s") not pushed" : nil, l.dirty > 0 ? "\(l.dirty) changed file\(l.dirty == 1 ? "" : "s") not committed" : nil].compactMap { $0 }
        return "Git on your Mac: " + parts.joined(separator: ", ") + "."
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(pr.need ?? "").font(.fs(.callout)).foregroundStyle(Color.fsText).textSelection(.enabled)
            if let left { Text(left).font(.fs(.footnote)).foregroundStyle(Color.fsDim) }
            if runs, let cmds = pr.commands, !cmds.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(cmds.joined(separator: "\n")).font(.system(.footnote, design: .monospaced)).foregroundStyle(Color.fsText).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button { UIPasteboard.general.string = cmds.joined(separator: "\n") } label: {
                        Label("Copy", systemImage: "doc.on.doc").font(.fs(.footnote))
                    }
                    .buttonStyle(.plain).foregroundStyle(Color.fsAccent)
                }
                .padding(10)
                .background(Color.fsText.opacity(0.05), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            if let points = pr.points, !points.isEmpty {
                ForEach(Array(points.enumerated()), id: \.offset) { i, p in
                    HStack(alignment: .top, spacing: 8) {
                        Text("\(i + 1)").font(.fs(.subheadline).weight(.semibold)).foregroundStyle(Color.fsDim).frame(width: 14, alignment: .leading)
                        VStack(alignment: .leading, spacing: 4) {
                            point("Comment", p.said)
                            if let f = p.fix { point("Fix", f) }
                            if let pl = p.plan { point("Plan", pl) }
                        }
                    }
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.fsText.opacity(0.05), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
            } else if let s = pr.suggest {
                (Text("It suggests: ").foregroundStyle(Color.fsDim) + Text(s).foregroundStyle(Color.fsText)).font(.fs(.subheadline)).textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.trailing, 8)
    }

    private func point(_ label: String, _ text: String) -> some View {
        (Text("\(label)  ").foregroundStyle(Color.fsDim) + Text(text).foregroundStyle(Color.fsText)).font(.fs(.subheadline)).textSelection(.enabled)
    }

    private var go: some View {
        HStack(spacing: 10) {
            if runs { yes("I ran them") { act("refresh") } }
            else if !here { yes("Answer") { link.openLine(agent, pr.branch) } }
            else if pr.how == "answer", pr.suggest != nil { yes("Yes, do that") { act("say", "Go with what you suggested for pull request #\(pr.number).") } }
            else if pr.how == "fix" { yes("Try again") { act("fix") } }
            if here, pr.push != true, pr.branch != nil {
                Text(pr.how == nil || (pr.how == "answer" && pr.suggest == nil) ? "Write your answer below" : "or write your answer below").font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(1).minimumScaleFactor(0.8)
            }
            Spacer(minLength: 0)
        }
    }

    private func fold() { withAnimation(.easeOut(duration: 0.18)) { folded.toggle() } }

    private func act(_ action: String, _ text: String? = nil) {
        sent = true
        link.prDo(agent, pr, action, text: text) { _ in sent = false }
    }

    private func yes(_ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Text(label).font(.fs(.footnote).weight(.semibold)).lineLimit(1).fixedSize()
                .padding(.horizontal, 14).padding(.vertical, 8)
                .foregroundStyle(Color.fsText)
                .background(tint.opacity(0.2), in: Capsule())
        }
        .buttonStyle(.plain)
        .disabled(sent)
        .opacity(sent ? 0.5 : 1)
    }

    private func icon(_ name: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: name).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.fsDim)
                .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// What came in from GitHub, where your message would be. The full instructions are one tap away.
struct AutoBubble: View {
    let auto: AutoStep
    let prompt: String
    @State private var open = false
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(auto.title, systemImage: "arrow.triangle.pull").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim)
            ForEach(Array(auto.lines.enumerated()), id: \.offset) { _, l in
                Text(l).font(.fs(.callout)).textSelection(.enabled)
            }
            Button { withAnimation(.easeOut(duration: 0.18)) { open.toggle() } } label: {
                HStack(spacing: 4) {
                    Text(open ? "Hide the full message" : "Full message")
                    Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .bold))
                }
                .font(.fs(.caption)).foregroundStyle(Color.fsDim).padding(.vertical, 4).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open { Text(prompt).font(.fs(.footnote)).foregroundStyle(Color.fsDim).textSelection(.enabled) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.fsLine))
    }
}
