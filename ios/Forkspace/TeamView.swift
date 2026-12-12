import SwiftUI

/// Team mode: a brief you approve, a build, then an adversary that tries to break it, in rounds.
struct TeamView: View {
    @Environment(Link.self) private var link
    let agent: String
    let team: Team?

    private let stages = ["understanding", "brief", "building", "challenging", "fixing", "done"]
    private let names = ["understanding": "Understand", "brief": "Brief", "building": "Build", "proving": "Prove", "challenging": "Challenge", "fixing": "Fix", "done": "Done"]

    var body: some View {
        List {
            if let team {
                Section {
                    progress(team.stage)
                    if let n = team.note { Text(n).font(.footnote).foregroundStyle(.secondary) }
                    buttons(team)
                }
                if let b = team.brief { brief(b, team) }
                ForEach(team.rounds.reversed(), id: \.n) { r in round(r) }
            } else {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Team mode").font(.headline)
                        Text("Your next message starts a team: it writes a brief for you to approve, builds it, then an adversary tries to break it, round after round, until it holds.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
    }

    private func progress(_ stage: String) -> some View {
        let at = stages.firstIndex(of: stage == "proving" ? "challenging" : stage) ?? -1
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 4) {
                ForEach(Array(stages.enumerated()), id: \.offset) { i, _ in
                    Capsule().fill(i <= at ? Color.purple : Color(.tertiarySystemFill)).frame(height: 5)
                }
            }
            HStack {
                Text(names[stage] ?? stage.capitalized).font(.subheadline.weight(.semibold))
                Spacer()
                if ["stuck", "paused", "stopped"].contains(stage) { Chip(text: stage.capitalized, color: .orange) }
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func buttons(_ t: Team) -> some View {
        if t.stage == "brief" {
            Button { link.team(agent, "approve") } label: { Label("Approve the brief and build", systemImage: "checkmark.seal.fill") }
            if (t.brief?.parts?.count ?? 0) > 1 {
                Button { link.team(agent, "approve", parallel: true) } label: { Label("Approve and build the parts at once", systemImage: "square.stack.3d.up") }
            }
        }
        if ["stuck", "paused", "stopped"].contains(t.stage) {
            Button { link.team(agent, "resume") } label: { Label("Carry on", systemImage: "play.fill") }
        } else if t.stage != "done" {
            Button(role: .destructive) { link.team(agent, "stop") } label: { Label("Stop the team", systemImage: "stop.fill") }
        }
    }

    private func brief(_ b: Brief, _ t: Team) -> some View {
        Section("Brief") {
            VStack(alignment: .leading, spacing: 6) {
                Text("Goal").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(b.goal)
            }
            if !b.approach.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Approach").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    ForEach(b.approach, id: \.self) { a in Text("• \(a)").font(.subheadline) }
                }
            }
            if !b.checks.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Done when").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    ForEach(b.checks, id: \.id) { c in
                        let ev = t.evidence?.first { $0.id == c.id }
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: ev?.status == "pass" ? "checkmark.circle.fill" : ev?.status == "fail" ? "xmark.circle.fill" : "circle")
                                .foregroundStyle(ev?.status == "pass" ? .green : ev?.status == "fail" ? .red : .secondary)
                            Text(c.text).font(.subheadline)
                        }
                    }
                }
            }
            if !b.outOfScope.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Not doing").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    ForEach(b.outOfScope, id: \.self) { a in Text("• \(a)").font(.subheadline).foregroundStyle(.secondary) }
                }
            }
            if !b.questions.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Open questions").font(.caption.weight(.semibold)).foregroundStyle(.orange)
                    ForEach(b.questions, id: \.self) { a in Text("• \(a)").font(.subheadline) }
                    Text("Answer them in a reply before you approve.").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func round(_ r: Round) -> some View {
        Section {
            HStack {
                Text(r.verdict == nil && r.busy == nil ? "Waiting" : "Verdict").font(.subheadline.weight(.semibold))
                Spacer()
                if let b = r.busy { Chip(text: b == "checks" ? "Running checks" : "Adversary at work", color: .blue) }
                if let v = r.verdict { Chip(text: v == "ship" ? "Ship it" : v == "fix" ? "Needs fixes" : "Rethink", color: v == "ship" ? .green : v == "fix" ? .orange : .red) }
            }
            if let s = r.summary { Text(s).font(.footnote).foregroundStyle(.secondary) }
            if let e = r.error { Label(e, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.red) }
            ForEach(Array(r.checks.enumerated()), id: \.offset) { _, c in
                HStack {
                    Image(systemName: c.skipped != nil ? "minus.circle" : c.ok ? "checkmark.circle.fill" : "xmark.circle.fill")
                        .foregroundStyle(c.skipped != nil ? Color.secondary : c.ok ? Color.green : Color.red)
                    Text(c.cmd).font(.caption.monospaced()).lineLimit(1)
                }
            }
            ForEach(Array(r.findings.enumerated()), id: \.offset) { _, f in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Chip(text: f.severity.capitalized, color: f.severity == "high" ? .red : f.severity == "medium" ? .orange : .secondary)
                        Text(f.sure).font(.caption).foregroundStyle(.secondary)
                        if !f.inScope { Text("· set aside").font(.caption).foregroundStyle(.tertiary) }
                    }
                    Text(f.what).font(.subheadline)
                    if let w = f.`where` { Text(w).font(.caption.monospaced()).foregroundStyle(.secondary) }
                }
                .padding(.vertical, 2)
            }
        } header: {
            Text("Round \(r.n)")
        }
    }
}

