import SwiftUI

/// The conversation: each step is what you asked, then what it said and did.
struct ChatList: View {
    @Environment(Link.self) private var link
    let id: String
    let detail: Detail?
    /// Ask about picked text (a side question) or quote it in your reply.
    var onAsk: ((AskTarget) -> Void)?
    var onQuote: ((String) -> Void)?
    var onEdit: (Unsent) -> Void = { _ in }
    /// Whether the end of the chat is on screen. New lines only pull you down when it is.
    @State private var atEnd = true
    @State private var pin = AskPin()
    /// Where the last thing you sent starts and ends, from the top of the visible area (nil: not measured).
    @State private var you: StepMark?

    var body: some View {
        // A plain stack, not a lazy one: the page holds at most 10 steps, and a lazy stack guesses the
        // heights it hasn't drawn, so after new content (or coming back to the app) it could sit past
        // the end and show a blank screen until you scrolled.
        let out = ChatTail.count(id, detail, link)
        // The last step you asked yourself (not one Forkspace started), to go back to what you said.
        let lastYou = detail?.steps.last(where: { !$0.prompt.isEmpty && $0.started != true && $0.auto == nil })?.id
        GeometryReader { outer in
        // Only once it's above you: the button points up.
        let youOff = lastYou != nil && (you.map { ($0.askEnd ?? $0.top ?? 0) < 4 } ?? false)
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let detail {
                        if let n = detail.earlier, n > 0 {
                            Button { link.showEarlier() } label: {
                                Label("Show \(min(n, 10)) earlier step\(min(n, 10) == 1 ? "" : "s") (\(n) in all)", systemImage: "arrow.up")
                                    .font(.fs(.caption).weight(.medium)).foregroundStyle(Color.fsDim)
                                    .padding(.horizontal, 12).padding(.vertical, 6)
                                    .background(Color.fsPanel, in: Capsule())
                                    .overlay(Capsule().stroke(Color.fsLine))
                            }
                            .buttonStyle(.plain)
                            .frame(maxWidth: .infinity)
                        }
                        ForEach(detail.steps) { s in
                            StepView(agent: id, step: s, last: s.id == detail.steps.last?.id, review: link.canReview && detail.review?.step == s.id ? detail.review : nil, onAsk: onAsk, onQuote: onQuote).equatable()
                            .background(GeometryReader { g in
                                Color.clear.preference(key: StepMarks.self, value: [s.id: StepMark(top: g.frame(in: .named("chat")).minY)])
                            })
                        }
                        ChatTail(agent: id, detail: detail, edit: onEdit)
                        Color.clear.frame(height: 1).id("end")
                            .background(GeometryReader { g in
                                Color.clear.preference(key: EndY.self, value: g.frame(in: .named("chat")).minY)
                            })
                    } else if out > 0 {
                        ChatTail(agent: id, detail: detail, edit: onEdit)
                    } else {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
            }
            .coordinateSpace(name: "chat")
            .onPreferenceChange(EndY.self) { y in
                let near = y <= outer.size.height + 120
                if near != atEnd { atEnd = near }
            }
            .onPreferenceChange(StepMarks.self) { marks in
                pin.place(marks, detail?.steps ?? [])
                let mark = lastYou.flatMap { marks[$0] }
                if mark != you { you = mark }
            }
            .scrollDismissesKeyboard(.interactively)
            .defaultScrollAnchor(.bottom)
            .onChange(of: (detail?.steps.count ?? 0) * 10_000 + (detail?.steps.last?.items.count ?? 0)) { _, _ in
                guard atEnd else { return }
                withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("end", anchor: .bottom) }
            }
            .overlay(alignment: .top) {
                PinnedAsk(pin: pin) { step in withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(step, anchor: .top) } }
            }
            .overlay(alignment: .bottom) {
                if !atEnd || youOff, detail != nil {
                    HStack(spacing: 6) {
                        if youOff, let lastYou {
                            JumpPill(icon: "arrow.up", text: "Your last message") {
                                // You went to read it: new lines don't pull you back down.
                                atEnd = false
                                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(lastYou, anchor: .top) }
                            }
                            .accessibilityLabel("Jump to your last message")
                        }
                        if !atEnd {
                            JumpPill(icon: "arrow.down", text: "Latest") {
                                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) }
                            }
                            .accessibilityLabel("Jump to the latest")
                        }
                    }
                    .padding(.bottom, 10)
                    .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.15), value: atEnd)
            .animation(.easeOut(duration: 0.15), value: youOff)
            // Your own message always comes into view, wherever you were reading.
            .onChange(of: out) { was, now in
                if now > was { DispatchQueue.main.async { withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) } } }
            }
            .onChange(of: detail == nil) { _, gone in
                // A fresh page (reconnect, branch switch): start at the end again.
                if !gone { DispatchQueue.main.async { proxy.scrollTo("end", anchor: .bottom) } }
            }
        }
        }
    }
}

