import SwiftUI

// Commands in the open, the review in the open, and a plan to approve (Forkspace 0.209), the desktop's
// way: each command says what it's for, then the command, then its output as it runs with a clock.
// Under a step, what Forkspace's review made of the change, live while it reads.

extension EnvironmentValues {
    /// The step these rows sit in is still at work.
    @Entry var stepRunning = false
}

/// A running command's newest output, from the Mac. Kept apart from the page: it changes every second.
@MainActor @Observable final class LiveOut {
    static let shared = LiveOut()
    struct Out: Equatable { let tail: String; let since: Date }
    private(set) var outs: [String: Out] = [:]

    func set(_ tool: String, _ tail: String?) {
        guard let tail else { outs[tool] = nil; return }
        outs[tool] = Out(tail: tail, since: outs[tool]?.since ?? Date())
    }
}

enum OutText {
    /// Colour codes out, carriage returns as new lines.
    static func plain(_ s: String) -> String {
        s.replacingOccurrences(of: "\u{1b}\\[[0-9;?]*[ -/]*[@-~]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }
    static func lines(_ s: String) -> [String] {
        s.components(separatedBy: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    }
}

/// A shell command, in the open: what it's for in plain words, the command, and its output. While it
/// runs, its newest lines stream in with a clock; once it ends, its last 3 lines stay and a tap shows
/// it all. A command that failed opens by itself.
struct CmdRow: View {
    @Environment(Link.self) private var link
    @Environment(\.runSince) private var stepAt
    let item: Item
    /// The step is still at work: an unfinished command is running, not stopped.
    var live = true
    @State private var open: Bool?

    private var state: String { item.open == true ? (live ? "run" : "stop") : item.err == true ? "err" : "ok" }
    private var review: Bool { (item.name ?? "").hasSuffix("review_changes") }

    var body: some View {
        let out = LiveOut.shared.outs[item.id ?? ""]
        let result = (item.out ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let all = OutText.lines(OutText.plain(result))
        let last = Array(all.suffix(3))
        let opened = open ?? (item.err == true)
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 8) {
                Group {
                    if state == "run" { ProgressView().controlSize(.mini) }
                    else { Image(systemName: review ? "shield.lefthalf.filled" : "terminal").font(.system(size: 11, weight: .semibold)).foregroundStyle(state == "err" ? Color.fsDel : Color.fsDim) }
                }
                .frame(width: 18)
                Text(title).font(.fs(.footnote).weight(.medium)).foregroundStyle(Color.fsText).lineLimit(2)
                Spacer(minLength: 4)
                if state == "run" {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text(Fmt.dur(max(0, ctx.date.timeIntervalSince(out?.since ?? Date(timeIntervalSince1970: stepAt / 1000)) * 1000)) ?? "0s")
                            .font(.fs(.caption)).monospacedDigit().foregroundStyle(Color.fsDim)
                    }
                } else if state == "stop" {
                    Text("stopped").font(.fs(.caption)).foregroundStyle(Color.fsDim)
                }
                if !review, state != "run", let c = item.cmd ?? item.what, !c.isEmpty, !c.hasSuffix("\n…") { RunButton(cmd: Shell.clean(c)) }
            }
            if review {
                if let f = item.focus { Text("Looking hardest at: \(f)").font(.fs(.caption)).foregroundStyle(Color.fsDim).padding(.leading, 26) }
            } else if let c = item.what, !c.isEmpty {
                Text(c).font(.fsMono(.caption)).foregroundStyle(Color.fsDim).lineLimit(opened ? nil : 3).textSelection(.enabled).padding(.leading, 26)
            }
            if state == "run", let t = out?.tail, !t.isEmpty {
                LiveTail(text: t).padding(.leading, 26)
            }
            if item.open != true, link.showCode || review {
                if opened, !result.isEmpty {
                    Button { withAnimation(.snappy) { open = false } } label: {
                        Text(OutText.plain(result)).font(.fsMono(.caption2)).foregroundStyle(item.err == true ? Color.fsDel : Color.fsText)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(8)
                            .background(Color.fsRaised.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .padding(.leading, 26)
                } else if !last.isEmpty {
                    Button { withAnimation(.snappy) { open = true } } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            if all.count > last.count || result.hasPrefix("…") {
                                Text(result.hasPrefix("…") ? "More lines above" : "\(all.count - last.count) more line\(all.count - last.count == 1 ? "" : "s") above")
                                    .font(.fs(.caption2)).foregroundStyle(Color.fsDim)
                            }
                            Text(last.joined(separator: "\n")).font(.fsMono(.caption2)).foregroundStyle(item.err == true ? Color.fsDel : Color.fsText).lineLimit(6)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(8)
                        .background(Color.fsRaised.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.leading, 26)
                    .accessibilityHint("Shows all the output")
                } else if !review, item.out != nil {
                    Text("No output").font(.fs(.caption)).foregroundStyle(Color.fsDim).padding(.leading, 26)
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsLine))
    }

    private var title: String {
        if review {
            let w = item.where.map { " in \($0)" } ?? ""
            return (state == "run" ? "Reviewing the branch" : "Reviewed the branch") + w
        }
        return item.desc?.isEmpty == false ? item.desc! : "Ran a command"
    }
}

/// The newest lines of a running command, following the end.
struct LiveTail: View {
    let text: String
    var body: some View {
        let shown = OutText.plain(text).components(separatedBy: "\n").suffix(12).joined(separator: "\n")
        Text(shown)
            .font(.fsMono(.caption2))
            .foregroundStyle(Color.fsText)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(8)
            .background(Color.fsRaised.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
            .accessibilityLabel("Output so far: \(shown)")
    }
}

/// Under a finished plan: build it now, or say what to change (the next step plans again).
struct PlanActs: View {
    @Environment(Link.self) private var link
    let agent: String
    @State private var busy = false

    var body: some View {
        HStack(spacing: 8) {
            Label("Plan ready", systemImage: "list.bullet.clipboard").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDim)
            Spacer(minLength: 4)
            Button { NotificationCenter.default.post(name: PlanActs.change, object: agent) } label: {
                Text("Change plan").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
                    .padding(.horizontal, 12).frame(height: 32).background(Color.fsRaised, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Say what to change. It plans again and changes nothing")
            Button { busy = true; link.build(agent) } label: {
                Text("Build it").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsPage)
                    .padding(.horizontal, 14).frame(height: 32).background(Color.fsAccent, in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityHint("Builds this plan now, in this chat. It can change files")
        }
        .padding(10)
        .background(Color.fsAccent.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsAccent.opacity(0.25)))
    }

    /// Change plan: the reply box turns Plan on and takes the keyboard.
    static let change = Notification.Name("fs.plan.change")
}

/// Under a step: what Forkspace's adversarial review made of the change. It runs by itself after a step
/// that changes code; what it must fix goes back to the agent. Same words as the desktop's review line.
struct ReviewLine: View {
    @Environment(Link.self) private var link
    let agent: String
    let rv: StepReview
    @State private var open = false
    @State private var how = false

    private var found: [String] { rv.found ?? [] }
    private var minor: [String] { rv.minor ?? [] }
    /// Newer steps came after this one: what it asked for is history now, not a to-do.
    private var stage: String { rv.later == true && (rv.stage == "found" || rv.stage == "failed") ? "past" : rv.stage }
    private var things: String { found.count == 1 ? "one thing" : "\(found.count) things" }
    private var tint: Color { stage == "found" ? StageStyle.amber : stage == "failed" ? Color.fsDel : stage == "clean" || stage == "settled" ? Color.fsAdd : Color.fsDim }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: stage == "clean" || stage == "settled" ? "checkmark" : stage == "checking" ? "magnifyingglass" : "shield.lefthalf.filled")
                    .font(.system(size: 11, weight: .semibold)).foregroundStyle(tint)
                words.font(.fs(.footnote)).foregroundStyle(Color.fsText).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            acts
            if stage == "checking", let t = rv.trail { TrailView(t: t, live: true) }
            if stage != "checking", how, let t = rv.trail { TrailView(t: t, live: false) }
            if (stage == "found" || open) && (!found.isEmpty || !minor.isEmpty) {
                VStack(alignment: .leading, spacing: 5) {
                    ForEach(Array(found.enumerated()), id: \.offset) { _, f in bullet(f, Color.fsText) }
                    ForEach(Array(minor.enumerated()), id: \.offset) { _, f in bullet("Minor: \(f)", Color.fsDim) }
                }
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tint.opacity(0.07), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(tint.opacity(0.22)))
    }

    @ViewBuilder private var words: some View {
        switch stage {
        case "past": Text(found.isEmpty ? "Reviewed. Later steps came after it." : "The review found \(things) here. Later steps came after it.")
        case "settled": Text("The agent checked what the review found and changed nothing. Its reply says why.")
        case "checking":
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                Text("Reviewing the change for what it missed… (\(Fmt.dur(max(0, ctx.date.timeIntervalSince1970 * 1000 - (rv.at ?? ctx.date.timeIntervalSince1970 * 1000))) ?? "0s"))")
            }
        case "clean": Text("Reviewed: nothing to fix\(minor.isEmpty ? "" : ", \(minor.count) minor")")
        case "fixing": Text("The review found \(things). Sent back to fix\((rv.rounds ?? 0) > 0 ? " (round \((rv.rounds ?? 0) + 1) of 3)" : "")")
        case "found": Text("The review found \(things) to fix.").bold() + Text(rv.note.map { " \($0)" } ?? "")
        case "skipped": Text(rv.note ?? "Review skipped")
        default: Text(rv.note ?? "The review couldn’t finish.")
        }
    }

    @ViewBuilder private var acts: some View {
        let list = (stage == "clean" || stage == "fixing" || stage == "settled" || stage == "past") && (!found.isEmpty || !minor.isEmpty)
        let hasHow = stage != "checking" && (rv.trail?.lookCount ?? 0) > 0
        let live = link.detail?.agent.live != false
        if stage == "checking" || list || hasHow || (live && (stage == "found" || stage == "failed" || stage == "skipped")) {
            HStack(spacing: 14) {
                if stage == "checking", live { linkButton("Skip") { link.review(agent, "skip") }.accessibilityHint("Stops this review. The agent's work stays as it is") }
                if list { linkButton(open ? "Hide" : "What it found") { withAnimation(.snappy) { open.toggle() } } }
                if hasHow { linkButton(how ? "Hide" : "How it reviewed") { withAnimation(.snappy) { how.toggle() } } }
                if live, stage == "found", !found.isEmpty {
                    Button { link.review(agent, "fix") } label: {
                        Text("Fix these").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsPage)
                            .padding(.horizontal, 12).frame(height: 28).background(Color.fsAccent, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                if live, stage == "failed" || stage == "skipped" || stage == "found" { linkButton("Review again") { link.review(agent, "again") } }
                Spacer(minLength: 0)
            }
            .padding(.leading, 19)
        }
    }

    private func linkButton(_ t: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Text(t).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsAccent) }.buttonStyle(.plain)
    }

    private func bullet(_ t: String, _ c: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("•").foregroundStyle(Color.fsDim)
            Text(Markdown.inline(t, size: .footnote)).font(.fs(.footnote)).foregroundStyle(c).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.leading, 19)
    }
}

/// The review in the open: the files, where it is, what it just opened or ran, and what it raised.
struct TrailView: View {
    let t: ReviewTrail
    let live: Bool
    @State private var all = false

    private static let tool = ["Read": "Read", "Grep": "Searched", "Glob": "Listed", "Bash": "Ran"]

    var body: some View {
        let raised = t.raised ?? []
        let files = all ? t.files : Array(t.files.prefix(6))
        let looks = live ? Array(t.looks.suffix(5)) : t.looks
        VStack(alignment: .leading, spacing: 8) {
            if live, let s = t.stage, !s.isEmpty, s != "Done" { Text(s).font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim) }
            if !live {
                let n = t.files.count, k = t.lookCount ?? 0
                Text("Read \(n) \(n == 1 ? "file" : "files") with \(k) \(k == 1 ? "lookup" : "lookups")." + (raised.isEmpty ? " The reviewers raised nothing." : " The reviewers raised \(raised.count); the checker kept \(t.kept ?? 0) and dropped \(max(0, raised.count - (t.kept ?? 0)))."))
                    .font(.fs(.caption)).foregroundStyle(Color.fsDim)
            }
            if !t.files.isEmpty {
                FlowRow(spacing: 5) {
                    ForEach(files, id: \.self) { f in
                        Text(f.components(separatedBy: "/").last ?? f).font(.fsMono(.caption2)).foregroundStyle(Color.fsText)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color.fsRaised, in: RoundedRectangle(cornerRadius: 5))
                    }
                    if t.files.count > 6 {
                        Button { all.toggle() } label: { Text(all ? "fewer" : "+\(t.files.count - 6) more").font(.fs(.caption2).weight(.semibold)).foregroundStyle(Color.fsAccent) }.buttonStyle(.plain)
                    }
                }
            }
            if live, let th = t.thought, !th.isEmpty { Text("“\(th)”").font(.fs(.caption)).italic().foregroundStyle(Color.fsDim) }
            if !looks.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(looks.enumerated()), id: \.offset) { i, l in
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(Self.tool[l.tool] ?? l.tool).font(.fs(.caption2).weight(.semibold)).foregroundStyle(live && i == looks.count - 1 ? Color.fsAccent : Color.fsDim).frame(width: 62, alignment: .leading)
                            Text(l.what).font(.fsMono(.caption2)).foregroundStyle(Color.fsText).lineLimit(1).truncationMode(.middle)
                            Spacer(minLength: 0)
                            if live, let at = l.at {
                                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                                    let s = max(0, Int(ctx.date.timeIntervalSince1970 - at / 1000))
                                    Text(s < 60 ? "\(s)s" : "\(s / 60)m").font(.fs(.caption2)).monospacedDigit().foregroundStyle(Color.fsDim)
                                }
                            }
                        }
                    }
                }
            }
            if !raised.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text(live ? "Raised \(raised.count). The checker is trying each one before anything goes back." : "What the reviewers raised").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim)
                    ForEach(Array(raised.enumerated()), id: \.offset) { _, f in
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(f.severity ?? "").font(.fs(.caption2).weight(.semibold)).foregroundStyle(f.severity == "high" ? Color.fsDel : f.severity == "medium" ? StageStyle.amber : Color.fsDim)
                            Text(f.what).font(.fs(.caption)).foregroundStyle(Color.fsText).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        }
        .padding(.leading, 19)
    }
}

/// Chips that wrap onto the next line.
struct FlowRow: Layout {
    var spacing: CGFloat = 6
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for s in subviews {
            let d = s.sizeThatFits(.unspecified)
            if x > 0, x + d.width > w { y += line + spacing; x = 0; line = 0 }
            x += d.width + spacing
            widest = max(widest, x - spacing)
            line = max(line, d.height)
        }
        return CGSize(width: min(w, widest), height: y + line)
    }
    func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = b.minX, y = b.minY, line: CGFloat = 0
        for s in subviews {
            let d = s.sizeThatFits(.unspecified)
            if x > b.minX, x + d.width > b.maxX { y += line + spacing; x = b.minX; line = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(d))
            x += d.width + spacing
            line = max(line, d.height)
        }
    }
}
