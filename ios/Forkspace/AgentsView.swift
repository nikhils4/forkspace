import SwiftUI

/// Allow or deny right from the list. Questions open the agent, they need more room.
struct QuickAnswer: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let agent: Agent
    let ask: Ask

    var body: some View {
        // Small pills under the text, not a slab of buttons: the row stays a row.
        HStack(spacing: 8) {
            if ask.question == true {
                pill("Answer", icon: "arrow.up.right", fill: Color.fsAccent) { router.open(.agent(agent.id)) }
            } else {
                pill("Deny", fill: nil) { link.answer(agent.id, step: ask.step, requestId: ask.requestId, decision: "deny") }
                pill("Allow", icon: "checkmark", fill: Color.fsAdd) {
                    Task {
                        guard await confirmOwner("Allow \(ask.tool) on \(Machine.your)") else { return }
                        link.answer(agent.id, step: ask.step, requestId: ask.requestId, decision: "allow")
                    }
                }
            }
            Spacer(minLength: 0)
        }
        // Saved lists can show a question that's been answered since, and one tap is enough.
        .disabled(link.answering(ask.requestId) || (!link.demo && link.stale))
        .opacity(link.answering(ask.requestId) ? 0.5 : 1)
        .padding(.leading, 58).padding(.trailing, 14)
        .padding(.bottom, 12)
    }

    private func pill(_ title: String, icon: String? = nil, fill: Color?, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let icon { Image(systemName: icon).font(.system(size: 11, weight: .bold)) }
                Text(title)
            }
            .font(.fs(.subheadline).weight(.semibold))
            .foregroundStyle(fill == nil ? Color.fsText : Color.white)
            .padding(.horizontal, 16).frame(height: 32)
            .background(fill ?? Color.fsRaised, in: Capsule())
            .overlay(Capsule().stroke(fill == nil ? Color.fsLine : Color.clear))
            .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(title)
    }
}

struct AgentRow: View {
    @Environment(Link.self) private var link
    let agent: Agent
    var showProject = true

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            StageDot(stage: agent.state).padding(.top, 6)
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline) {
                    Text(agent.title).font(.fs(.body).weight(.semibold)).lineLimit(2).multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    Text(Fmt.ago(agent.at)).font(.fs(.caption)).foregroundStyle(.tertiary)
                }
                if let ask = agent.ask, ask.question != true, let what = ask.what, !what.isEmpty {
                    HStack(spacing: 6) {
                        Text(ask.tool).font(.fs(.caption).weight(.semibold)).foregroundStyle(StageStyle.amber)
                        Text(what).font(.fsMono(.caption)).lineLimit(2).foregroundStyle(.primary)
                    }
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(StageStyle.amber.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                } else {
                    Text(agent.last).font(.fs(.subheadline)).foregroundStyle(.secondary).lineLimit(2).multilineTextAlignment(.leading)
                }
                meta
            }
        }
        .padding(14)
        .contentShape(Rectangle())
    }

    private var meta: some View {
        HStack(spacing: 6) {
            if showProject, let p = link.project(agent.project) {
                Label(p.name, systemImage: "folder").font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(1).labelStyle(.titleAndIcon)
            }
            if let t = agent.team { Chip(text: t == "next" ? "Team next" : "Team · \(t)", icon: "person.3.fill", color: .fsAccent) }
            if let pr = agent.pr { Chip(text: "#\(pr.number) \(pr.label)", icon: "arrow.triangle.pull", color: pr.state == "MERGED" ? .fsMerged : pr.bad ? .fsDel : .fsAccent) }
            if let k = agent.kept { Chip(text: k.mode == "commit" ? "Committed" : "In folder", icon: "checkmark", color: .fsAdd) }
            Spacer(minLength: 0)
            if let add = agent.add ?? (agent.files != nil ? 0 : nil), let del = agent.del ?? (agent.files != nil ? 0 : nil) { DiffChip(add: add, del: del) }
        }
    }
}

