import SwiftUI

/// Your comment on a line of an agent's change, or on a whole file. Kept on this phone until you send them.
struct Remark: Codable, Hashable, Identifiable {
    var id = UUID().uuidString
    let file: String
    /// The line in the new file, or in the old one when the line was removed. Nil: the whole file.
    let line: Int?
    var removed = false
    /// The line itself, so the agent knows exactly which one even after the file moves on.
    let code: String?
    var text: String
}

/// Comments waiting to go, per agent. They survive closing the app.
@MainActor @Observable final class Remarks {
    static let shared = Remarks()
    private(set) var byAgent: [String: [Remark]]

    private init() {
        byAgent = (UserDefaults.standard.data(forKey: "remarks")).flatMap { try? JSONDecoder().decode([String: [Remark]].self, from: $0) } ?? [:]
    }
    private func save() { UserDefaults.standard.set(try? JSONEncoder().encode(byAgent), forKey: "remarks") }

    func list(_ agent: String) -> [Remark] { byAgent[agent] ?? [] }
    func add(_ r: Remark, for agent: String) { byAgent[agent, default: []].append(r); save() }
    func remove(_ id: String, for agent: String) { byAgent[agent]?.removeAll { $0.id == id }; save() }
    func clear(_ agent: String) { byAgent[agent] = nil; save() }

    /// The comments under one diff line.
    func on(_ agent: String, file: String, line: Int?, removed: Bool, kind: Character) -> [Remark] {
        guard kind != "@", let line else { return [] }
        return list(agent).filter { $0.file == file && $0.line == line && $0.removed == removed }
    }

    /// One message with every comment, file by file, with the line it's about.
    func message(_ agent: String) -> String {
        let all = list(agent)
        var out = ["I left comments on your changes. Deal with each one, then tell me what you did for each."]
        for file in Array(NSOrderedSet(array: all.map(\.file))) as? [String] ?? [] {
            out.append("")
            out.append("`\(file)`")
            for r in all.filter({ $0.file == file }).sorted(by: { ($0.line ?? 0) < ($1.line ?? 0) }) {
                if let l = r.line {
                    let code = (r.code ?? "").trimmingCharacters(in: .whitespaces)
                    out.append("- Line \(l)\(r.removed ? " (removed)" : "")\(code.isEmpty ? "" : ", `\(code.prefix(120))`"): \(r.text)")
                } else {
                    out.append("- The whole file: \(r.text)")
                }
            }
        }
        return out.joined(separator: "\n")
    }
}

struct RemarkCard: View {
    let remark: Remark
    let remove: () -> Void
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "text.bubble.fill").font(.system(size: 12)).foregroundStyle(Color.fsAccent).padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                if remark.line == nil { Text("Whole file").font(.fs(.caption2).weight(.semibold)).foregroundStyle(Color.fsDim) }
                Text(remark.text).font(.fs(.footnote))
            }
            Spacer(minLength: 4)
            Button(action: remove) { Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.fsDim).frame(width: 24, height: 24) }
                .buttonStyle(.plain)
                .accessibilityLabel("Delete comment")
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Color.fsAccent.opacity(0.1), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Color.fsAccent.opacity(0.3)))
    }
}

/// Shown while you have comments waiting: send them all as one message, or drop them.
struct RemarksBar: View {
    @Environment(Link.self) private var link
    let agent: String
    @State private var confirmClear = false
    @State private var sending = false
    private var remarks: Remarks { .shared }

    var body: some View {
        let n = remarks.list(agent).count
        if n > 0 {
            HStack(spacing: 10) {
                Button { confirmClear = true } label: { Text("Clear").font(.fs(.subheadline)) }
                    .buttonStyle(.bordered).buttonBorderShape(.capsule)
                Button {
                    // Cleared once the Mac has them: a refusal keeps every comment.
                    sending = true
                    link.reply(agent, remarks.message(agent), failed: { sending = false }, sent: { sending = false; remarks.clear(agent) })
                } label: {
                    Text("Send \(n) comment\(n == 1 ? "" : "s") to the agent").font(.fs(.subheadline).weight(.semibold)).frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
                .disabled(sending)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            .background(Color.fsPage.shadow(.drop(color: .black.opacity(0.2), radius: 8, y: -2)))
            .confirmationDialog("Drop \(n) comment\(n == 1 ? "" : "s")?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Drop them", role: .destructive) { remarks.clear(agent) }
            }
        }
    }
}