/// The pull request this agent opened: checks, review comments, conflicts, and a Fix it button.
struct PRView: View {
    @Environment(Link.self) private var link
    let agent: String
    let pr: PrSummary?
    let items: [PrItem]

    var body: some View {
        List {
            if let pr {
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Image(systemName: "arrow.triangle.pull").foregroundStyle(.blue)
                            Text("#\(pr.number)").font(.headline)
                            Spacer()
                            Chip(text: pr.label, color: pr.state == "MERGED" ? .purple : (pr.failing ?? 0) > 0 || pr.conflicts == true ? .red : .green)
                        }
                        HStack(spacing: 14) {
                            count(pr.passing, "passing", .green)
                            count(pr.failing, "failing", .red)
                            count(pr.pending, "running", .orange)
                            count(pr.comments, "comments", .secondary)
                        }
                    }
                    if let u = URL(string: pr.url) {
                        SwiftUI.Link(destination: u) { Label("Open on GitHub", systemImage: "safari") }
                    }
                    Button { link.pr(agent, "refresh") } label: { Label("Check again", systemImage: "arrow.clockwise") }
                    if pr.state != "MERGED" && pr.state != "CLOSED" && !items.isEmpty {
                        Button { link.pr(agent, "fix") } label: { Label("Fix what's wrong", systemImage: "wand.and.stars") }
                    }
                }
                if !items.isEmpty {
                    Section("What needs attention") {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, i in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 6) {
                                    Image(systemName: i.kind == "check" ? "xmark.octagon" : i.kind == "conflict" ? "arrow.triangle.merge" : i.kind == "bug" ? "ladybug" : "text.bubble")
                                        .foregroundStyle(i.kind == "comment" ? Color.blue : Color.red)
                                    Text(i.title).font(.subheadline.weight(.medium)).lineLimit(2)
                                }
                                if let p = i.path { Text(p + (i.line.map { ":\($0)" } ?? "")).font(.caption.monospaced()).foregroundStyle(.secondary) }
                                if let b = i.body { Text(b).font(.footnote).foregroundStyle(.secondary).lineLimit(6) }
                                if let w = i.who { Text(w).font(.caption).foregroundStyle(.tertiary) }
                            }
                        }
                    }
                }
            } else {
                EmptyNote(icon: "arrow.triangle.pull", title: "No pull request", text: "Use the + menu, Open a pull request.").listRowBackground(Color.clear)
            }
        }
        .listStyle(.insetGrouped)
    }

    private func count(_ n: Int?, _ label: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("\(n ?? 0)").font(.headline.monospacedDigit()).foregroundStyle((n ?? 0) > 0 ? color : .secondary)
            Text(label).font(.caption2).foregroundStyle(.secondary)
        }
    }
}
