import SwiftUI

/// What to explain: where the agent stands, everything it changed, or one file's change.
struct ExplainTarget: Identifiable, Hashable {
    let scope: String
    var file: String?
    var step: String?
    var id: String { "\(scope)|\(file ?? "")|\(step ?? "")" }
}

/// Plain words from the Mac, the same as the desktop's Explain buttons. Kept until the work changes.
struct ExplainSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let agent: String
    let target: ExplainTarget
    @State private var got: Explained?
    @State private var error: String?
    @State private var busy = false

    private var title: String {
        switch target.scope {
        case "thread": return "Where it stands"
        case "file": return (target.file as NSString?)?.lastPathComponent ?? "This file"
        default: return "What changed"
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let got { content(got) }
                    else if let error {
                        VStack(spacing: 12) {
                            Text(error).font(.fs(.subheadline)).foregroundStyle(Color.fsDim).multilineTextAlignment(.center)
                            Button("Try again") { load(fresh: false) }.buttonStyle(.bordered)
                        }
                        .frame(maxWidth: .infinity).padding(.top, 40)
                    } else {
                        VStack(spacing: 10) {
                            ProgressView()
                            Text(link.status == .online || link.demo ? "Reading the work. This takes a few seconds." : "Waits for \(Machine.your). It starts when it's back.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                        }
                        .frame(maxWidth: .infinity).padding(.top, 60)
                    }
                }
                .padding(16)
            }
            .background(Color.fsPage)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if got != nil { Button { load(fresh: true) } label: { Label("Again", systemImage: "arrow.clockwise") }.disabled(busy) }
                }
                ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() }.fontWeight(.semibold) }
            }
            .fsBars()
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .fsLook()
        .task { load(fresh: false) }
    }

    private func load(fresh: Bool) {
        busy = true
        error = nil
        if fresh { got = nil }
        link.explain(agent, scope: target.scope, file: target.file, step: target.step, fresh: fresh) { e, err in
            busy = false
            if let e { got = e } else { error = err ?? "Couldn't explain it." }
        }
    }

    @ViewBuilder private func content(_ e: Explained) -> some View {
        if e.scope == "thread" {
            block("You asked") { Text(e.asked ?? "").font(.fs(.body)) }
            if let done = e.done, !done.isEmpty {
                block("Done so far") { bullets(done) }
            }
            if let now = e.now, !now.isEmpty { block("Now") { Text(now).font(.fs(.body)) } }
            if let needs = e.needs, !needs.isEmpty {
                block("Needs from you") { Text(needs).font(.fs(.body)) }
            }
        } else {
            if let s = e.summary { Text(Markdown.inline(s, size: .body)).font(.fs(.body)).lineSpacing(3) }
            if let parts = e.parts, !parts.isEmpty {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, p in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(p.title).font(.fs(.subheadline).weight(.semibold))
                        Text(Markdown.inline(p.what, size: .subheadline)).font(.fs(.subheadline)).foregroundStyle(Color.fsText.opacity(0.9))
                        if let f = p.files, !f.isEmpty {
                            Text(f.joined(separator: "  ")).font(.fsMono(.caption)).foregroundStyle(Color.fsDim).lineLimit(3)
                        }
                    }
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
                }
            }
            if let pts = e.points, !pts.isEmpty { block("What it does") { bullets(pts) } }
            if let look = e.look, !look.isEmpty {
                block("Worth a look") {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(look.enumerated()), id: \.offset) { _, l in
                            VStack(alignment: .leading, spacing: 2) {
                                if let f = l.file { Text(f).font(.fsMono(.caption)).foregroundStyle(Color.fsAccent) }
                                Text(Markdown.inline(l.note, size: .subheadline)).font(.fs(.subheadline))
                            }
                        }
                    }
                }
            }
        }
    }

    private func block<C: View>(_ title: String, @ViewBuilder _ body: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title.uppercased()).font(.fs(.caption).weight(.semibold)).tracking(Look.shared.text == .mono ? 0 : 0.5).foregroundStyle(Color.fsDim)
            body()
        }
    }

    private func bullets(_ list: [String]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(list.enumerated()), id: \.offset) { _, t in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Circle().fill(Color.fsDim).frame(width: 4, height: 4).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 4 }
                    Text(Markdown.inline(t, size: .body)).font(.fs(.body))
                }
            }
        }
    }
}
