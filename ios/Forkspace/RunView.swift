import SwiftUI

// Run: a command goes to your Mac and runs in the agent's own terminal there, the same shell the
// desktop's Run button uses (it starts in the agent's folder and stays open). The phone shows what
// the terminal shows, with Stop.

enum Shell {
    private static let langs: Set<String> = ["", "sh", "bash", "zsh", "shell", "console", "terminal", "fish"]
    private static let starts = #"^\$?\s*(sudo\s+)?([A-Z_][A-Z0-9_]*=\S*\s+)*(\.{0,2}/|~/|(npm|npx|yarn|pnpm|bun|bunx|node|deno|tsx|git|gh|cd|ls|pwd|make|cmake|cargo|rustup|go|python3?|pip3?|uv|poetry|pipenv|conda|docker|docker-compose|podman|kubectl|helm|terraform|curl|wget|brew|tsc|vite|vitest|jest|playwright|eslint|prettier|pytest|bundle|rails|ruby|gem|rake|php|composer|swift|xcodebuild|xcrun|pod|flutter|dart|expo|eas|java|mvn|gradle|dotnet|open|code|cat|echo|printf|grep|rg|find|sed|awk|head|tail|touch|mkdir|rm|cp|mv|ln|chmod|chown|tar|unzip|zip|jq|kill|pkill|lsof|ps|env|which|export|source|unset|alias|ssh|scp|rsync|psql|mysql|sqlite3|redis-cli|mongosh|fly|flyctl|vercel|netlify|heroku|aws|gcloud|az|supabase|firebase|prisma|wrangler|turbo|nx|corepack|nvm|claude|ollama|launchctl|defaults)(\s|$))"#

