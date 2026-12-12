import SwiftUI

/// Team mode, opened from the team bar: where it stands, the brief, and every round.
struct TeamView: View {
    @Environment(Link.self) private var link
    let agent: String
    let team: Team?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let t = team {
                    head(t)
                    if let b = t.brief { brief(b, t) }
                    ForEach(t.rounds.reversed(), id: \.n) { r in round(r) }
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Team mode").font(.fs(.headline))
                        Text("It writes a brief for you to approve, builds it, runs your checks, then a fresh adversary tries to break it. Up to 3 rounds of fixes.")
                            .font(.fs(.subheadline)).foregroundStyle(Color.fsDim)
                    }
                    .card()
                }
            }
            .padding(16)
        }
        .background(Color.fsPage)
    }

    private func head(_ t: Team) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            TeamBar(agent: agent, team: t, stage: t.stage, chevron: false) {}
            if let n = t.note { Text(n).font(.fs(.footnote)).foregroundStyle(Color.fsDim) }
            if t.stage == "paused", let steps = t.handoff?.do, !steps.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(steps.enumerated()), id: \.offset) { _, s in
                        if Team.command(s) { CodeBlock(code: s.replacingOccurrences(of: "^\\$\\s+", with: "", options: .regularExpression), lang: "sh") }
                        else { Text(s).font(.fs(.subheadline)) }
                    }
                    Text("Done? Reply in the thread, or press Carry on. Either one runs the checks.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
            }
            HStack(spacing: 10) {
                if t.stage == "brief" && (t.brief?.parts?.count ?? 0) > 1 {
                    Button { link.team(agent, "approve", parallel: true) } label: { Label("Build \(t.brief!.parts!.count) parts at once", systemImage: "square.stack.3d.up") }
                        .buttonStyle(.bordered)
                }
                if !["stuck", "paused", "stopped", "done", "brief"].contains(t.stage) {
                    Button(role: .destructive) { link.team(agent, "stop") } label: { Label("Stop the team", systemImage: "stop.fill") }
                        .buttonStyle(.bordered)
                        .tint(Color.fsDel)
                }
            }
            .font(.fs(.subheadline).weight(.medium))
            .buttonBorderShape(.capsule)
        }
    }

    private func label(_ t: String, _ c: Color = .fsDim) -> some View {
        Text(t.uppercased()).font(.fs(.caption2).weight(.semibold)).tracking(0.6).foregroundStyle(c)
    }

    private func brief(_ b: Brief, _ t: Team) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            if !b.questions.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    label(t.stage == "brief" ? "Questions before it builds" : "It asked", StageStyle.amber)
                    ForEach(b.questions, id: \.self) { q in Markdown(text: "- " + q, size: .subheadline) }
                    if t.stage == "brief" { Text("Reply to answer. Approving goes with what it recommends.").font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                }
                .padding(12)
                .background(StageStyle.amber.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 6) {
                label("Goal")
                Markdown(text: b.goal, size: .subheadline)
            }
            if !b.approach.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    label("Approach")
                    Markdown(text: b.approach.map { "- " + $0 }.joined(separator: "\n"), size: .subheadline)
                }
            }
            if !b.checks.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    label("Done when")
                    ForEach(b.checks, id: \.id) { c in
                        let ev = t.evidence?.first { $0.id == c.id }
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Image(systemName: ev?.status == "pass" ? "checkmark.circle.fill" : ev?.status == "fail" ? "xmark.circle.fill" : "circle")
                                .font(.system(size: 13))
                                .foregroundStyle(ev?.status == "pass" ? Color.fsAdd : ev?.status == "fail" ? Color.fsDel : Color.fsDim)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.text).font(.fs(.subheadline))
                                if let p = ev?.proof, !p.isEmpty { Text(p).font(.fsMono(.caption2)).foregroundStyle(Color.fsDim).lineLimit(3) }
                            }
                        }
                    }
                }
            }
            if !b.outOfScope.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    label("Leaves alone")
                    Markdown(text: b.outOfScope.map { "- " + $0 }.joined(separator: "\n"), size: .subheadline)
                }
            }
        }
        .card()
    }

    private func round(_ r: Round) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Round \(r.n)").font(.fs(.subheadline).weight(.semibold))
                Spacer()
                if let b = r.busy { Chip(text: b == "checks" ? "Running checks" : "Adversary at work", color: .fsAccent) }
                if let v = r.verdict { Chip(text: v == "ship" ? "Ship it" : v == "fix" ? "Fix first" : "Rethink", color: v == "ship" ? .fsAdd : v == "fix" ? StageStyle.amber : .fsDel) }
            }
            if let s = r.summary { Text(s).font(.fs(.footnote)).foregroundStyle(Color.fsDim) }
            if let e = r.error { Label(e, systemImage: "exclamationmark.triangle").font(.fs(.footnote)).foregroundStyle(Color.fsDel) }
            ForEach(Array(r.checks.enumerated()), id: \.offset) { _, c in
                HStack(spacing: 8) {
                    Image(systemName: c.skipped != nil ? "minus.circle" : c.ok ? "checkmark.circle.fill" : "xmark.circle.fill")
                        .font(.system(size: 13))
                        .foregroundStyle(c.skipped != nil ? Color.fsDim : c.ok ? Color.fsAdd : Color.fsDel)
                    Text(c.cmd).font(.fsMono(.caption)).lineLimit(1)
                }
            }
            ForEach(Array(r.findings.enumerated()), id: \.offset) { _, f in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Chip(text: f.severity.capitalized, color: f.severity == "high" ? .fsDel : f.severity == "medium" ? StageStyle.amber : .fsDim)
                        Text(f.sure).font(.fs(.caption)).foregroundStyle(Color.fsDim)
                        if !f.inScope { Text("· set aside").font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                    }
                    Text(f.what).font(.fs(.subheadline))
                    if let w = f.`where` { Text(w).font(.fsMono(.caption)).foregroundStyle(Color.fsDim) }
                }
                .padding(.top, 2)
            }
        }
        .card()
    }
}