/// A small round button over the bottom of the chat: Latest, or back to your last message.
private struct JumpPill: View {
    let icon: String
    let text: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: icon).font(.system(size: 11, weight: .bold))
                Text(text).font(.fs(.footnote).weight(.semibold))
            }
            .foregroundStyle(Color.fsText)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Color.fsRaised, in: Capsule())
            .overlay(Capsule().stroke(Color.fsLine))
            .shadow(color: .black.opacity(0.25), radius: 6, y: 2)
        }
        .buttonStyle(.plain)
    }
}

/// Where the end of the chat sits, measured from the top of the visible area.
private struct EndY: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

/// Where a step starts, and where its question ends, from the top of the visible area.
private struct StepMark: Equatable {
    var top: CGFloat?
    var askEnd: CGFloat?
}
private struct StepMarks: PreferenceKey {
    static let defaultValue: [String: StepMark] = [:]
    static func reduce(value: inout [String: StepMark], nextValue: () -> [String: StepMark]) {
        value.merge(nextValue()) { StepMark(top: $0.top ?? $1.top, askEnd: $0.askEnd ?? $1.askEnd) }
    }
}

/// The question whose answer you're reading, once it has scrolled past the top. The next question
/// pushes it up as it arrives, then takes its place. Same as the desktop. Kept apart from the list,
/// so scrolling redraws only the pinned line.
@Observable
private final class AskPin {
    var step: String?
    var text = ""
    /// Where the next question starts, while it's close enough to push.
    var next: CGFloat = .infinity

    func place(_ marks: [String: StepMark], _ steps: [Step]) {
        guard let i = steps.lastIndex(where: { (marks[$0.id]?.top ?? 1) < 0 }),
              let end = marks[steps[i].id]?.askEnd, end <= 4
        else {
            if step != nil { step = nil }
            return
        }
        let top = i + 1 < steps.count ? marks[steps[i + 1].id]?.top ?? .infinity : .infinity
        let n = top < 200 ? top : .infinity
        if next != n { next = n }
        if step != steps[i].id {
            step = steps[i].id
            text = Self.short(steps[i].auto.map { "\($0.title): \($0.lines.first ?? "")" } ?? steps[i].prompt)
        }
    }

