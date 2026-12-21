import SwiftUI

// What an agent changed: a list of files you can read at a glance, then one file at a time with
// line numbers, wrapped to the screen. Code comes from the Mac only when you open this.

struct DiffLine: Hashable {
    /// " " context, "+" added, "-" removed, "@" a hunk header.
    let kind: Character
    let text: String
    var old: Int?
    var new: Int?
}

struct DiffFile: Hashable, Identifiable {
    var id: String { path }
    let path: String
    var oldPath: String?
    /// added, deleted, renamed or modified
    var status = "modified"
    var binary = false
    var lines: [DiffLine] = []
    var add = 0
    var del = 0
    /// Only its start came to the phone; the counts are the whole file's.
    var cut = false

    var name: String { (path as NSString).lastPathComponent }
    var folder: String { let d = (path as NSString).deletingLastPathComponent; return d.isEmpty ? "" : d + "/" }
}

/// One load of a diff: every file in it, so a file page can step to the next one.
struct DiffSet: Hashable {
    let files: [DiffFile]
    /// Whose change this is, and which step (none: everything it changed).
    var agent = ""
    var step: String?

    static func parse(_ text: String) -> [DiffFile] {
        var out: [DiffFile] = []
        var old = 0, new = 0
        for raw in text.components(separatedBy: "\n") {
            if raw.hasPrefix("diff --git ") {
                let parts = raw.dropFirst(11).components(separatedBy: " b/")
                let b = parts.count > 1 ? parts.dropFirst().joined(separator: " b/") : String(raw.dropFirst(11))
                let a = parts.first.map { $0.hasPrefix("a/") ? String($0.dropFirst(2)) : $0 }
                out.append(DiffFile(path: b, oldPath: a != b ? a : nil, status: a != b ? "renamed" : "modified"))
                continue
            }
            guard !out.isEmpty else { continue }
            let i = out.count - 1
            if raw.hasPrefix("new file mode") { out[i].status = "added"; continue }
            if raw.hasPrefix("deleted file mode") { out[i].status = "deleted"; continue }
            if raw.hasPrefix("Binary files") { out[i].binary = true; continue }
            if raw.hasPrefix("index ") || raw.hasPrefix("--- ") || raw.hasPrefix("+++ ") || raw.hasPrefix("similarity") || raw.hasPrefix("rename ") || raw.hasPrefix("old mode") || raw.hasPrefix("new mode") { continue }
            if raw.hasPrefix("@@") {
                // @@ -12,7 +12,9 @@ func name
                let nums = raw.split(separator: " ")
                if nums.count >= 3 {
                    old = Int(nums[1].dropFirst().split(separator: ",").first ?? "") ?? 0
                    new = Int(nums[2].dropFirst().split(separator: ",").first ?? "") ?? 0
                }
                let ctx = raw.components(separatedBy: "@@").dropFirst(2).joined(separator: "@@").trimmingCharacters(in: .whitespaces)
                out[i].lines.append(DiffLine(kind: "@", text: ctx, old: old, new: new))
                continue
            }
            if raw.hasPrefix("\\") { continue }
            if raw.hasPrefix("+") {
                out[i].lines.append(DiffLine(kind: "+", text: String(raw.dropFirst()), new: new)); new += 1; out[i].add += 1
            } else if raw.hasPrefix("-") {
                out[i].lines.append(DiffLine(kind: "-", text: String(raw.dropFirst()), old: old)); old += 1; out[i].del += 1
            } else if !(raw.isEmpty && i == out.count - 1 && out[i].lines.isEmpty) {
                out[i].lines.append(DiffLine(kind: " ", text: raw.isEmpty ? "" : String(raw.dropFirst()), old: old, new: new)); old += 1; new += 1
            }
        }
        // A trailing empty context line is only the end of the text.
        for i in out.indices where out[i].lines.last?.kind == " " && out[i].lines.last?.text == "" { out[i].lines.removeLast() }
        return out
    }
}