    /// Shell code blocks only. One with no language counts when it reads like a command.
    static func runnable(_ code: String, lang: String) -> Bool {
        let l = lang.trimmingCharacters(in: .whitespaces).lowercased()
        guard langs.contains(l) else { return false }
        if !l.isEmpty { return true }
        let lines = code.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n")
        // Up to 12 lines, # comments skipped. Same rule as the Mac's.
        guard lines.count <= 12, let first = lines.first(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty && $0.range(of: #"^\s*#"#, options: .regularExpression) == nil }) else { return false }
        return first.range(of: starts, options: .regularExpression) != nil
    }

    /// Drop prompt marks ("$ npm test") and the output lines of a pasted session.
    static func clean(_ cmd: String) -> String {
        let lines = cmd.replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression).components(separatedBy: "\n")
        let marked = lines.filter { $0.range(of: #"^\s*\$ "#, options: .regularExpression) != nil }
        guard !marked.isEmpty else { return lines.joined(separator: "\n") }
        return marked.map { $0.replacingOccurrences(of: #"^\s*\$ "#, with: "", options: .regularExpression) }.joined(separator: "\n")
    }

    /// The same command however it was spaced or prompted. Same rule as the Mac's.
    static func norm(_ c: String) -> String {
        c.components(separatedBy: "\n")
            .map { $0.replacingOccurrences(of: #"^\s*\$\s+"#, with: "", options: .regularExpression) }
            .joined(separator: "\n")
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }
}

/// What ran in this agent's shells, from the Mac: Run buttons on the desktop or here, or typed.
struct RunLog: Codable, Hashable { let cmd: String; let at: Double; let state: String; var code: Int? }

extension EnvironmentValues {
    /// Every run the Mac knows for the open agent.
    @Entry var runLog: [RunLog] = []
    /// When the step these buttons sit in started: earlier runs were for an earlier ask.
    @Entry var runSince: Double = 0
}

/// Run, then Running, then a green Ran or a red Failed that stays, the same as the desktop's.
/// Ran or Failed asks once more before running again.
struct RunButton: View {
    @Environment(\.runCommand) private var runCommand
    @Environment(\.runLog) private var log
    @Environment(\.runSince) private var since
    let cmd: String
    /// Tapped here: Running until the Mac's own entry shows up.
    @State private var tapped: Double?
    @State private var again = false

    private var last: RunLog? {
        let text = Shell.norm(cmd)
        return log.filter { $0.at >= since && Shell.norm($0.cmd) == text }.max { $0.at < $1.at }
    }
    private var state: String {
        if let t = tapped, (last?.at ?? 0) < t - 2000, Date().timeIntervalSince1970 * 1000 - t < 15000 { return "running" }
        return last?.state ?? "idle"
    }

    var body: some View {
        if let runCommand {
            Button {
                switch state {
                // Running: show it in the terminal.
                case "running": runCommand(""); return
                case "done", "failed":
                    if !again {
                        again = true
                        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { again = false }
                        return
                    }
                default: break
                }
                again = false
                tapped = Date().timeIntervalSince1970 * 1000
                runCommand(cmd)
            } label: {
                HStack(spacing: 4) {
                    if again {
                        Image(systemName: "play.fill"); Text("Run again?")
                    } else {
                        switch state {
                        case "running": ProgressView().controlSize(.mini); Text("Running")
                        case "done": Image(systemName: "checkmark"); Text("Ran")
                        case "failed": Image(systemName: "xmark"); Text("Failed\(last?.code.map { " (\($0))" } ?? "")")
                        default: Image(systemName: "play.fill"); Text("Run")
                        }
                    }
                }
                .font(.fs(.caption).weight(.semibold))
                .foregroundStyle(again ? Color.fsAccent : state == "done" ? Color.fsAdd : state == "failed" ? Color.fsDel : state == "running" ? Color.fsDim : Color.fsAccent)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(state == "done" ? "Ran. Run again" : state == "failed" ? "Failed. Run again" : state == "running" ? "Running. Show the terminal" : "Run this command")
            .animation(.snappy, value: state)
            .animation(.snappy, value: again)
        }
    }
}

private struct RunCommandKey: EnvironmentKey { static let defaultValue: ((String) -> Void)? = nil }
extension EnvironmentValues {
    /// Set where the Mac lets this phone run commands: code blocks show Run.
    var runCommand: ((String) -> Void)? {
        get { self[RunCommandKey.self] }
        set { self[RunCommandKey.self] = newValue }
    }
}

struct RunTarget: Identifiable, Hashable {
    let id = UUID()
    var cmd: String
    /// A Run button from the project's settings: it runs at once, like the desktop's.
    var now = false
}

/// The agent's terminal on the Mac, and every other one in its project: pick one at the top, read each
/// command as its own card, type at the bottom. Closing it loses nothing: open it again from ⋯ → Terminal.
struct RunSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let agent: String
    let target: RunTarget
    @State private var cmd = ""
    /// The terminal shown. nil: this agent's own, made by the first run.
    @State private var term: String?
    /// The project's terminals. nil from a Mac before 0.185.
    @State private var terms: [TermItem]?
    @State private var peek: RunPeek?
    @State private var starting = false
    /// Commands finished there before the one sent from here, and reads since.
    @State private var base = 0
    @State private var reads = 0
    @State private var sent = false
    /// Commands and answers sent from this sheet.
    @State private var sentCount = 0
    @State private var poll: Task<Void, Never>?
    @AppStorage("termWrap") private var wrap = true
    /// Cards shown in full.
    @State private var whole: Set<String> = []
    /// Keep the newest output in view, until you scroll up to read.
    @State private var follow = true
    @State private var confirmRestart = false
    @FocusState private var typing: Bool

    private var current: TermItem? { terms?.first { $0.id == term } }
    private var busy: Bool {
        if starting { return true }
        guard let p = peek, p.gone != true else { return false }
        if p.busy == true || p.running != nil { return true }
        return sent && (p.finished ?? 0) <= base && reads < 4
    }
    private var gone: Bool { term != nil && (peek?.gone == true || peek?.exited != nil) }
    private var canType: Bool { !cmd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !starting && !gone }
    private var title: String { current?.label ?? "This agent" }
    private var allText: String {
        guard let p = peek else { return "" }
        if let b = p.blocks { return ([p.before ?? ""] + b.map { "$ \($0.cmd)\n\($0.out)" }).filter { !$0.isEmpty }.joined(separator: "\n\n") }
        return p.out ?? ""
    }

    var body: some View {
        NavigationStack {
            output
                .background(Color.fsPage)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                    ToolbarItem(placement: .principal) { picker }
                    ToolbarItem(placement: .primaryAction) { more }
                }
                .safeAreaInset(edge: .bottom) { bar }
                .onAppear {
                    cmd = target.cmd
                    if cmd.isEmpty { typing = true }
                    watch()
                    if target.now, !cmd.isEmpty { run() }
                    #if DEBUG
                    if CommandLine.arguments.contains("-autorun") { run() }
                    #endif
                }
                .onDisappear { poll?.cancel() }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .confirmationDialog("Restart this terminal?", isPresented: $confirmRestart, titleVisibility: .visible) {
            Button("Restart", role: .destructive, action: restart)
        } message: {
            Text("What runs in it stops, and a fresh shell opens in the same folder.")
        }
    }

    // MARK: top

    @ViewBuilder private var picker: some View {
        let label = HStack(spacing: 6) {
            Circle().fill(dot).frame(width: 7, height: 7)
            Text(title).font(.fs(.headline)).lineLimit(1)
            if terms != nil { Image(systemName: "chevron.down").font(.fs(.caption2).weight(.bold)).foregroundStyle(Color.fsDim) }
        }
        .foregroundStyle(Color.fsText)
        if let terms {
            Menu {
                Section("Terminals on \(Machine.your)") {
                    if !terms.contains(where: { $0.mine == true }) {
                        Button { pick(nil) } label: { Label("This agent", systemImage: term == nil ? "checkmark" : "terminal") }
                    }
                    ForEach(terms) { t in
                        Button { pick(t.id) } label: {
                            Label(t.label + (t.exited != nil ? " · closed" : t.busy == true || t.running != nil ? " · running" : t.lastExit.map { $0 != 0 ? " · failed" : "" } ?? ""),
                                  systemImage: t.id == term ? "checkmark" : "terminal")
                        }
                    }
                }
            } label: { label }
            .accessibilityLabel("Terminal: \(title). Pick another")
        } else {
            label
        }
    }

    private var dot: Color {
        if gone { return .fsDim }
        if busy { return .fsAccent }
        if let e = peek?.lastExit, (peek?.finished ?? 0) > 0 { return e == 0 ? .fsAdd : .fsDel }
        return .fsDim.opacity(0.5)
    }

    private var more: some View {
        Menu {
            Button { wrap.toggle() } label: { Label(wrap ? "Don't wrap lines" : "Wrap lines", systemImage: "text.alignleft") }
            if !allText.isEmpty {
                Button { UIPasteboard.general.string = allText } label: { Label("Copy all output", systemImage: "doc.on.doc") }
            }
            if terms != nil, let term {
                if !gone {
                    Button {
                        link.clearTerm(term, agent: agent)
                        peek?.blocks = []; peek?.before = ""; peek?.out = ""; whole = []
                    } label: { Label("Clear", systemImage: "eraser") }
                }
                Button(role: .destructive) { confirmRestart = true } label: { Label("Restart terminal", systemImage: "arrow.clockwise") }
            }
        } label: {
            Image(systemName: "ellipsis.circle")
        }
        .accessibilityLabel("More")
    }

    // MARK: output

    private var output: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if term != nil && !link.showCode {
                        note("It runs in the terminal on \(Machine.your). Output stays there while \"Show code on your phone\" is off.")
                    } else if let p = peek, term != nil {
                        if let b = p.before, !b.isEmpty { outText(b, dim: true).padding(.horizontal, 4) }
                        if let blocks = p.blocks {
                            ForEach(Array(blocks.enumerated()), id: \.offset) { i, b in card(i, b, last: i == blocks.count - 1) }
                            if blocks.isEmpty && (p.before ?? "").isEmpty { note("Nothing here yet. Type a command below.") }
                        } else if let out = p.out, !out.isEmpty {
                            outText(out).padding(.horizontal, 4)
                        }
                    } else if term == nil {
                        note("Runs in this agent's own terminal on \(Machine.your), in its folder. The Mac's terminal panel opens on it too.")
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(12)
            }
            .scrollDismissesKeyboard(.interactively)
            .simultaneousGesture(DragGesture(minimumDistance: 12).onChanged { g in if g.translation.height > 0 { follow = false } })
            .onChange(of: peek) { _, _ in if follow { proxy.scrollTo("end", anchor: .bottom) } }
            .overlay(alignment: .bottom) {
                if !follow {
                    Button {
                        follow = true
                        withAnimation(.snappy) { proxy.scrollTo("end", anchor: .bottom) }
                    } label: {
                        Label("Latest", systemImage: "arrow.down").font(.fs(.caption).weight(.semibold))
                            .padding(.horizontal, 12).padding(.vertical, 7)
                            .background(.regularMaterial, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .padding(.bottom, 8)
                }
            }
        }
    }

    private func note(_ s: String) -> some View {
        Text(s).font(.fs(.footnote)).foregroundStyle(Color.fsDim).padding(4)
    }

    @ViewBuilder private func outText(_ s: String, dim: Bool = false) -> some View {
        let t = Text(s).font(.fsMono(.caption)).lineSpacing(2).foregroundStyle(dim ? Color.fsDim : Color.fsText).textSelection(.enabled)
        if wrap { t.frame(maxWidth: .infinity, alignment: .leading) } else { HScroll { t.fixedSize(horizontal: true, vertical: false) } }
    }

    /// One command: what you ran, how it ended, and what it printed (the last 40 lines until you ask for all).
    private func card(_ i: Int, _ b: TermBlock, last: Bool) -> some View {
        let lines = b.out.split(separator: "\n", omittingEmptySubsequences: false)
        let key = Self.key(b)
        let cut = lines.count > 40 && !whole.contains(key)
        let failed = (b.exit ?? 0) != 0
        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                Text("$").font(.fsMono(.footnote).weight(.bold)).foregroundStyle(Color.fsDim)
                Text(b.cmd).font(.fsMono(.footnote).weight(.semibold)).foregroundStyle(Color.fsText).lineLimit(4)
                Spacer(minLength: 4)
                if let e = b.exit {
                    Label(e == 0 ? "Ran" : "Failed (\(e))", systemImage: e == 0 ? "checkmark" : "xmark")
                        .font(.fs(.caption2).weight(.semibold)).foregroundStyle(e == 0 ? Color.fsAdd : Color.fsDel)
                } else if last && busy {
                    HStack(spacing: 4) { ProgressView().controlSize(.mini); Text("Running").font(.fs(.caption2)) }.foregroundStyle(Color.fsDim)
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
            if !b.out.isEmpty {
                Rectangle().fill(Color.fsLine).frame(height: 1)
                if cut {
                    Button { whole.insert(key) } label: {
                        Text("Show all \(lines.count) lines").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsAccent)
                    }
                    .buttonStyle(.plain).padding(.horizontal, 12).padding(.top, 8)
                }
                outText(cut ? lines.suffix(40).joined(separator: "\n") : b.out).padding(12)
            }
        }
        .background(Color.fsRaised.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(failed ? Color.fsDel.opacity(0.45) : Color.fsLine, lineWidth: 1))
        .contextMenu {
            Button { UIPasteboard.general.string = b.cmd } label: { Label("Copy command", systemImage: "doc.on.doc") }
            if !b.out.isEmpty { Button { UIPasteboard.general.string = b.out } label: { Label("Copy output", systemImage: "doc.on.clipboard") } }
            Button { cmd = b.cmd; typing = true } label: { Label("Run again", systemImage: "arrow.counterclockwise") }
        }
    }

    /// A card's own key, so Show all stays on it when older ones scroll off.
    private static func key(_ b: TermBlock) -> String { "\(b.cmd)\u{0}\(b.out.prefix(120))" }

    // MARK: bottom

    private var bar: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Color.fsLine).frame(height: 1)
            if gone {
                HStack {
                    Text("This terminal has closed.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                    Spacer()
                    Button("Restart", action: restart).font(.fs(.footnote).weight(.semibold))
                }
                .padding(.horizontal, 16).padding(.top, 10)
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(busy ? "Answer the program" : "Type a command", text: $cmd, axis: .vertical)
                    .font(.fsMono(.subheadline))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .lineLimit(1...5)
                    .focused($typing)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(Color.fsRaised, in: RoundedRectangle(cornerRadius: 20))
                    .disabled(gone)
                if busy, let term {
                    Button { link.interrupt(term, agent: agent) } label: {
                        Image(systemName: "stop.fill").font(.system(size: 14, weight: .bold))
                            .frame(width: 40, height: 40).background(Color.fsDel, in: Circle()).foregroundStyle(.white)
                    }
                    .accessibilityLabel("Stop")
                }
                Button(action: run) {
                    Image(systemName: busy ? "return" : "play.fill").font(.system(size: 15, weight: .bold))
                        .frame(width: 40, height: 40).background(canType ? Color.fsAccent : Color.fsLine, in: Circle()).foregroundStyle(.white)
                }
                .disabled(!canType)
                .accessibilityLabel(busy ? "Send to the program" : "Run")
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
        }
        .background(.bar)
    }

    // MARK: doing

    private func pick(_ id: String?) {
        guard id != term else { return }
        term = id
        peek = nil
        whole = []
        sent = false
        follow = true
        watch()
    }

    private func run() {
        let c = cmd.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canType else { return }
        Task {
            if !link.demo { guard await confirmOwner("Run a command on \(Machine.your)", always: true) else { return } }
            // Something runs there now: what you typed here is its answer. A command brought from the chat always runs as one.
            if busy, let term, terms != nil, !(sentCount == 0 && c == target.cmd.trimmingCharacters(in: .whitespacesAndNewlines)) {
                link.act(["op": "termInput", "term": term, "agent": agent, "text": c], quiet: true)
                sentCount += 1
                cmd = ""
                return
            }
            starting = true
            follow = true
            link.run(agent, cmd: c, term: terms != nil ? term : nil) { t, b in
                starting = false
                guard let t else { return }
                if t != term { peek = nil; whole = [] }
                term = t
                base = b
                reads = 0
                sent = true
                sentCount += 1
                cmd = ""
                watch()
            }
        }
    }

    private func restart() {
        guard let t = term else { return }
        link.restartTerm(t, agent: agent) { next in
            guard let next else { return }
            term = next
            peek = nil
            whole = []
            sent = false
            watch()
        }
    }

    /// Read the terminal about once a second while it's open, slower once it's idle, and the list now and then.
    private func watch() {
        poll?.cancel()
        poll = Task { @MainActor in
            var idle = 0
            var tick = 0
            while !Task.isCancelled {
                if tick % 6 == 0 {
                    let list: [TermItem]? = await withCheckedContinuation { k in link.terms(agent) { k.resume(returning: $0) } }
                    if Task.isCancelled { return }
                    // A failed read keeps what it had: a hiccup mustn't switch the terminal under you.
                    if let list { terms = list }
                    // Opened again later: show its own terminal as it is now.
                    if term == nil, !starting, let mine = list?.first(where: { $0.mine == true && $0.exited == nil }) { term = mine.id }
                }
                tick += 1
                if let t = term {
                    let p: RunPeek? = await withCheckedContinuation { k in link.peek(t, agent: agent) { k.resume(returning: $0) } }
                    if Task.isCancelled { return }
                    if t == term, let p { peek = p; reads += 1 }
                }
                idle = busy ? 0 : idle + 1
                try? await Task.sleep(for: .milliseconds(idle > 3 ? 2500 : 800))
            }
        }
    }
}
