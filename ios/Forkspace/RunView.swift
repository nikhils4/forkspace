import SwiftUI

// Run: a command goes to your Mac and runs in the agent's own terminal there, the same shell the
// desktop's Run button uses (it starts in the agent's folder and stays open). The phone shows what
// the terminal shows, with Stop.

enum Shell {
    private static let langs: Set<String> = ["", "sh", "bash", "zsh", "shell", "console", "terminal", "fish"]
    private static let starts = #"^\$?\s*(npm|npx|yarn|pnpm|bun|node|git|cd|ls|make|cargo|go|python3?|pip|uv|docker|curl|brew|deno|tsc|vite|pytest|bundle|rails|swift|xcodebuild|open|cat|mkdir|rm|cp|mv|chmod|export|source|\./)\b"#

    /// Shell code blocks only. One with no language counts when it reads like a short command.
    static func runnable(_ code: String, lang: String) -> Bool {
        let l = lang.trimmingCharacters(in: .whitespaces).lowercased()
        guard langs.contains(l) else { return false }
        if !l.isEmpty { return true }
        let lines = code.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n")
        return lines.count <= 3 && lines[0].range(of: starts, options: .regularExpression) != nil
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
                case "running": return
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
            .disabled(state == "running")
            .accessibilityLabel(state == "done" ? "Ran. Run again" : state == "failed" ? "Failed. Run again" : state == "running" ? "Running" : "Run this command")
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
}

struct RunSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let agent: String
    let target: RunTarget
    @State private var cmd = ""
    @State private var term: String?
    @State private var peek: RunPeek?
    @State private var starting = false
    /// Commands finished in that terminal before this run, and reads since it started.
    @State private var base = 0
    @State private var reads = 0
    @State private var poll: Task<Void, Never>?
    @FocusState private var typing: Bool

    /// This run is done once the shell counts one more finished command (with its exit code), or,
    /// in a shell without those marks, once nothing has been running for a few reads.
    private var busy: Bool {
        guard !starting else { return true }
        guard let p = peek, p.gone != true else { return false }
        if p.busy == true || p.running != nil { return true }
        return (p.finished ?? 0) <= base && reads < 4
    }
    private var exitCode: Int? { (peek?.finished ?? 0) > base ? peek?.lastExit : nil }
    private var project: String { link.agent(agent).flatMap { a in link.projects.first { $0.id == a.project }?.name } ?? "" }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                commandBox
                Divider()
                output
            }
            .background(Color.fsPage)
            .navigationTitle("Run on your Mac")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .safeAreaInset(edge: .bottom) { bar }
            .onAppear {
                cmd = target.cmd
                if cmd.isEmpty { typing = true }
                #if DEBUG
                if CommandLine.arguments.contains("-autorun") { run() }
                #endif
            }
            .onDisappear { poll?.cancel() }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private var commandBox: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "terminal").font(.fs(.caption))
                Text(project.isEmpty ? "This agent's terminal" : "\(project) · this agent's terminal").font(.fs(.caption))
                Spacer()
                status
            }
            .foregroundStyle(.secondary)
            TextField("npm test", text: $cmd, axis: .vertical)
                .font(.fsMono(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .lineLimit(1...6)
                .focused($typing)
                .disabled(busy)
                .onSubmit(run)
        }
        .padding(16)
    }

    @ViewBuilder private var status: some View {
        if starting {
            Text("Starting…").font(.fs(.caption))
        } else if let p = peek {
            if p.gone == true {
                Text("Terminal closed").font(.fs(.caption))
            } else if busy {
                HStack(spacing: 4) { ProgressView().controlSize(.mini); Text(p.running ?? "Running").font(.fs(.caption)) }
            } else if let e = exitCode {
                Label(e == 0 ? "Ran" : "Failed (\(e))", systemImage: e == 0 ? "checkmark.circle.fill" : "xmark.circle.fill")
                    .font(.fs(.caption).weight(.semibold))
                    .foregroundStyle(e == 0 ? .fsAdd : .fsDel)
            } else {
                Text("Done").font(.fs(.caption))
            }
        }
    }

    private var output: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let out = peek?.out, !out.isEmpty {
                        HScroll {
                            Text(out)
                                .font(.fsMono(.caption))
                                .textSelection(.enabled)
                                .padding(12)
                        }
                    } else if term != nil && !link.showCode {
                        Text("It's running in the terminal on your Mac. Output stays there while \"Show code on your phone\" is off.")
                            .font(.fs(.footnote)).foregroundStyle(.secondary).padding(16)
                    } else if term == nil {
                        Text("Runs in this agent's own terminal on your Mac, in its folder. The Mac's terminal panel opens on it too.")
                            .font(.fs(.footnote)).foregroundStyle(.secondary).padding(16)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
            }
            .onChange(of: peek?.out) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
        }
    }

    private var bar: some View {
        HStack(spacing: 10) {
            if busy, let term {
                Button(role: .destructive) { link.interrupt(term) } label: {
                    Label("Stop", systemImage: "stop.fill").frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered).tint(.fsDel)
            } else {
                Button(action: run) {
                    Label(term == nil ? "Run" : "Run again", systemImage: "play.fill").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(cmd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .controlSize(.large)
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(.bar)
    }

    private func run() {
        let c = cmd.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !c.isEmpty, !busy else { return }
        typing = false
        Task {
            if !link.demo { guard await confirmOwner("Run a command on your Mac", always: true) else { return } }
            starting = true
            link.run(agent, cmd: c) { t, b in
                starting = false
                guard let t else { return }
                term = t
                base = b
                reads = 0
                peek = nil
                watch(t)
            }
        }
    }

    /// Read the terminal about once a second while the sheet is open; slower once it's idle.
    private func watch(_ t: String) {
        poll?.cancel()
        poll = Task { @MainActor in
            var idle = 0
            while !Task.isCancelled {
                let p: RunPeek? = await withCheckedContinuation { k in link.peek(t) { k.resume(returning: $0) } }
                if Task.isCancelled { return }
                if let p { peek = p; reads += 1 }
                if p?.gone == true { return }
                idle = busy ? 0 : idle + 1
                try? await Task.sleep(for: .milliseconds(idle > 3 ? 3000 : 800))
            }
        }
    }
}