    /// One flowing line, with anything pasted named instead of shown.
    private static func short(_ s: String) -> String {
        s.replacingOccurrences(of: #"<([A-Za-z_][\w.-]*)(\s[^>]*)?>[\s\S]*?</\1>"#, with: " [pasted] ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }
}

private struct PinnedAsk: View {
    let pin: AskPin
    let go: (String) -> Void

    var body: some View {
        ZStack(alignment: .top) {
            if let step = pin.step {
                Button { go(step) } label: {
                    Text(pin.text)
                        .font(.fs(.footnote).weight(.medium))
                        .foregroundStyle(Color.fsText)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16).padding(.vertical, 9)
                        .background(Color.fsAccent.opacity(0.14))
                        .background(Color.fsPage)
                        .overlay(alignment: .bottom) { Rectangle().fill(Color.fsLine).frame(height: 1) }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .visualEffect { [next = pin.next] line, g in line.offset(y: min(0, next - g.size.height - 6)) }
                .accessibilityLabel("You asked: \(pin.text)")
                .accessibilityHint("Goes to this question")
            }
        }
        .frame(maxWidth: .infinity, alignment: .top)
        .clipped()
    }
}

/// What you can do with a finished step, set by the agent page.
struct StepActions {
    var branch: (Step, Bool) -> Void
    var todos: ([String]) -> Void
    /// "Walk me through it", when the agent changed enough code to be worth a tour.
    var tour: (() -> Void)? = nil
}

extension EnvironmentValues {
    @Entry var stepActions: StepActions? = nil
    /// The agent's pull request: "#128" in its words links there.
    @Entry var prLink: PrSummary? = nil
}

/// "#128" or "PR #128" in an agent's words becomes a link to that pull request, when 128 is the PR
/// this agent's work is linked to. Code and existing links stay as they are. Same as shared/prlink.ts.
enum PrLink {
    static func apply(_ text: String, _ pr: PrSummary?) -> String {
        guard let pr, pr.url.hasPrefix("https://"), text.contains("#\(pr.number)"),
              let re = number(pr.number), let fence, let skip
        else { return text }
        let key = "\(pr.number)|\(pr.url)|\(text)"
        if let hit = memo[key] { return hit }
        let out = link(text, pr, re, fence, skip)
        memo[key] = out
        return out
    }

    // Built once, not for every reply on every update.
    private static let memo = Memo<String>()
    private static let fence = try? NSRegularExpression(pattern: "```[\\s\\S]*?(?:```|$)")
    private static let skip = try? NSRegularExpression(pattern: "`[^`\\n]*`|\\[[^\\]\\n]*\\]\\([^)\\s]*\\)")
    private static var numbers: [Int: NSRegularExpression] = [:]
    private static func number(_ n: Int) -> NSRegularExpression? {
        if let r = numbers[n] { return r }
        let r = try? NSRegularExpression(pattern: "(?<![\\w#/\\[])((?:PR|pull request) )?#\(n)(?![\\w\\]])", options: .caseInsensitive)
        numbers[n] = r
        return r
    }

    private static func link(_ text: String, _ pr: PrSummary, _ re: NSRegularExpression, _ fence: NSRegularExpression, _ skip: NSRegularExpression) -> String {
        let url = NSRegularExpression.escapedTemplate(for: pr.url)
        // Link the plain stretches only: outside code fences, inline code and links.
        func plain(_ s: String, _ keep: NSRegularExpression, _ inside: (String) -> String) -> String {
            let ns = s as NSString
            var out = "", at = 0
            for m in keep.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
                out += inside(ns.substring(with: NSRange(location: at, length: m.range.location - at))) + ns.substring(with: m.range)
                at = m.range.location + m.range.length
            }
            return out + inside(ns.substring(from: at))
        }
        return plain(text, fence) { part in
            plain(part, skip) { re.stringByReplacingMatches(in: $0, range: NSRange(location: 0, length: ($0 as NSString).length), withTemplate: "[$0](\(url))") }
        }
    }
}

/// The items of a reply's lists (and the first cell of its table rows), for turning into to-dos.
enum ListItems {
    static func of(_ text: String) -> [String] {
        var out: [String] = []
        var fence = false
        let lines = text.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
        let rule = #"^\|?\s*:?-{3,}"#
        for (i, line) in lines.enumerated() {
            if line.hasPrefix("```") { fence.toggle(); continue }
            if fence || line.isEmpty { continue }
            if let r = line.range(of: #"^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?"#, options: .regularExpression) {
                let t = String(line[r.upperBound...]).replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces)
                if !t.isEmpty { out.append(t) }
            } else if line.hasPrefix("|"), line.range(of: rule, options: .regularExpression) == nil {
                // The header is the row just above the |---| rule.
                if i + 1 < lines.count, lines[i + 1].range(of: rule, options: .regularExpression) != nil { continue }
                let cells = line.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "**", with: "") }.filter { !$0.isEmpty }
                if let first = cells.first { out.append(cells.count > 1 ? "\(first): \(cells[1])" : first) }
            }
        }
        return Array(out.prefix(30))
    }
}

struct StepView: View, Equatable {
    /// A finished step whose words haven't changed isn't drawn again when the page updates.
    static func == (a: StepView, b: StepView) -> Bool {
        a.agent == b.agent && a.step == b.step && a.last == b.last && a.review == b.review && (a.onAsk == nil) == (b.onAsk == nil)
    }

    @Environment(Router.self) private var router
    @Environment(Link.self) private var link
    @Environment(\.stepActions) private var stepActions
    let agent: String
    let step: Step
    var last = false
    /// Forkspace's review of this step's change, when it's the one it read.
    var review: StepReview? = nil
    var onAsk: ((AskTarget) -> Void)?
    var onQuote: ((String) -> Void)?