struct ChangesPage: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let agent: String
    @State var step: String?
    @State private var files: [DiffFile]?
    @State private var error: String?
    /// Files the Mac left off the list (only with thousands of them).
    @State private var unlisted = 0
    @State private var explaining: ExplainTarget?
    @State private var touring: TourTarget?

    private var detail: Detail? { link.detail?.agent.id == agent ? link.detail : nil }
    private var steps: [Step] { (detail?.steps ?? []).filter { $0.diff != nil } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !link.showCode {
                    Label("Code stays on \(Machine.your). Turn on Show code on your phone in Forkspace on the \(Machine.noun), under Settings, Phone.", systemImage: "lock.fill")
                        .font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                        .card(padding: 14)
                }
                summary
                if let files, !files.isEmpty, link.canTour {
                    Button { touring = TourTarget(agent: agent, step: step) } label: {
                        Label("Walk me through it", systemImage: "graduationcap")
                            .font(.fs(.subheadline).weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 4)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                }
                if let files, !files.isEmpty {
                    Button { explaining = ExplainTarget(scope: "changes", step: step) } label: {
                        Label("Explain this change", systemImage: "text.bubble")
                            .font(.fs(.subheadline).weight(.medium))
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                }
                if let error {
                    EmptyNote(icon: "exclamationmark.triangle", title: "Couldn't load", text: error)
                    Button { load() } label: { Label("Try again", systemImage: "arrow.clockwise") }
                        .buttonStyle(.bordered)
                        .buttonBorderShape(.capsule)
                        .frame(maxWidth: .infinity)
                } else if let files {
                    if files.isEmpty {
                        EmptyNote(icon: "doc", title: "No changes", text: step == nil ? "Nothing changed yet." : "This step changed nothing.")
                    } else {
                        list(files)
                        let cut = files.filter(\.cut).count
                        if cut > 0 || unlisted > 0 {
                            Text([cut > 0 ? "\(cut) big file\(cut == 1 ? " shows" : "s show") only the start here." : nil, unlisted > 0 ? "\(unlisted) more files aren't listed." : nil].compactMap { $0 }.joined(separator: " ") + " See the rest on \(Machine.your).")
                                .font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                        }
                    }
                } else if link.showCode {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(16)
        }
        .background(Color.fsPage)
        .navigationTitle(step == nil ? "Changes" : "This step")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { if steps.count > 1 { ToolbarItem(placement: .topBarTrailing) { scope } } }
        .fsBars()
        .safeAreaInset(edge: .bottom) { RemarksBar(agent: agent) }
        .sheet(item: $explaining) { ExplainSheet(agent: agent, target: $0) }
        .fullScreenCover(item: $touring) { TourSheet(target: $0).fsLook() }
        .task(id: step) { load() }
    }

    /// The totals and a bar of added against removed.
    private var summary: some View {
        let add = files?.reduce(0) { $0 + $1.add } ?? 0
        let del = files?.reduce(0) { $0 + $1.del } ?? 0
        let n = files?.count ?? 0
        return VStack(alignment: .leading, spacing: 10) {
            if let s = step, let st = steps.first(where: { $0.id == s }) {
                Text(st.prompt.isEmpty ? "Team step" : st.prompt).font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(2)
            }
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(files == nil ? " " : "\(n + unlisted) file\(n + unlisted == 1 ? "" : "s")").font(.fs(.title2).weight(.semibold))
                Spacer()
                if files != nil {
                    Text("+\(add.formatted())").foregroundStyle(Color.fsAdd)
                    Text("−\(del.formatted())").foregroundStyle(Color.fsDel)
                }
            }
            .font(.fs(.callout).monospacedDigit().weight(.semibold))
            if add + del > 0 {
                GeometryReader { g in
                    HStack(spacing: 2) {
                        Capsule().fill(Color.fsAdd).frame(width: max(4, g.size.width * CGFloat(add) / CGFloat(add + del)))
                        Capsule().fill(Color.fsDel)
                    }
                }
                .frame(height: 5)
            }
        }
    }

    private func list(_ files: [DiffFile]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(files.enumerated()), id: \.element.id) { i, f in
                if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.leading, 46) }
                Button { router.open(.file(DiffSet(files: files, agent: agent, step: step), i)) } label: { FileRow(file: f) }
                    .buttonStyle(.plain)
            }
        }
        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
    }

    private var scope: some View {
        Menu {
            Picker("Show", selection: $step) {
                Text("Everything it changed").tag(String?.none)
                ForEach(Array(steps.enumerated()), id: \.element.id) { i, s in
                    Text("\(i + 1). \(s.prompt.isEmpty ? (s.role == "fix" ? "Team fix" : "Team build") : s.prompt)").tag(Optional(s.id))
                }
            }
        } label: {
            Label(step == nil ? "All" : "Step", systemImage: "line.3.horizontal.decrease.circle")
        }
    }

    private func load() {
        guard link.showCode else { files = nil; return }
        files = nil
        error = nil
        link.changes(agent, step: step) { r in
            switch r {
            case let .success(d):
                let cut = Dictionary((d.cutFiles ?? []).map { ($0.path, $0) }, uniquingKeysWith: { a, _ in a })
                unlisted = d.moreFiles ?? 0
                files = DiffSet.parse(d.diff).map { f in
                    guard let c = cut[f.path] else { return f }
                    var f = f
                    f.add = c.add; f.del = c.del; f.cut = true
                    return f
                }
                #if DEBUG
                let args = CommandLine.arguments
                if let i = args.firstIndex(of: "-openfile"), i + 1 < args.count, let n = Int(args[i + 1]), let f = files, n < f.count {
                    router.open(.file(DiffSet(files: f, agent: agent, step: step), n))
                }
                #endif
            case let .failure(e): error = e.localizedDescription
            }
        }
    }
}

