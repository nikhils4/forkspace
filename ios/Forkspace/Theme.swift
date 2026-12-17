import SwiftUI

// Small shared pieces: how each stage looks, cards, chips, and markdown.

struct StageStyle {
    let label: String
    let icon: String
    let color: Color

    static let amber = Color(red: 0.93, green: 0.6, blue: 0.2)

    static func of(_ stage: String) -> StageStyle {
        switch stage {
        case "needs": StageStyle(label: "Needs you", icon: "hand.raised.fill", color: amber)
        case "working": StageStyle(label: "Working", icon: "circle.dotted", color: .fsAccent)
        case "failed": StageStyle(label: "Failed", icon: "exclamationmark.triangle.fill", color: .fsDel)
        case "ready": StageStyle(label: "Ready", icon: "checkmark.circle.fill", color: .fsAdd)
        case "idle": StageStyle(label: "Idle", icon: "circle", color: .fsDim)
        default: StageStyle(label: "Done", icon: "checkmark", color: .fsDim)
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
                Image(systemName: s.icon).font(.fs(.caption2).weight(.bold))
            }
            Text(s.label).font(.fs(.caption).weight(.semibold))
        }
        .foregroundStyle(s.color)
        .padding(.horizontal, 9).padding(.vertical, 4)
        .background(s.color.opacity(0.13), in: Capsule())
    }
}

struct Chip: View {
    let text: String
    var icon: String?
    var color: Color = .fsDim
    var body: some View {
        HStack(spacing: 4) {
            if let icon { Image(systemName: icon).font(.fs(.caption2).weight(.semibold)) }
            Text(text).font(.fs(.caption).weight(.medium)).lineLimit(1)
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
            if let files { Text("\(files) file\(files == 1 ? "" : "s")").foregroundStyle(Color.fsDim) }
            Text("+\(add.formatted())").foregroundStyle(Color.fsAdd)
            Text("−\(del.formatted())").foregroundStyle(Color.fsDel)
        }
        .font(.fs(.caption).monospacedDigit().weight(.medium))
        .lineLimit(1)
        .fixedSize()
    }
}

extension View {
    func card(padding: CGFloat = 14) -> some View {
        self.padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.fsLine.opacity(0.7)))
    }
}

enum Fmt {
    /// "10:42", or the day when it's older.
    static func at(_ d: Date?) -> String {
        guard let d else { return "before" }
        return Calendar.current.isDateInToday(d) ? d.formatted(date: .omitted, time: .shortened) : d.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }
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

/// Agent replies: headings, lists (with checkboxes), quotes, tables, code blocks and inline marks.
struct Markdown: View {
    let text: String
    /// The reading size. Replies read at callout; side notes go smaller.
    var size: Font.TextStyle = .callout

    enum Block: Hashable {
        case para(String)
        case heading(String, Int)
        case bullet(String, String, Int)
        case check(Bool, String, Int)
        case quote(String)
        case code(String, String)
        case table([String], [[String]], [String])
        case rule
    }

    /// A reply is drawn again whenever its page updates, which is three times a second while an
    /// agent works. Its words rarely change: parse each text once and keep the result.
    static func blocks(_ text: String) -> [Block] {
        if let hit = blockMemo[text] { return hit }
        let b = parse(text)
        blockMemo[text] = b
        return b
    }
    private static let blockMemo = Memo<[Block]>()
    private static let inlineMemo = Memo<AttributedString>()