    private var actions: SelectionActions? {
        guard let onAsk, let onQuote else { return nil }
        let id = step.id
        let agent = agent, link = link
        return SelectionActions(ask: { onAsk(AskTarget(step: id, quote: $0)) }, quote: onQuote, save: { link.save(agent: agent, step: id, quote: $0) })
    }

    /// Runs of tool calls fold into one line; what it said stays as it is.
    /// A call that returned screenshots stands on its own, with them right under it.
    private enum Part { case item(Item), tools([Item]), shots([String]) }
    private var parts: [Part] {
        var out: [Part] = []
        for it in step.items {
            // A command stands on its own, with what it's for and its output, like the desktop's.
            let tool = !["said", "you", "think", "changed", "info"].contains(it.k) && it.sub == nil && it.nk == nil && it.dg?.drawable != true && !it.isCommand
            let shots = it.shots ?? []
            if tool, shots.isEmpty, case let .tools(list)? = out.last { out[out.count - 1] = .tools(list + [it]) }
            else if tool { out.append(.tools([it])) }
            else { out.append(.item(it)) }
            if !shots.isEmpty { out.append(.shots(shots)) }
        }
        return out
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !step.prompt.isEmpty && step.role != "fix" && step.role != "build" {
                Group { if let auto = step.auto { AutoBubble(auto: auto, prompt: step.prompt) } else { YouBubble(text: step.prompt) } }
                    .background(GeometryReader { g in
                        Color.clear.preference(key: StepMarks.self, value: [step.id: StepMark(askEnd: g.frame(in: .named("chat")).maxY)])
                    })
            } else if let role = step.role {
                HStack(spacing: 6) {
                    Image(systemName: "person.3.fill").font(.system(size: 10))
                    Text(role == "brief" ? "Team is writing the brief" : role == "build" ? "Team is building" : role == "fix" ? "Team is fixing what it found" : "Team")
                }
                .font(.fs(.caption).weight(.semibold))
                .foregroundStyle(Color.fsDim)
                .padding(.top, 4)
            }
            if let n = step.hidden, n > 0 { QuietLine(text: "\(n) earlier tool call\(n == 1 ? "" : "s") left out. They're on \(Machine.your).") }
            ForEach(Array(parts.enumerated()), id: \.offset) { _, p in
                switch p {
                case let .item(it): ItemView(item: it)
                case let .tools(list): if list.count == 1 { ToolRow(item: list[0]).boxed() } else { ToolGroup(items: list) }
                case let .shots(ids): ShotStrip(ids: ids)
                }
            }
            .environment(\.selectionActions, actions)
            .environment(\.agentId, agent)
            .environment(\.stepRunning, step.status == "running" || step.status == "waiting")
            if step.buildable == true, last, stepActions != nil, link.canPlan { PlanActs(agent: agent) }
            if let onAsk { AsideMarks(step: step, open: onAsk) }
            if step.status == "running" && !(step.items.last.map { $0.open == true } ?? false) {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let ms = max(0, ctx.date.timeIntervalSince1970 * 1000 - step.at)
                        (Text(step.slow.map { "Working: \($0)… " } ?? (step.plan == "plan" ? "Planning… " : "Working… ")) + Text(Fmt.dur(ms) ?? "")).font(.fs(.footnote)).foregroundStyle(Color.fsDim).monospacedDigit()
                    }
                }
            }
            if let out = step.outOf, last, stepActions != nil {
                OutOfUsage(agent: agent, step: step.id, model: out)
            } else if step.loggedOut == true, last, stepActions != nil, link.canLogin {
                LoggedOut()
            } else if let e = step.error {
                VStack(alignment: .leading, spacing: 10) {
                    Label(e, systemImage: "exclamationmark.triangle.fill").font(.fs(.footnote)).foregroundStyle(Color.fsDel)
                    if last, step.status == "error", stepActions != nil {
                        Button {
                            link.reply(agent, "That stopped with an error. Try again.")
                        } label: {
                            Label("Try again", systemImage: "arrow.clockwise")
                                .font(.fs(.footnote).weight(.semibold))
                                .padding(.horizontal, 12).padding(.vertical, 6)
                                .background(Color.fsRaised, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(Color.fsText)
                    }
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.fsDel.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            }
            footer
            if let review { ReviewLine(agent: agent, rv: review) }
        }
        .padding(.bottom, 6)
        .environment(\.runSince, step.at)
    }

    private var listItems: [String] {
        ListItems.of(step.items.filter { $0.k == "said" }.compactMap(\.text).joined(separator: "\n\n"))
    }

    @ViewBuilder
    private var footer: some View {
        let finished = step.status != "running" && step.status != "waiting"
        if finished && (step.ms != nil || step.diff != nil || stepActions != nil) {
          VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                if step.plan == "plan" {
                    Text("Plan").font(.fs(.caption2).weight(.semibold)).foregroundStyle(Color.fsAccent)
                        .padding(.horizontal, 7).padding(.vertical, 2).background(Color.fsAccent.opacity(0.12), in: Capsule())
                        .accessibilityLabel("This step only planned. It changed nothing")
                }
                if let t = Fmt.dur(step.ms) { Text(step.status == "error" || step.status == "stopped" ? "Stopped after \(t)" : "Worked for \(t)").font(.fs(.caption)).foregroundStyle(Color.fsDim.opacity(0.8)) }
                if let a = stepActions { more(a) }
                Spacer()
                if let d = step.diff {
                    Button { router.open(.changes(agent: agent, step: step.id)) } label: {
                        HStack(spacing: 4) {
                            DiffChip(add: d.add, del: d.del, files: d.files)
                            Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.fsDim.opacity(0.7))
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            if last, step.status != "error", let tour = stepActions?.tour {
                Button(action: tour) {
                    Label("Walk me through it", systemImage: "graduationcap")
                        .font(.fs(.footnote).weight(.medium))
                        .padding(.horizontal, 12).padding(.vertical, 7)
                        .background(Color.fsAccent.opacity(0.12), in: Capsule())
                        .foregroundStyle(Color.fsAccent)
                }
                .buttonStyle(.plain)
            }
          }
        }
    }

    private func more(_ a: StepActions) -> some View {
        let items = listItems
        return Menu {
            Button { a.branch(step, false) } label: { Label("Branch from here", systemImage: "arrow.triangle.branch") }
            if step.id != agent, !step.prompt.isEmpty, step.role == nil {
                Button { a.branch(step, true) } label: { Label("Run this step again as a branch", systemImage: "arrow.clockwise") }
            }
            if !items.isEmpty {
                Button { a.todos(items) } label: { Label("Add its list to to-dos (\(items.count))", systemImage: "checklist") }
            }
            let said = step.items.filter { $0.k == "said" }.compactMap(\.text).joined(separator: "\n\n")
            if !said.isEmpty {
                Button { link.save(agent: agent, step: step.id) } label: { Label("Save for my Mac", systemImage: "bookmark") }
                Button {
                    UIPasteboard.general.string = said
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    link.toast = "Copied."
                } label: { Label("Copy what it said", systemImage: "doc.on.doc") }
            }
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Color.fsDim)
                .frame(width: 32, height: 22)
                .background(Color.fsPanel, in: Capsule())
                .overlay(Capsule().stroke(Color.fsLine))
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Step actions")
    }
}

/// What you asked: on the right, in the accent's soft tint.
struct YouBubble: View {
    let text: String
    var body: some View {
        HStack {
            Spacer(minLength: 48)
            Text(Markdown.inline(text, size: .callout))
                .font(.fs(.callout))
                .lineSpacing(2)
                .textSelection(.enabled)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Color.fsAccent.opacity(0.14), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }
}

/// Something that happened to the chat itself, not said by anyone.
struct QuietLine: View {
    let text: String
    var body: some View {
        Text(text).font(.fs(.caption)).foregroundStyle(Color.fsDim).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity).padding(.vertical, 2)
    }
}

struct ItemView: View {
    let item: Item
    @State private var open = false
    @Environment(\.prLink) private var prLink
    @Environment(\.stepRunning) private var stepRunning

    var body: some View {
        switch item.k {
        case "said":
            Markdown(text: PrLink.apply(item.text ?? "", prLink))
        case "you":
            YouBubble(text: item.text ?? "")
        case "think":
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Image(systemName: "sparkle").font(.system(size: 10))
                        Text("Thought it through").font(.fs(.footnote))
                        Image(systemName: open ? "chevron.up" : "chevron.down").font(.system(size: 9, weight: .bold))
                    }
                    .foregroundStyle(Color.fsDim)
                    if open { Text(item.text ?? "").font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineSpacing(2).textSelection(.enabled) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        case "info":
            QuietLine(text: item.text ?? "")
        case "changed":
            DiffChip(add: item.add ?? 0, del: item.del ?? 0, files: item.files)
        default:
            if item.nk != nil { NoteCallout(item: item) }
            else if let d = item.dg, d.drawable { DiagramCard(d: d, item: item.id, learn: item.learn).equatable() }
            else if let sub = item.sub { SubAgentView(item: item, sub: sub) }
            else if item.isCommand { CmdRow(item: item, live: stepRunning) }
            else { ToolRow(item: item).boxed() }
        }
    }
}

/// A live note the agent wrote while working, in its kind's colour.
struct NoteCallout: View {
    let item: Item
    private var label: String {
        switch item.nk {
        case "concept": "CONCEPT"
        case "decision": "DECISION"
        case "look": "HOW IT LOOKS"
        default: "WHY"
        }
    }

    var body: some View {
        let hue = Color.fsNote(item.nk)
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(label).font(.fs(.caption2).weight(.semibold)).tracking(0.5).foregroundStyle(hue)
                if let c = item.concept, !c.isEmpty { Text(c).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText) }
            }
            Text(item.what ?? "").font(.fs(.footnote)).foregroundStyle(Color.fsText).lineSpacing(2).textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(hue.opacity(0.09), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(hue.opacity(0.22)))
    }
}

