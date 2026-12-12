import SwiftUI

// Small shared pieces: how each stage looks, cards, chips, and markdown.

struct StageStyle {
    let label: String
    let icon: String
    let color: Color

    static func of(_ stage: String) -> StageStyle {
        switch stage {
        case "needs": StageStyle(label: "Needs you", icon: "hand.raised.fill", color: .orange)
        case "working": StageStyle(label: "Working", icon: "circle.dotted", color: .blue)
        case "failed": StageStyle(label: "Failed", icon: "exclamationmark.triangle.fill", color: .red)
        case "ready": StageStyle(label: "Ready", icon: "checkmark.circle.fill", color: .green)
        default: StageStyle(label: "Done", icon: "checkmark", color: .secondary)
        }
    }
}

struct StageDot: View {
    let stage: String
    var size: CGFloat = 10
    @State private var pulse = false
    var body: some View {
        let s = StageStyle.of(stage)
        Circle()
            .fill(s.color)
            .frame(width: size, height: size)
            .overlay {
                if stage == "working" || stage == "needs" {
                    Circle().stroke(s.color.opacity(0.5), lineWidth: 2)
                        .scaleEffect(pulse ? 2.2 : 1)
                        .opacity(pulse ? 0 : 1)
                }
            }
            .onAppear {
                guard stage == "working" || stage == "needs" else { return }
                withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) { pulse = true }
            }
            .accessibilityLabel(s.label)
    }
}

struct StagePill: View {
    let stage: String
    var body: some View {
        let s = StageStyle.of(stage)
        HStack(spacing: 5) {
            if stage == "working" {
                ProgressView().controlSize(.mini).tint(s.color)
            } else {
                Image(systemName: s.icon).font(.caption2.weight(.bold))
            }
            Text(s.label).font(.caption.weight(.semibold))
        }
        .foregroundStyle(s.color)
        .padding(.horizontal, 9).padding(.vertical, 4)
        .background(s.color.opacity(0.13), in: Capsule())
    }
}

struct Chip: View {
    let text: String
    var icon: String?
    var color: Color = .secondary
    var body: some View {
        HStack(spacing: 4) {
            if let icon { Image(systemName: icon).font(.caption2.weight(.semibold)) }
            Text(text).font(.caption.weight(.medium)).lineLimit(1)
        }
        .foregroundStyle(color)
        .padding(.horizontal, 8).padding(.vertical, 3)
        .background(color.opacity(0.12), in: Capsule())
    }
}

struct DiffChip: View {
    let add: Int
    let del: Int
    var files: Int?
    var body: some View {
        HStack(spacing: 6) {
            if let files { Text("\(files) file\(files == 1 ? "" : "s")").foregroundStyle(.secondary) }
            Text("+\(add)").foregroundStyle(.green)
            Text("−\(del)").foregroundStyle(.red)
        }
        .font(.caption.monospacedDigit().weight(.medium))
    }
}