    private static func parse(_ text: String) -> [Block] {
        var out: [Block] = []
        var para: [String] = []
        var quote: [String] = []
        var code: [String]?
        var lang = ""
        var table: [String] = []
        func flush() {
            if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))) }
            para = []
            if !quote.isEmpty { out.append(.quote(quote.joined(separator: "\n"))) }
            quote = []
            if !table.isEmpty {
                out.append(contentsOf: Self.table(table))
                table = []
            }
        }
        var prevBlank = false
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            let wasBlank = prevBlank
            prevBlank = line.isEmpty
            if line.hasPrefix("```") || line.hasPrefix("~~~") {
                if let c = code {
                    out.append(.code(c.joined(separator: "\n"), lang))
                    code = nil
                } else {
                    flush()
                    code = []
                    lang = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                }
                continue
            }
            if code != nil { code?.append(raw); continue }
            if line.hasPrefix("|") {
                if !para.isEmpty || !quote.isEmpty { let t = table; table = []; flush(); table = t }
                table.append(line)
                continue
            }
            if !table.isEmpty { flush() }
            if line.isEmpty { flush(); continue }
            let depth = min(3, raw.prefix { $0 == " " || $0 == "\t" }.count / 2)
            if line.hasPrefix(">") {
                if !para.isEmpty { let q = quote; quote = []; flush(); quote = q }
                quote.append(String(line.dropFirst()).trimmingCharacters(in: .whitespaces))
                continue
            }
            if !quote.isEmpty { flush() }
            if line.hasPrefix("#") {
                flush()
                let level = line.prefix { $0 == "#" }.count
                out.append(.heading(String(line.dropFirst(level)).trimmingCharacters(in: .whitespaces), level))
            } else if line.range(of: #"^(-{3,}|\*{3,}|_{3,})$"#, options: .regularExpression) != nil {
                flush()
                out.append(.rule)
            } else if let r = line.range(of: #"^[-*+] \[( |x|X)\] "#, options: .regularExpression) {
                flush()
                out.append(.check(line[r].lowercased().contains("x"), String(line[r.upperBound...]), depth))
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("+ ") {
                flush()
                out.append(.bullet(depth == 0 ? "•" : "◦", String(line.dropFirst(2)), depth))
            } else if let r = line.range(of: #"^\d+[.)]\s"#, options: .regularExpression) {
                flush()
                out.append(.bullet(String(line[r]).trimmingCharacters(in: .whitespaces), String(line[r.upperBound...]), depth))
            } else if para.isEmpty, raw.prefix(while: { $0 == " " || $0 == "\t" }).count >= 2 || !wasBlank, let last = out.last, case let .bullet(mark, s, d) = last {
                // A list item's next lines (indented, or straight after it) stay in that item.
                out[out.count - 1] = .bullet(mark, s + "\n" + line, d)
            } else if para.isEmpty, raw.prefix(while: { $0 == " " || $0 == "\t" }).count >= 2 || !wasBlank, let last = out.last, case let .check(done, s, d) = last {
                out[out.count - 1] = .check(done, s + "\n" + line, d)
            } else {
                para.append(line)
            }
        }
        if let c = code { out.append(.code(c.joined(separator: "\n"), lang)) }
        flush()
        return out
    }

    /// Pipe rows to a table. Without a separator row (|---|) they are only text.
    private static func table(_ rows: [String]) -> [Block] {
        func cells(_ l: String) -> [String] {
            var t = l.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("|") { t.removeFirst() }
            if t.hasSuffix("|") && !t.hasSuffix("\\|") { t.removeLast() }
            var out: [String] = [], cur = "", esc = false
            for ch in t {
                if esc { cur.append(ch); esc = false; continue }
                if ch == "\\" { esc = true; continue }
                if ch == "|" { out.append(cur.trimmingCharacters(in: .whitespaces)); cur = "" } else { cur.append(ch) }
            }
            out.append(cur.trimmingCharacters(in: .whitespaces))
            return out
        }
        let isSep = { (l: String) in cells(l).allSatisfy { $0.range(of: #"^:?-{1,}:?$"#, options: .regularExpression) != nil } }
        guard rows.count >= 2, isSep(rows[1]) else { return [.para(rows.joined(separator: "\n"))] }
        let head = cells(rows[0])
        let align = cells(rows[1]).map { $0.hasSuffix(":") ? ($0.hasPrefix(":") ? "c" : "r") : "l" }
        let body = rows.dropFirst(2).map { r -> [String] in
            var c = cells(r)
            if c.count < head.count { c += Array(repeating: "", count: head.count - c.count) }
            return Array(c.prefix(head.count))
        }
        return [.table(head, body, align)]
    }

    /// Inline marks, with code in the code font on a soft panel and links in the accent.
    static func inline(_ s: String, size: Font.TextStyle = .callout) -> AttributedString {
        let code = Look.shared.font(smaller(size), mono: true)
        let key = "\(size)|\(code.hashValue)|\(Color.fsRaised.hashValue)|\(Color.fsAccent.hashValue)|\(s)"
        if let hit = inlineMemo[key] { return hit }
        let a = marks(s, size: size, code: code)
        inlineMemo[key] = a
        return a
    }

    private static func marks(_ s: String, size: Font.TextStyle, code: Font) -> AttributedString {
        var a = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
        for run in a.runs {
            if run.inlinePresentationIntent?.contains(.code) == true {
                a[run.range].font = code
                a[run.range].backgroundColor = Color.fsRaised
            }
            if run.link != nil { a[run.range].foregroundColor = Color.fsAccent }
        }
        return a
    }

    static func smaller(_ s: Font.TextStyle) -> Font.TextStyle {
        switch s {
        case .body: .callout
        case .callout: .subheadline
        case .subheadline: .footnote
        case .footnote: .caption
        default: .caption2
        }
    }

    @Environment(\.selectionActions) private var selecting

    /// One block of text. Where Ask is on, it's a selectable UIKit text so the menu can offer Ask.
    @ViewBuilder private func words(_ s: String, style: Font.TextStyle? = nil, bold: Bool = false, dim: Bool = false) -> some View {
        let st = style ?? size
        if selecting != nil {
            SelectableText(text: Self.inline(s, size: st), style: st, bold: bold, dim: dim)
        } else {
            Text(Self.inline(s, size: st))
                .font(.fs(st).weight(bold ? .semibold : .regular))
                .foregroundStyle(dim ? Color.fsDim : Color.fsText)
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(Self.blocks(text).enumerated()), id: \.offset) { _, b in
                switch b {
                case let .para(s):
                    words(s)
                case let .heading(s, l):
                    words(s, style: l <= 1 ? .title3 : l == 2 ? .headline : .subheadline, bold: true).padding(.top, 6)
                case let .bullet(mark, s, depth):
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(mark).font(.fs(size).monospacedDigit()).foregroundStyle(Color.fsDim)
                            .frame(minWidth: mark.count > 1 ? 20 : 10, alignment: .leading)
                        words(s)
                    }
                    .padding(.leading, CGFloat(depth) * 18)
                case let .check(done, s, depth):
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Image(systemName: done ? "checkmark.square.fill" : "square").font(.fs(size)).foregroundStyle(done ? Color.fsAdd : Color.fsDim)
                        words(s, dim: done)
                    }
                    .padding(.leading, CGFloat(depth) * 18)
                case let .quote(s):
                    words(s, dim: true)
                        .padding(.leading, 12)
                        .overlay(alignment: .leading) { Capsule().fill(Color.fsLine).frame(width: 3) }
                case let .code(s, lang):
                    CodeBlock(code: s, lang: lang)
                case let .table(head, rows, align):
                    TableBlock(head: head, rows: rows, align: align, size: size)
                case .rule:
                    Rectangle().fill(Color.fsLine).frame(height: 1).padding(.vertical, 4)
                }
            }
        }
        .textSelection(.enabled)
    }
}