/// Several tool calls in a row, as one line: what kinds of things it did. Tap to see each.
struct ToolGroup: View {
    let items: [Item]
    @State private var open = false

    private var live: Item? { items.last { $0.open == true } }
    private var errors: Int { items.filter { $0.err == true }.count }

    private var summary: String {
        var n: [String: Int] = [:]
        var order: [String] = []
        for it in items {
            let k: String
            switch it.name ?? "" {
            case "Read": k = "read"
            case "Edit", "MultiEdit", "Write", "NotebookEdit": k = "edit"
            case "Bash": k = "bash"
            case "Grep", "Glob": k = "search"
            case "WebFetch", "WebSearch": k = "web"
            case "TodoWrite": k = "plan"
            case "mcp__forkspace__recall", "mcp__forkspace__read_chat": k = "past"
            default: k = "other"
            }
            if n[k] == nil { order.append(k) }
            n[k, default: 0] += 1
        }
        func s(_ c: Int, _ one: String, _ many: String) -> String { c == 1 ? one : many.replacingOccurrences(of: "#", with: "\(c)") }
        let bits = order.map { k -> String in
            let c = n[k]!
            switch k {
            case "read": return s(c, "read a file", "read # files")
            case "edit": return s(c, "edited a file", "made # edits")
            case "bash": return s(c, "ran a command", "ran # commands")
            case "search": return s(c, "searched", "searched # times")
            case "web": return s(c, "looked something up", "looked up # pages")
            case "plan": return "updated the plan"
            case "past": return s(c, "looked through past work", "looked through past work # times")
            default: return s(c, "used a tool", "used # tools")
            }
        }
        let t = bits.joined(separator: ", ")
        return t.prefix(1).uppercased() + t.dropFirst()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "wrench.and.screwdriver").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.fsDim).frame(width: 18)
                    Text(summary).font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(1)
                    if errors > 0 {
                        Text("\(errors) failed").font(.fs(.caption2).weight(.semibold)).foregroundStyle(Color.fsDel)
                    }
                    Spacer(minLength: 4)
                    if live != nil { ProgressView().controlSize(.mini) }
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.fsDim.opacity(0.7))
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                ForEach(Array(items.enumerated()), id: \.offset) { _, it in
                    Rectangle().fill(Color.fsLine).frame(height: 1)
                    ToolRow(item: it).padding(.horizontal, 12).padding(.vertical, 8)
                }
            } else if let l = live {
                Rectangle().fill(Color.fsLine).frame(height: 1)
                ToolRow(item: l).padding(.horizontal, 12).padding(.vertical, 8)
            }
        }
        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsLine))
    }
}