extension View {
    func card(padding: CGFloat = 14) -> some View {
        self.padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

enum Fmt {
    static func ago(_ ms: Double) -> String { ago(Date(timeIntervalSince1970: ms / 1000)) }
    static func ago(_ d: Date) -> String {
        let s = -d.timeIntervalSinceNow
        if s < 45 { return "now" }
        if s < 3600 { return "\(Int(s / 60))m" }
        if s < 86400 { return "\(Int(s / 3600))h" }
        if s < 7 * 86400 { return "\(Int(s / 86400))d" }
        return d.formatted(.dateTime.month(.abbreviated).day())
    }
    static func cost(_ c: Double?) -> String? {
        guard let c, c > 0 else { return nil }
        return c < 0.01 ? "<$0.01" : String(format: "$%.2f", c)
    }
    static func dur(_ ms: Double?) -> String? {
        guard let ms, ms > 0 else { return nil }
        let s = Int(ms / 1000)
        return s < 60 ? "\(s)s" : s < 3600 ? "\(s / 60)m \(s % 60)s" : "\(s / 3600)h \(s / 60 % 60)m"
    }
}

// MARK: - Markdown

/// Enough markdown for agent replies: headings, lists, quotes, code blocks, and inline marks.
struct Markdown: View {
    let text: String

    private enum Block: Hashable {
        case para(String)
        case heading(String, Int)
        case bullet(String, String)
        case quote(String)
        case code(String, String)
        case rule
    }

    private var blocks: [Block] {
        var out: [Block] = []
        var para: [String] = []
        var code: [String]?
        var lang = ""
        func flush() {
            if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))) }
            para = []
        }
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                if let c = code {
                    out.append(.code(c.joined(separator: "\n"), lang))
                    code = nil
                } else {
                    flush()
                    code = []
                    lang = String(line.dropFirst(3))
                }
                continue
            }
            if code != nil { code?.append(raw); continue }
            if line.isEmpty { flush(); continue }
            if line.hasPrefix("#") {
                flush()
                let level = line.prefix { $0 == "#" }.count
                out.append(.heading(String(line.dropFirst(level)).trimmingCharacters(in: .whitespaces), level))
            } else if line == "---" || line == "***" {
                flush()
                out.append(.rule)
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("+ ") {
                flush()
                let indent = raw.prefix { $0 == " " }.count >= 2 ? "◦" : "•"
                out.append(.bullet(indent, String(line.dropFirst(2))))
            } else if let r = line.range(of: #"^\d+[.)]\s"#, options: .regularExpression) {
                flush()
                out.append(.bullet(String(line[r]).trimmingCharacters(in: .whitespaces), String(line[r.upperBound...])))
            } else if line.hasPrefix(">") {
                flush()
                out.append(.quote(String(line.dropFirst()).trimmingCharacters(in: .whitespaces)))
            } else {
                para.append(line)
            }
        }
        if let c = code { out.append(.code(c.joined(separator: "\n"), lang)) }
        flush()
        return out
    }

    static func inline(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }

    @Environment(\.selectionActions) private var selecting

    /// One block of text. Where Ask is on, it's a selectable UIKit text so the menu can offer Ask.
    @ViewBuilder private func words(_ s: String, style: UIFont.TextStyle = .body, bold: Bool = false, color: UIColor = .label) -> some View {
        if selecting != nil {
            SelectableText(text: Self.inline(s), style: style, bold: bold, color: color)
        } else {
            Text(Self.inline(s)).fixedSize(horizontal: false, vertical: true)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                switch b {
                case let .para(s):
                    words(s)
                case let .heading(s, l):
                    words(s, style: l <= 1 ? .title3 : l == 2 ? .headline : .subheadline, bold: true)
                        .font(l <= 1 ? .title3.bold() : l == 2 ? .headline : .subheadline.bold()).padding(.top, 4)
                case let .bullet(mark, s):
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(mark).foregroundStyle(.secondary).monospacedDigit()
                        words(s)
                    }
                case let .quote(s):
                    words(s, color: .secondaryLabel)
                        .foregroundStyle(.secondary)
                        .padding(.leading, 10)
                        .overlay(alignment: .leading) { Rectangle().fill(.quaternary).frame(width: 3) }
                case let .code(s, lang):
                    CodeBlock(code: s, lang: lang)
                case .rule:
                    Divider()
                }
            }
        }
        .textSelection(.enabled)
    }
}

struct CodeBlock: View {
    let code: String
    var lang = ""
    var maxHeight: CGFloat? = 360
    @State private var copied = false
    @Environment(\.runCommand) private var runCommand
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(lang.isEmpty ? "code" : lang).font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                if let runCommand, Shell.runnable(code, lang: lang) {
                    Button { runCommand(Shell.clean(code)) } label: {
                        Label("Run", systemImage: "play.fill").font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Color.accentColor)
                    .padding(.trailing, 10)
                }
                Button {
                    UIPasteboard.general.string = code
                    copied = true
                } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc").font(.caption)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            ScrollView(.vertical) {
                HScroll {
                    Text(code)
                        .font(.system(.footnote, design: .monospaced))
                        .textSelection(.enabled)
                        .padding(.horizontal, 10).padding(.bottom, 10)
                }
            }
            .frame(maxHeight: maxHeight)
            .fixedSize(horizontal: false, vertical: true)
        }
        .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

/// The empty state for a list.
struct EmptyNote: View {
    let icon: String
    let title: String
    var text: String?
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: 34, weight: .light)).foregroundStyle(.tertiary)
            Text(title).font(.headline)
            if let text { Text(text).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center) }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 48)
        .padding(.horizontal, 24)
    }
}

/// Scrolls sideways when the content is wide; otherwise sits at the leading edge.
struct HScroll<Content: View>: View {
    @ViewBuilder let content: Content
    @State private var width: CGFloat = 0
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            content.frame(minWidth: width, alignment: .leading)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
}