/// A markdown table: a real grid that scrolls sideways when it's wider than the screen.
struct TableBlock: View {
    let head: [String]
    let rows: [[String]]
    let align: [String]
    var size: Font.TextStyle = .callout

    private func cell(_ s: String, _ i: Int, header: Bool, wrap: Bool) -> some View {
        let a: Alignment = align.indices.contains(i) ? (align[i] == "r" ? .trailing : align[i] == "c" ? .center : .leading) : .leading
        return Text(Markdown.inline(s, size: Markdown.smaller(size)))
            .font(.fs(Markdown.smaller(size)).weight(header ? .semibold : .regular))
            .foregroundStyle(Color.fsText)
            .lineSpacing(2)
            .multilineTextAlignment(a == .trailing ? .trailing : a == .center ? .center : .leading)
            // Sideways tables wrap only their long cells, at a set width, so every pass measures the same.
            .fixedSize(horizontal: !(wrap && s.count > 28), vertical: true)
            .frame(width: wrap && s.count > 28 ? 220 : nil, alignment: a)
            .padding(.horizontal, 10).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: a)
            .background(header ? Color.fsRaised : Color.clear)
    }

    private func grid(wrap: Bool) -> some View {
        Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
            GridRow {
                ForEach(Array(head.enumerated()), id: \.offset) { i, h in cell(h, i, header: true, wrap: wrap) }
            }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                Rectangle().fill(Color.fsLine).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                GridRow {
                    ForEach(Array(r.enumerated()), id: \.offset) { i, c in cell(c, i, header: false, wrap: wrap) }
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Color.fsLine))
        .padding(1)
    }

    var body: some View {
        // On one screen width when it fits; else it scrolls sideways, long cells wrapping.
        ViewThatFits(in: .horizontal) {
            grid(wrap: false)
            ScrollView(.horizontal, showsIndicators: false) { grid(wrap: true).fixedSize() }.scrollClipDisabled()
        }
        // Never wider than the page: a table a few points too wide pushed the whole chat sideways.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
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
            HStack(spacing: 14) {
                Text(lang.isEmpty ? "code" : lang).font(.fsMono(.caption2)).foregroundStyle(Color.fsDim)
                Spacer()
                if runCommand != nil, Shell.runnable(code, lang: lang) {
                    RunButton(cmd: Shell.clean(code))
                }
                Button {
                    UIPasteboard.general.string = code
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    withAnimation(.snappy) { copied = true }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { withAnimation(.snappy) { copied = false } }
                } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc").font(.fs(.caption))
                }
                .buttonStyle(.plain)
                .foregroundStyle(copied ? Color.fsAdd : Color.fsDim)
                .accessibilityLabel("Copy")
            }
            .padding(.horizontal, 12).padding(.vertical, 7)
            Rectangle().fill(Color.fsLine).frame(height: 1)
            ScrollView(.vertical) {
                HScroll {
                    Text(code)
                        .font(.fsMono(.footnote))
                        .lineSpacing(3)
                        .textSelection(.enabled)
                        .padding(12)
                }
            }
            .frame(maxHeight: maxHeight)
            .fixedSize(horizontal: false, vertical: true)
        }
        .background(Color.fsRaised.opacity(0.6), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsLine))
    }
}

/// The empty state for a list.
struct EmptyNote: View {
    let icon: String
    let title: String
    var text: String?
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: 34, weight: .light)).foregroundStyle(Color.fsDim.opacity(0.6))
            Text(title).font(.fs(.headline))
            if let text { Text(text).font(.fs(.subheadline)).foregroundStyle(.secondary).multilineTextAlignment(.center) }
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

/// A small keep-what-you-worked-out store: the system empties it when memory runs low.
final class Memo<V>: @unchecked Sendable {
    private final class Box { let v: V; init(_ v: V) { self.v = v } }
    private let store: NSCache<NSString, Box> = {
        let c = NSCache<NSString, Box>()
        c.countLimit = 600
        return c
    }()
    subscript(key: String) -> V? {
        get { store.object(forKey: key as NSString)?.v }
        set { if let newValue { store.setObject(Box(newValue), forKey: key as NSString) } else { store.removeObject(forKey: key as NSString) } }
    }
}