/// One tool call: its name and what it touched. Tap for the edit or the output.
struct ToolRow: View {
    let item: Item
    @State private var open = false
    private var hasMore: Bool { item.out != nil || item.edit != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
            Button { if hasMore { withAnimation(.snappy) { open.toggle() } } } label: {
                HStack(spacing: 8) {
                    Image(systemName: Self.icon(item.name ?? ""))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(item.err == true ? Color.fsDel : Color.fsDim)
                        .frame(width: 18)
                    Text(item.name ?? "Tool").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim)
                    Text(item.what ?? "").font(.fsMono(.caption)).lineLimit(open ? nil : 1).truncationMode(.middle).foregroundStyle(Color.fsText)
                    Spacer(minLength: 0)
                    if item.open == true { ProgressView().controlSize(.mini) }
                    if hasMore { Image(systemName: open ? "chevron.up" : "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.fsDim.opacity(0.7)) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if item.open != true, item.name == "Bash", let c = item.cmd ?? item.what, !c.isEmpty, !c.hasSuffix("\n…") { RunButton(cmd: Shell.clean(c)) }
            }
            if !open, item.err == true, let why = Self.lastLine(item.out) {
                Text(why).font(.fsMono(.caption2)).foregroundStyle(Color.fsDel.opacity(0.9)).lineLimit(2).padding(.leading, 26)
            }
            if open {
                if let e = item.edit { EditView(edit: e) }
                if let o = item.out, !o.isEmpty { CodeBlock(code: o, lang: "output", maxHeight: 260) }
            }
        }
    }

    /// The last line of a failed tool's output: usually the reason.
    static func lastLine(_ out: String?) -> String? {
        out?.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.last { !$0.isEmpty }
            .map { $0.replacingOccurrences(of: #"</?tool_use_error>"#, with: "", options: .regularExpression) }
    }

    /// On its own, a tool sits in a quiet box like a group does.
    func boxed() -> some View {
        self.padding(.horizontal, 12).padding(.vertical, 9)
            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsLine))
    }

    static func icon(_ name: String) -> String {
        switch name {
        case "Bash": "terminal"
        case "Read": "doc.text"
        case "Edit", "MultiEdit": "pencil"
        case "Write": "doc.badge.plus"
        case "Grep", "Glob", "mcp__forkspace__recall", "mcp__forkspace__read_chat": "magnifyingglass"
        case "WebFetch", "WebSearch": "globe"
        case "TodoWrite": "checklist"
        case "Task", "Agent": "person.2"
        default: "wrench.and.screwdriver"
        }
    }
}

struct EditView: View {
    let edit: Edit
    var body: some View {
        ScrollView(.vertical) { HScroll {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(edit.old.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, l in
                    if !edit.old.isEmpty { line("-", String(l), .fsDel) }
                }
                ForEach(Array(edit.new.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, l in
                    line("+", String(l), .fsAdd)
                }
            }
            .padding(.vertical, 6)
        } }
        .frame(maxHeight: 260)
        .fixedSize(horizontal: false, vertical: true)
        .background(Color.fsRaised.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
    }

    private func line(_ mark: String, _ text: String, _ color: Color) -> some View {
        Text("\(mark) \(text)")
            .font(.fsMono(.caption))
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(color.opacity(0.1))
    }
}

struct SubAgentView: View {
    let item: Item
    let sub: SubAgent
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "person.2.fill").font(.fs(.caption)).foregroundStyle(Color.fsAccent)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.what?.isEmpty == false ? item.what! : "Sub-agent").font(.fs(.footnote).weight(.semibold)).lineLimit(1)
                        Text(status).font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer()
                    if sub.state == "running" { ProgressView().controlSize(.mini) }
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.fs(.caption2)).foregroundStyle(.tertiary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                if let t = sub.task { Text(t).font(.fs(.caption)).foregroundStyle(.secondary) }
                if let r = sub.report { Markdown(text: r, size: .footnote) }
            }
        }
        .padding(10)
        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsLine))
    }

    private var status: String {
        var bits: [String] = []
        switch sub.state {
        case "running": bits.append(sub.now ?? "Working")
        case "failed": bits.append("Failed")
        case "stopped": bits.append("Stopped")
        default: bits.append("Done")
        }
        if let n = sub.tools, n > 0 { bits.append("\(n) tool\(n == 1 ? "" : "s")") }
        if let d = Fmt.dur(sub.ms) { bits.append(d) }
        return bits.joined(separator: " · ")
    }
}