struct FileRow: View {
    let file: DiffFile
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 15))
                .foregroundStyle(color)
                .frame(width: 22)
            VStack(alignment: .leading, spacing: 2) {
                Text(file.name).font(.fs(.subheadline).weight(.semibold)).lineLimit(1)
                if !file.folder.isEmpty || file.status != "modified" {
                    HStack(spacing: 6) {
                        if file.status != "modified" { Text(file.status.capitalized).foregroundStyle(color) }
                        Text(file.folder).foregroundStyle(Color.fsDim).truncationMode(.head)
                    }
                    .font(.fs(.caption)).lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                HStack(spacing: 6) {
                    if file.add > 0 { Text("+\(file.add)").foregroundStyle(Color.fsAdd) }
                    if file.del > 0 { Text("−\(file.del)").foregroundStyle(Color.fsDel) }
                    if file.binary { Text("binary").foregroundStyle(Color.fsDim) }
                }
                .font(.fs(.caption).monospacedDigit().weight(.medium))
                Blocks(add: file.add, del: file.del)
            }
            Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.fsDim.opacity(0.6))
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .contentShape(Rectangle())
    }

    private var icon: String {
        switch file.status {
        case "added": "plus.square.fill"
        case "deleted": "minus.square.fill"
        case "renamed": "arrow.right.square.fill"
        default: "doc.text"
        }
    }
    private var color: Color {
        switch file.status {
        case "added": .fsAdd
        case "deleted": .fsDel
        case "renamed": .fsAccent
        default: .fsDim
        }
    }
}

/// Five little blocks, like GitHub's: how much of the change was added and how much removed.
struct Blocks: View {
    let add: Int
    let del: Int
    var body: some View {
        let total = max(1, add + del)
        let g = add + del == 0 ? 0 : max(add > 0 ? 1 : 0, Int((Double(add) / Double(total) * 5).rounded()))
        let r = add + del == 0 ? 0 : min(5 - g, max(del > 0 ? 1 : 0, Int((Double(del) / Double(total) * 5).rounded())))
        HStack(spacing: 2) {
            ForEach(0..<5, id: \.self) { i in
                RoundedRectangle(cornerRadius: 1.5).fill(i < g ? Color.fsAdd : i < g + r ? Color.fsDel : Color.fsRaised).frame(width: 7, height: 7)
            }
        }
    }
}