/// The pull request this agent opened: checks, review comments, conflicts, and a Fix it button.
struct PRView: View {
    @Environment(Link.self) private var link
    let agent: String
    let pr: PrSummary?
    let items: [PrItem]
    @State private var url = ""
    @State private var confirmUnlink = false
    @State private var checking = false

    private func check(quiet: Bool) {
        guard !checking else { return }
        checking = true
        link.pr(agent, "refresh", quiet: quiet) { _ in checking = false }
    }

    var body: some View {
        List { Group {
            if let pr {
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Image(systemName: "arrow.triangle.pull").foregroundStyle(.fsAccent)
                            if let u = URL(string: pr.url) {
                                SwiftUI.Link("#\(pr.number)", destination: u).font(.fs(.headline)).foregroundStyle(Color.fsAccent)
                            } else {
                                Text("#\(pr.number)").font(.fs(.headline))
                            }
                            Spacer()
                            Chip(text: pr.label, color: pr.state == "MERGED" ? .purple : (pr.failing ?? 0) > 0 || pr.conflicts == true ? .fsDel : .fsAdd)
                        }
                        HStack(spacing: 14) {
                            count(pr.passing, "passing", .fsAdd)
                            count(pr.failing, "failing", .fsDel)
                            count(pr.pending, "running", StageStyle.amber)
                            count(pr.comments, "comments", .secondary)
                        }
                    }
                    if let u = URL(string: pr.url) {
                        SwiftUI.Link(destination: u) { Label("Open on GitHub", systemImage: "safari") }
                    }
                    Button { check(quiet: false) } label: {
                        HStack {
                            Label(checking ? "Checking GitHub…" : "Check again", systemImage: "arrow.clockwise")
                            if checking { Spacer(); ProgressView().controlSize(.small) }
                        }
                    }
                    .disabled(checking)
                    if pr.state != "MERGED" && pr.state != "CLOSED" && !items.isEmpty {
                        Button { link.pr(agent, "fix") } label: { Label("Fix what's wrong", systemImage: "wand.and.stars") }
                    }
                    Button(role: .destructive) { confirmUnlink = true } label: { Label("Unlink", systemImage: "xmark.circle").foregroundStyle(Color.fsDel) }
                }
                if !items.isEmpty {
                    Section(header: Text("What needs attention").font(.fs(.footnote)).foregroundStyle(Color.fsDim)) {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, i in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 6) {
                                    Image(systemName: i.kind == "check" ? "xmark.octagon" : i.kind == "conflict" ? "arrow.triangle.merge" : i.kind == "bug" ? "ladybug" : "text.bubble")
                                        .foregroundStyle(i.kind == "comment" ? Color.fsAccent : Color.fsDel)
                                    Text(i.title).font(.fs(.subheadline).weight(.medium)).lineLimit(2)
                                }
                                if let p = i.path { Text(p + (i.line.map { ":\($0)" } ?? "")).font(.fsMono(.caption)).foregroundStyle(.secondary) }
                                // Review comments are markdown: code, lists and links read as they do on GitHub.
                                if let b = i.body { Markdown(text: b, size: .footnote) }
                                if let w = i.who { Text(w).font(.fs(.caption)).foregroundStyle(.tertiary) }
                                if let s = i.url, let u = URL(string: s) {
                                    SwiftUI.Link(destination: u) { Label("Open on GitHub", systemImage: "arrow.up.right.square") }.font(.fs(.caption))
                                }
                            }
                        }
                    }
                }
            } else {
                EmptyNote(icon: "arrow.triangle.pull", title: "No pull request", text: "Ask the agent to open one from ⋯, or link one that's already on GitHub.").listRowBackground(Color.clear)
                Section {
                    HStack(spacing: 8) {
                        TextField("https://github.com/you/repo/pull/12", text: $url)
                            .font(.fsMono(.footnote))
                            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        if url.isEmpty, UIPasteboard.general.hasURLs || UIPasteboard.general.hasStrings {
                            Button("Paste") { url = UIPasteboard.general.url?.absoluteString ?? UIPasteboard.general.string ?? "" }.font(.fs(.footnote).weight(.semibold))
                        }
                    }
                    Button { link.linkPr(agent, url: url.trimmingCharacters(in: .whitespacesAndNewlines)) { r in if r.ok { url = "" } } } label: { Label("Link this pull request", systemImage: "link") }
                        .disabled(!url.contains("/pull/"))
                } header: {
                    Text("Link one").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                } footer: {
                    Text("Forkspace then watches its checks and review comments, and Fix sends them to the agent.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
            }
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
        .confirmationDialog("Unlink this pull request?", isPresented: $confirmUnlink, titleVisibility: .visible) {
            Button("Unlink", role: .destructive) { link.linkPr(agent, url: nil) }
        } message: {
            Text("The pull request stays on GitHub. Forkspace stops watching it for this agent.")
        }
        .fsList()
        .onAppear { if let pr, pr.state != "MERGED", pr.state != "CLOSED" { check(quiet: true) } }
    }

    private func count(_ n: Int?, _ label: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("\(n ?? 0)").font(.fs(.headline).monospacedDigit()).foregroundStyle((n ?? 0) > 0 ? color : .secondary)
            Text(label).font(.fs(.caption2)).foregroundStyle(.secondary)
        }
    }
}

extension Team {
    /// A step that reads as a shell command rather than a sentence, same test as the desktop.
    static func command(_ s: String) -> Bool {
        s.range(of: #"^(\$\s+)?(\.{0,2}/|[a-z][\w.-]*(\s|$))"#, options: .regularExpression) != nil
            && s.range(of: #"^[a-z]+\s+(the|your|a|an|to|it|in|on)\b"#, options: [.regularExpression, .caseInsensitive]) == nil
    }
}