// MARK: - Plan

struct PlanView: View {
    let items: [PlanItem]
    var body: some View {
        List {
            if items.isEmpty { EmptyNote(icon: "checklist", title: "No plan yet").listRowBackground(Color.clear) }
            ForEach(Array(items.enumerated()), id: \.offset) { _, i in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: i.status == "completed" ? "checkmark.circle.fill" : i.status == "in_progress" ? "circle.dotted.circle" : "circle")
                        .foregroundStyle(i.status == "completed" ? Color.fsAdd : i.status == "in_progress" ? Color.fsAccent : Color.fsDim)
                    Text(i.text)
                        .font(.fs(.callout))
                        .strikethrough(i.status == "completed", color: Color.fsDim)
                        .foregroundStyle(i.status == "completed" ? Color.fsDim : Color.fsText)
                        .fontWeight(i.status == "in_progress" ? .semibold : .regular)
                }
                .fsRow()
            }
        }
        .listStyle(.insetGrouped)
        .fsList()
    }
}

/// One model ran out of usage, so trying again on it can't work: pick another and go on.
private struct OutOfUsage: View {
    @Environment(Link.self) private var link
    let agent: String
    let step: String
    let model: String
    @State private var models: [ModelChoice] = []
    @State private var picked: String?

    private var project: Project? { link.agents.first { $0.id == agent }.flatMap { link.project($0.project) } }
    /// Already switched in another chat: that one is ready to go.
    private var chosen: ModelChoice? {
        let want = picked ?? project?.model ?? ""
        return models.first { $0.value == want } ?? models.first { $0.value != "default" }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("\(model) is out of usage for now.", systemImage: "exclamationmark.triangle.fill").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDel)
            Text("Pick another model to carry on. \(project?.name ?? "This project") keeps it until you change it back.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            if let chosen {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { menu(chosen); go(chosen) }
                    VStack(alignment: .leading, spacing: 8) { menu(chosen); go(chosen) }
                }
            }
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.fsDel.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
        .task { link.models(outOf: model) { models = $0 } }
    }

    private func menu(_ chosen: ModelChoice) -> some View {
        Menu {
            Picker("Model", selection: Binding(get: { chosen.value }, set: { picked = $0 })) {
                ForEach(models) { Text($0.name).tag($0.value) }
            }
        } label: {
            HStack(spacing: 5) {
                Text(chosen.name).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10))
            }
            .modifier(Pill())
        }
    }

    private func go(_ chosen: ModelChoice) -> some View {
        Button { link.again(agent, step: step, model: chosen.value) } label: { Text("Switch and try again").lineLimit(1).modifier(Pill()) }.buttonStyle(.plain)
    }

}