/// One file's changes, line by line, with old and new line numbers.
struct FileDiffPage: View {
    @Environment(Router.self) private var router
    let diff: DiffSet
    @State var index: Int
    @AppStorage("diff.wrap") private var wrap = true
    @State private var explaining: ExplainTarget?
    /// The line you're writing a comment on, or the whole file (line nil).
    @State private var commenting: Remark?
    @State private var remark = ""
    private var remarks: Remarks { .shared }

    private var file: DiffFile { diff.files[index] }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical) {
                Color.clear.frame(height: 0).id("top")
                Group {
                    if file.binary {
                        EmptyNote(icon: "doc.zipper", title: "Binary file", text: "It can't be shown as text.")
                    } else if file.lines.isEmpty {
                        EmptyNote(icon: "doc", title: file.cut ? "Too big for the phone" : file.status == "renamed" ? "Only renamed" : "No line changes", text: file.cut ? "See it on \(Machine.your)." : nil)
                    } else if wrap {
                        lines.padding(.vertical, 8)
                    } else {
                        ScrollView(.horizontal, showsIndicators: true) { lines.padding(.vertical, 8) }
                    }
                }
                if file.cut, !file.lines.isEmpty { QuietLine(text: "Only the start of this file. See the rest on \(Machine.your).").padding(.vertical, 8) }
                if diff.files.count > 1 { pager(proxy) }
            }
        }
        .background(Color.fsPage)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text(file.name).font(.fs(.subheadline).weight(.semibold)).lineLimit(1)
                    HStack(spacing: 6) {
                        Text("+\(file.add)").foregroundStyle(Color.fsAdd)
                        Text("−\(file.del)").foregroundStyle(Color.fsDel)
                        if diff.files.count > 1 { Text("· \(index + 1) of \(diff.files.count)").foregroundStyle(Color.fsDim) }
                    }
                    .font(.fs(.caption2).monospacedDigit())
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    if !diff.agent.isEmpty {
                        Button { explaining = ExplainTarget(scope: "file", file: file.path, step: diff.step) } label: { Label("Explain this file", systemImage: "text.bubble") }
                        Button { remark = ""; commenting = Remark(file: file.path, line: nil, code: nil, text: "") } label: { Label("Comment on the file", systemImage: "text.bubble.fill") }
                    }
                    Button { wrap.toggle() } label: { Label(wrap ? "Don't wrap lines" : "Wrap lines", systemImage: wrap ? "arrow.left.and.right.text.vertical" : "text.alignleft") }
                } label: { Image(systemName: "ellipsis").font(.system(size: 16, weight: .semibold)).frame(width: 30, height: 30) }
                .accessibilityLabel("File actions")
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .fsBars()
        .safeAreaInset(edge: .bottom) { if !diff.agent.isEmpty { RemarksBar(agent: diff.agent) } }
        .sheet(item: $explaining) { ExplainSheet(agent: diff.agent, target: $0) }
        .alert(commenting?.line.map { "Line \($0)" } ?? "This file", isPresented: Binding(get: { commenting != nil }, set: { if !$0 { commenting = nil } })) {
            TextField("What should change?", text: $remark, axis: .vertical)
            Button("Add") {
                if var c = commenting, !remark.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    c.text = remark.trimmingCharacters(in: .whitespacesAndNewlines)
                    remarks.add(c, for: diff.agent)
                }
                commenting = nil
            }
            Button("Cancel", role: .cancel) { commenting = nil }
        } message: {
            Text("Comments wait here. Send them to the agent together when you're done.")
        }
    }

    private var width: Int { max(2, String(file.lines.compactMap { max($0.old ?? 0, $0.new ?? 0) }.max() ?? 0).count) }

    private var lines: some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            if !file.folder.isEmpty || file.oldPath != nil {
                Text(file.oldPath.map { "\($0) → \(file.path)" } ?? file.path)
                    .font(.fsMono(.caption2)).foregroundStyle(Color.fsDim)
                    .padding(.horizontal, 14).padding(.bottom, 8)
            }
            if !diff.agent.isEmpty, !file.lines.isEmpty {
                Text("Tap a line to comment on it.").font(.fs(.caption2)).foregroundStyle(Color.fsDim).padding(.horizontal, 14).padding(.bottom, 6)
            }
            ForEach(Array(file.lines.enumerated()), id: \.offset) { _, l in
                row(l)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        guard !diff.agent.isEmpty, l.kind != "@" else { return }
                        remark = ""
                        commenting = Remark(file: file.path, line: l.kind == "-" ? l.old : l.new, removed: l.kind == "-", code: l.text, text: "")
                    }
                ForEach(remarks.on(diff.agent, file: file.path, line: l.kind == "-" ? l.old : l.new, removed: l.kind == "-", kind: l.kind)) { r in
                    RemarkCard(remark: r) { remarks.remove(r.id, for: diff.agent) }
                        .padding(.horizontal, 12).padding(.vertical, 4)
                }
            }
            ForEach(remarks.list(diff.agent).filter { $0.file == file.path && $0.line == nil }) { r in
                RemarkCard(remark: r) { remarks.remove(r.id, for: diff.agent) }.padding(.horizontal, 12).padding(.vertical, 4)
            }
        }
    }

    @ViewBuilder private func row(_ l: DiffLine) -> some View {
        if l.kind == "@" {
            HStack(spacing: 8) {
                Image(systemName: "ellipsis").font(.system(size: 10, weight: .bold))
                Text(l.text.isEmpty ? "Line \(l.new ?? 0)" : l.text).lineLimit(1)
                Spacer(minLength: 0)
            }
            .font(.fsMono(.caption2))
            .foregroundStyle(Color.fsDim)
            .padding(.horizontal, 14).padding(.vertical, 6)
            .background(Color.fsRaised.opacity(0.7))
            .padding(.vertical, 4)
        } else {
            let tint: Color? = l.kind == "+" ? .fsAdd : l.kind == "-" ? .fsDel : nil
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                Text(num(l.kind == "+" ? nil : l.old) + " " + num(l.kind == "-" ? nil : l.new))
                    .font(.fsMono(.caption2))
                    .foregroundStyle(Color.fsDim.opacity(0.7))
                    .padding(.leading, 8)
                Text(l.kind == " " ? " " : String(l.kind))
                    .font(.fsMono(.caption).weight(.bold))
                    .foregroundStyle(tint ?? Color.fsDim)
                    .frame(width: 18)
                Text(l.text.isEmpty ? " " : l.text)
                    .font(.fsMono(.caption))
                    .foregroundStyle(Color.fsText)
                    .lineSpacing(2)
                    .fixedSize(horizontal: !wrap, vertical: true)
                    .frame(maxWidth: wrap ? .infinity : nil, alignment: .leading)
                    .padding(.trailing, 12)
            }
            .padding(.vertical, 1.5)
            .background(tint.map { $0.opacity(0.13) } ?? Color.clear)
            .overlay(alignment: .leading) { if let tint { Rectangle().fill(tint).frame(width: 3) } }
        }
    }

    private func num(_ n: Int?) -> String {
        let s = n.map(String.init) ?? ""
        return String(repeating: " ", count: max(0, width - s.count)) + s
    }

    private func pager(_ proxy: ScrollViewProxy) -> some View {
        HStack(spacing: 10) {
            if index > 0 {
                Button { go(-1, proxy) } label: {
                    Label(diff.files[index - 1].name, systemImage: "chevron.left").lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if index < diff.files.count - 1 {
                Button { go(1, proxy) } label: {
                    HStack(spacing: 6) {
                        Text(diff.files[index + 1].name).lineLimit(1)
                        Image(systemName: "chevron.right")
                    }
                    .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
        }
        .font(.fs(.subheadline).weight(.semibold))
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
        .padding(16)
    }

    private func go(_ d: Int, _ proxy: ScrollViewProxy) {
        withAnimation(.snappy) { index += d }
        proxy.scrollTo("top", anchor: .top)
    }
}