private struct Pill: ViewModifier {
    func body(content: Content) -> some View {
        content.font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
            .padding(.horizontal, 12).padding(.vertical, 6).background(Color.fsRaised, in: Capsule())
    }
}

/// Claude Code is logged out on the Mac. Log in opens the browser there. Away from it, the link signs
/// you in on this phone and its page gives a code to send back. Then the agent starts again by itself.
private struct LoggedOut: View {
    @Environment(Link.self) private var link
    @Environment(\.openURL) private var openURL
    @State private var asked = false
    @State private var busy = false
    @State private var url: URL?
    @State private var code = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Claude Code is logged out on \(Machine.your).", systemImage: "exclamationmark.triangle.fill")
                .font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDel)
            Text(!asked ? "Log in and this agent starts again where it stopped." : url == nil ? "Finish logging in in \(Machine.your)'s browser. The agent starts again by itself." : "Not at \(Machine.your)? Log in here, then paste the code the page gives you. The agent starts again by itself.")
                .font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            if !asked {
                Button { start() } label: { Text(busy ? "Opening…" : "Log in").modifier(Pill()) }.buttonStyle(.plain).disabled(busy)
            } else if let url {
                Button { openURL(url) } label: { Label("Open the login page", systemImage: "arrow.up.right").modifier(Pill()) }.buttonStyle(.plain)
                HStack(spacing: 8) {
                    TextField("Paste the code", text: $code)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.send).onSubmit(sendCode)
                        .font(.fs(.footnote)).padding(.horizontal, 12).padding(.vertical, 6)
                        .background(Color.fsRaised, in: Capsule())
                    Button(action: sendCode) { Text("Send").modifier(Pill()) }.buttonStyle(.plain).disabled(code.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.fsDel.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
    }

    private func start() {
        busy = true
        link.login { u, done in
            busy = false
            guard !done else { return }
            url = u.flatMap(URL.init(string:))
            asked = true
        }
    }

    private func sendCode() {
        let c = code.trimmingCharacters(in: .whitespaces)
        guard !c.isEmpty else { return }
        link.loginCode(c)
        code = ""
    }
}
