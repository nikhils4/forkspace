import SwiftUI
import UIKit

// Live diagrams the agent draws while it works (Forkspace 0.152): a call flow, a data model, the
// files by layer, a request on the wire, or a sequence. Same shape as `Diagram` in shared/types.ts.
// Everything decodes leniently: a part that can't be read is left out, never the whole step.

struct Diagram: Codable, Hashable {
    struct FlowStep: Codable, Hashable { var label = ""; var file: String?; var symbol: String?; var mark: String?; var note: String?; var via: String?; var `else`: Exit? }
    struct Exit: Codable, Hashable { var when = ""; var then = "" }
    struct How: Codable, Hashable { var text = ""; var file: String?; var symbol: String? }
    struct Check: Codable, Hashable { var q = ""; var a = "" }
    struct StateBox: Codable, Hashable { var name = ""; var mark: String?; var note: String? }
    struct Move: Codable, Hashable { var from = ""; var to = ""; var when = ""; var mark: String? }
    struct Field: Codable, Hashable { var name = ""; var type: String?; var mark: String?; var note: String? }
    struct EntityLink: Codable, Hashable { var to = ""; var label: String? }
    struct Entity: Codable, Hashable {
        var name = ""; var file: String?; var symbol: String?; var mark: String?; var note: String?
        var fields: [Field] = []; var links: [EntityLink] = []
        enum CodingKeys: String, CodingKey { case name, file, symbol, mark, note, fields, links }
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            name = try c.decode(String.self, forKey: .name)
            file = c.maybe(.file); symbol = c.maybe(.symbol); mark = c.maybe(.mark); note = c.maybe(.note)
            fields = c.list(.fields); links = c.list(.links)
        }
    }
    struct FileRow: Codable, Hashable { var path = ""; var layer = "logic"; var mark: String?; var role: String? }
    struct Link: Codable, Hashable { var from = ""; var to = ""; var label: String? }
    struct Header: Codable, Hashable { var name = ""; var value: String?; var side = "request"; var why: String? }
    struct Response: Codable, Hashable { var status = 200; var when = ""; var shape: String? }
    struct Request: Codable, Hashable {
        var method = "GET"; var path = ""; var file: String?; var symbol: String?; var auth: String?
        var headers: [Header] = []; var body: [Field] = []; var responses: [Response] = []
        enum CodingKeys: String, CodingKey { case method, path, file, symbol, auth, headers, body, responses }
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            method = try c.decode(String.self, forKey: .method)
            path = try c.decode(String.self, forKey: .path)
            file = c.maybe(.file); symbol = c.maybe(.symbol); auth = c.maybe(.auth)
            headers = c.list(.headers); body = c.list(.body); responses = c.list(.responses)
        }
        init(method: String, path: String, file: String? = nil, symbol: String? = nil, auth: String? = nil, headers: [Header] = [], body: [Field] = [], responses: [Response] = []) {
            self.method = method; self.path = path; self.file = file; self.symbol = symbol; self.auth = auth
            self.headers = headers; self.body = body; self.responses = responses
        }
    }
    struct Message: Codable, Hashable { var from = ""; var to = ""; var label = ""; var note: String? }

    var kind = ""
    var title = ""
    var why = ""
    var instead: String?
    var steps: [FlowStep] = []
    var entities: [Entity] = []
    var files: [FileRow] = []
    var links: [Link] = []
    var request: Request?
    var actors: [String] = []
    var messages: [Message] = []
    // Learning cards (Forkspace 0.164).
    var remember: String?
    var how: [How] = []
    var breaks: String?
    var check: Check?
    var states: [StateBox] = []
    var moves: [Move] = []

    enum CodingKeys: String, CodingKey { case kind, title, why, instead, steps, entities, files, links, request, actors, messages, remember, how, breaks, check, states, moves }

    init(kind: String, title: String, why: String, instead: String? = nil, steps: [FlowStep] = [], entities: [Entity] = [], files: [FileRow] = [], links: [Link] = [], request: Request? = nil, actors: [String] = [], messages: [Message] = []) {
        self.kind = kind; self.title = title; self.why = why; self.instead = instead; self.steps = steps; self.entities = entities
        self.files = files; self.links = links; self.request = request; self.actors = actors; self.messages = messages
    }

    /// Never throws: a diagram that can't be read comes out with no kind, and the chat shows a plain row.
    init(from d: Decoder) throws {
        guard let c = try? d.container(keyedBy: CodingKeys.self) else { return }
        kind = c.maybe(.kind) ?? ""
        title = c.maybe(.title) ?? ""
        why = c.maybe(.why) ?? ""
        instead = c.maybe(.instead)
        steps = c.list(.steps); entities = c.list(.entities); files = c.list(.files); links = c.list(.links)
        request = c.maybe(.request)
        actors = c.list(.actors); messages = c.list(.messages)
        remember = c.maybe(.remember); how = c.list(.how); breaks = c.maybe(.breaks); check = c.maybe(.check)
        states = c.list(.states); moves = c.list(.moves)
    }

    /// Something this app knows how to draw.
    var drawable: Bool {
        switch kind {
        case "flow": steps.count >= 2
        case "model": !entities.isEmpty
        case "files": !files.isEmpty
        case "request": request != nil
        case "sequence": actors.count >= 2 && !messages.isEmpty
        case "states": states.count >= 2 && !moves.isEmpty
        default: false
        }
    }

    var label: String {
        switch kind {
        case "flow": "CALL FLOW"
        case "model": "DATA MODEL"
        case "files": "FILES"
        case "request": "REQUEST"
        case "states": "STATES"
        default: "SEQUENCE"
        }
    }
}

extension Diagram.Entity {
    init(name: String, file: String? = nil, mark: String? = nil, fields: [Diagram.Field], links: [Diagram.EntityLink] = []) {
        self.name = name; self.file = file; self.mark = mark; self.fields = fields; self.links = links
    }
}

/// What the work did to a part: new in green, changed in amber, removed in red and struck through.
private enum Mark {
    static func color(_ m: String?) -> Color? {
        switch m {
        case "new": Color.fsAdd
        case "changed": Color.fsNote("decision")
        case "removed": Color.fsDel
        default: nil
        }
    }

    static func tag(_ m: String?) -> some View {
        Group {
            if let c = color(m), let m {
                Text(m).font(.fs(.caption2).weight(.semibold)).foregroundStyle(c)
                    .padding(.horizontal, 5).padding(.vertical, 1)
                    .background(c.opacity(0.12), in: Capsule())
            }
        }
    }
}

/// The short name of a file: "server/orders.ts" → "orders.ts".
private func short(_ p: String) -> String { p.split(separator: "/").last.map(String.init) ?? p }

/// A diagram as a card in the chat: what it shows, the drawing, then why it's built this way.
struct DiagramCard: View, Equatable {
    let d: Diagram
    /// The call that drew it, for "Got it" and "Explain another way".
    var item: String? = nil
    var learn: CardLearn? = nil
    @Environment(Link.self) private var link
    @Environment(\.agentId) private var agent
    // -deep: open from the start, for screenshots.
    @State private var how = CommandLine.arguments.contains("-deep")
    @State private var quiz = CommandLine.arguments.contains("-deep")
    @State private var answer = CommandLine.arguments.contains("-deep")

    static func == (a: DiagramCard, b: DiagramCard) -> Bool { a.d == b.d && a.item == b.item && a.learn == b.learn }

    var body: some View {
        let hue = Color.fsAccent
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(d.label).font(.fs(.caption2).weight(.semibold)).tracking(0.5).foregroundStyle(hue)
                Text(d.title).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
            }
            if let r = d.remember, !r.isEmpty {
                Text(Markdown.inline(r, size: .body)).font(.fs(.body).weight(.medium)).foregroundStyle(Color.fsText).lineSpacing(2).textSelection(.enabled)
            }
            switch d.kind {
            case "flow": FlowBody(steps: d.steps)
            case "model": ModelBody(entities: d.entities)
            case "files": FilesBody(files: d.files, links: d.links)
            case "request": if let r = d.request { RequestBody(r: r) }
            case "states": StatesBody(states: d.states, moves: d.moves)
            default: SequenceBody(actors: d.actors, messages: d.messages)
            }
            if d.how.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    footnote("Why", d.why)
                    if let i = d.instead, !i.isEmpty { footnote("Instead", i) }
                }
                .padding(.top, 2)
            } else {
                deeper
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(hue.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(hue.opacity(0.2)))
    }

    /// How it works, what breaks it, a question to check yourself, and whether you got it.
    private var deeper: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                pill("Under the hood", on: how) { withAnimation(.snappy) { how.toggle() } }
                if d.check != nil { pill("Quick check", on: quiz) { withAnimation(.snappy) { quiz.toggle() } } }
            }
            if how {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(d.how.enumerated()), id: \.offset) { i, h in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("\(i + 1)").font(.fsMono(.caption)).foregroundStyle(Color.fsAccent).frame(width: 14, alignment: .trailing)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(Markdown.inline(h.text, size: .footnote)).font(.fs(.footnote)).foregroundStyle(Color.fsText).lineSpacing(2).textSelection(.enabled)
                                whereLine(h.file, h.symbol)
                            }
                        }
                    }
                    footnote("Why this way", d.why)
                    if let i = d.instead, !i.isEmpty { footnote("Instead of", i) }
                    if let b = d.breaks, !b.isEmpty { footnote("What breaks it", b) }
                }
            }
            if quiz, let c = d.check {
                VStack(alignment: .leading, spacing: 8) {
                    Text(Markdown.inline(c.q, size: .footnote)).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
                    if answer { Text(Markdown.inline(c.a, size: .footnote)).font(.fs(.footnote)).foregroundStyle(Color.fsText).lineSpacing(2).textSelection(.enabled) } else { pill("Show the answer", on: false) { withAnimation(.snappy) { answer = true } } }
                }
            }
            if let t = learn?.again, !t.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("ANOTHER WAY").font(.fs(.caption2).weight(.semibold)).tracking(0.5).foregroundStyle(Color.fsDim)
                    Markdown(text: t).font(.fs(.footnote))
                }
            }
            if let item, let agent {
                HStack(spacing: 8) {
                    if (learn?.again ?? "").isEmpty { pill("Explain another way", on: false) { link.act(["op": "card", "agent": agent, "item": item, "what": "again"]) } }
                    pill("Got it", icon: "checkmark", on: learn?.mark == "got") { link.act(["op": "card", "agent": agent, "item": item, "what": learn?.mark == "got" ? "clear" : "got"], quiet: true) }
                }
            }
        }
        .padding(.top, 2)
    }

    private func pill(_ t: String, icon: String? = nil, on: Bool, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            HStack(spacing: 5) {
                if let icon { Image(systemName: icon).font(.system(size: 10, weight: .bold)) }
                Text(t).font(.fs(.caption).weight(.medium))
            }
            .foregroundStyle(on ? Color.fsAccent : Color.fsText)
            .padding(.horizontal, 11).padding(.vertical, 7)
            .background(on ? Color.fsAccent.opacity(0.12) : Color.fsPanel, in: Capsule())
            .overlay(Capsule().strokeBorder(on ? Color.fsAccent.opacity(0.35) : Color.fsLine))
        }
        .buttonStyle(.plain)
    }

    private func footnote(_ label: String, _ text: String) -> some View {
        (Text("\(label)  ").font(.fs(.caption).weight(.semibold)).foregroundColor(Color.fsDim) + Text(text).font(.fs(.footnote)).foregroundColor(Color.fsText))
            .lineSpacing(2)
            .textSelection(.enabled)
    }
}

/// Small grey mono line: "orders.ts · createOrder".
private func whereLine(_ file: String?, _ symbol: String?) -> Text? {
    let bits = [file.map(short), symbol].compactMap { $0 }.filter { !$0.isEmpty }
    return bits.isEmpty ? nil : Text(bits.joined(separator: " · ")).font(.fsMono(.caption2)).foregroundColor(Color.fsDim)
}

private struct Box<Content: View>: View {
    var mark: String?
    @ViewBuilder var content: Content
    var body: some View {
        let edge = Mark.color(mark)
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(edge?.opacity(0.55) ?? Color.fsLine))
    }
}

private struct FlowBody: View {
    let steps: [Diagram.FlowStep]
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(steps.enumerated()), id: \.offset) { i, s in
                Box(mark: s.mark) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(s.label).font(.fs(.footnote).weight(.medium)).foregroundStyle(Color.fsText)
                                .strikethrough(s.mark == "removed")
                            Spacer(minLength: 4)
                            Mark.tag(s.mark)
                        }
                        whereLine(s.file, s.symbol)
                        if let n = s.note, !n.isEmpty { Text(n).font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                    }
                }
                if let e = s.else, !e.when.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: "arrow.turn.down.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.fsDel)
                        (Text(e.when).foregroundColor(Color.fsDel).fontWeight(.medium) + Text("  \(e.then)").foregroundColor(Color.fsDim)).font(.fs(.caption))
                    }
                    .padding(.leading, 22).padding(.top, 5)
                }
                if i < steps.count - 1 {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.fsDim)
                        if let v = s.via, !v.isEmpty { Text(v).font(.fsMono(.caption2)).foregroundStyle(Color.fsDim).lineLimit(2) }
                    }
                    .padding(.leading, 12).padding(.vertical, 4)
                }
            }
        }
    }
}

private struct FieldRow: View {
    let f: Diagram.Field
    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(f.name).font(.fsMono(.caption)).foregroundStyle(Mark.color(f.mark) ?? Color.fsText).strikethrough(f.mark == "removed")
                if let t = f.type, !t.isEmpty { Text(t).font(.fsMono(.caption2)).foregroundStyle(Color.fsDim).lineLimit(1) }
                Spacer(minLength: 4)
                Mark.tag(f.mark)
            }
            if let n = f.note, !n.isEmpty { Text(n).font(.fs(.caption2)).foregroundStyle(Color.fsDim) }
        }
    }
}

private struct ModelBody: View {
    let entities: [Diagram.Entity]
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(entities.enumerated()), id: \.offset) { _, e in
                Box(mark: e.mark) {
                    VStack(alignment: .leading, spacing: 5) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(e.name).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
                            if let w = whereLine(e.file, nil) { w }
                            Spacer(minLength: 4)
                            Mark.tag(e.mark)
                        }
                        if let n = e.note, !n.isEmpty { Text(n).font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                        ForEach(Array(e.fields.enumerated()), id: \.offset) { _, f in FieldRow(f: f) }
                        ForEach(Array(e.links.enumerated()), id: \.offset) { _, l in
                            Text("→ \(l.to)\(l.label.map { " (\($0))" } ?? "")").font(.fs(.caption)).foregroundStyle(Color.fsAccent)
                        }
                    }
                }
            }
        }
    }
}

private struct FilesBody: View {
    let files: [Diagram.FileRow]
    let links: [Diagram.Link]
    private static let order = ["screen", "api", "logic", "data", "shared", "config", "test"]
    private static let names = ["screen": "Screens", "api": "API", "logic": "Logic", "data": "Data", "shared": "Shared", "config": "Config", "test": "Tests"]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Self.order.filter { l in files.contains { $0.layer == l } } + Self.others(files), id: \.self) { layer in
                VStack(alignment: .leading, spacing: 4) {
                    Text((Self.names[layer] ?? layer.capitalized).uppercased()).font(.fs(.caption2).weight(.semibold)).tracking(0.4).foregroundStyle(Color.fsDim)
                    ForEach(Array(files.filter { $0.layer == layer }.enumerated()), id: \.offset) { _, f in
                        Box(mark: f.mark) {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(alignment: .firstTextBaseline, spacing: 6) {
                                    Text(f.path).font(.fsMono(.caption)).foregroundStyle(Color.fsText).strikethrough(f.mark == "removed").lineLimit(2)
                                    Spacer(minLength: 4)
                                    Mark.tag(f.mark)
                                }
                                if let r = f.role, !r.isEmpty { Text(r).font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                            }
                        }
                    }
                }
            }
            if !links.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text("USES").font(.fs(.caption2).weight(.semibold)).tracking(0.4).foregroundStyle(Color.fsDim)
                    ForEach(Array(links.enumerated()), id: \.offset) { _, l in
                        (Text(short(l.from)).font(.fsMono(.caption)).foregroundColor(Color.fsText)
                            + Text("  →  ").font(.fs(.caption)).foregroundColor(Color.fsDim)
                            + Text(short(l.to)).font(.fsMono(.caption)).foregroundColor(Color.fsText)
                            + Text(l.label.map { "  \($0)" } ?? "").font(.fs(.caption)).foregroundColor(Color.fsDim))
                    }
                }
            }
        }
    }

    /// Layers the app doesn't know, after the known ones.
    private static func others(_ files: [Diagram.FileRow]) -> [String] {
        var seen: [String] = []
        for f in files where !order.contains(f.layer) && !seen.contains(f.layer) { seen.append(f.layer) }
        return seen
    }
}

private struct RequestBody: View {
    let r: Diagram.Request
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(r.method.uppercased()).font(.fsMono(.caption).weight(.bold)).foregroundStyle(Color.fsAccent)
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background(Color.fsAccent.opacity(0.14), in: Capsule())
                Text(r.path).font(.fsMono(.footnote)).foregroundStyle(Color.fsText).lineLimit(2)
            }
            if let w = whereLine(r.file, r.symbol) { w }
            if let a = r.auth, !a.isEmpty { row("Auth", a) }
            ForEach(["request", "response"], id: \.self) { side in
                let list = r.headers.filter { $0.side == side }
                if !list.isEmpty {
                    section(side == "request" ? "REQUEST HEADERS" : "RESPONSE HEADERS") {
                        ForEach(Array(list.enumerated()), id: \.offset) { _, h in
                            VStack(alignment: .leading, spacing: 1) {
                                (Text(h.name).font(.fsMono(.caption)).foregroundColor(Color.fsText)
                                    + Text(h.value.map { ": \($0)" } ?? "").font(.fsMono(.caption)).foregroundColor(Color.fsDim))
                                if let y = h.why, !y.isEmpty { Text(y).font(.fs(.caption2)).foregroundStyle(Color.fsDim) }
                            }
                        }
                    }
                }
            }
            if !r.body.isEmpty {
                section("BODY") { ForEach(Array(r.body.enumerated()), id: \.offset) { _, f in FieldRow(f: f) } }
            }
            if !r.responses.isEmpty {
                section("RESPONSES") {
                    ForEach(Array(r.responses.enumerated()), id: \.offset) { _, x in
                        VStack(alignment: .leading, spacing: 1) {
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text("\(x.status)").font(.fsMono(.caption).weight(.semibold)).foregroundStyle(x.status < 300 ? Color.fsAdd : x.status < 500 ? Color.fsNote("decision") : Color.fsDel)
                                Text(x.when).font(.fs(.caption)).foregroundStyle(Color.fsText)
                            }
                            if let s = x.shape, !s.isEmpty { Text(s).font(.fsMono(.caption2)).foregroundStyle(Color.fsDim) }
                        }
                    }
                }
            }
        }
    }

    private func row(_ k: String, _ v: String) -> some View {
        (Text("\(k)  ").font(.fs(.caption).weight(.semibold)).foregroundColor(Color.fsDim) + Text(v).font(.fs(.caption)).foregroundColor(Color.fsText))
    }

    private func section<C: View>(_ title: String, @ViewBuilder _ c: () -> C) -> some View {
        Box {
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.fs(.caption2).weight(.semibold)).tracking(0.4).foregroundStyle(Color.fsDim)
                c()
            }
        }
    }
}

/// Each state as a box, with every way out of it under its name.
private struct StatesBody: View {
    let states: [Diagram.StateBox]
    let moves: [Diagram.Move]
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(states.enumerated()), id: \.offset) { _, s in
                let out = moves.filter { $0.from.lowercased() == s.name.lowercased() }
                Box(mark: s.mark) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(s.name).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
                            Spacer(minLength: 4)
                            Mark.tag(s.mark)
                        }
                        if let n = s.note, !n.isEmpty { Text(n).font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                        ForEach(Array(out.enumerated()), id: \.offset) { _, m in
                            (Text(m.when).foregroundColor(Color.fsText) + Text("  →  ").foregroundColor(Color.fsDim) + Text(m.to).foregroundColor(Color.fsAccent).fontWeight(.semibold)).font(.fs(.caption))
                        }
                        if out.isEmpty { Text("Ends here").font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                    }
                }
            }
        }
    }
}

private struct SequenceBody: View {
    let actors: [String]
    let messages: [Diagram.Message]
    private static let hues = ["#5b8def", "#0e9f8e", "#c27a0e", "#c2417f", "#8b5cf6", "#3a9d4a"]
    private func hue(_ a: String) -> Color {
        let i = actors.firstIndex(of: a) ?? (abs(a.hashValue) % Self.hues.count)
        return Color(UIColor.css(Self.hues[i % Self.hues.count]))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                ForEach(actors, id: \.self) { a in
                    Text(a).font(.fs(.caption2).weight(.semibold)).foregroundStyle(hue(a))
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(hue(a).opacity(0.12), in: Capsule())
                }
            }
            ForEach(Array(messages.enumerated()), id: \.offset) { i, m in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(i + 1)").font(.fsMono(.caption2)).foregroundStyle(Color.fsDim).frame(width: 16, alignment: .trailing)
                    VStack(alignment: .leading, spacing: 1) {
                        (Text(m.from).foregroundColor(hue(m.from)).fontWeight(.semibold)
                            + Text(" → ").foregroundColor(Color.fsDim)
                            + Text(m.to).foregroundColor(hue(m.to)).fontWeight(.semibold)
                            + Text("  \(m.label)").foregroundColor(Color.fsText))
                            .font(.fs(.caption))
                        if let n = m.note, !n.isEmpty { Text(n).font(.fs(.caption2)).foregroundStyle(Color.fsDim) }
                    }
                }
            }
        }
    }
}

// MARK: screenshots

/// Screenshots the Mac sent, by id: in memory, then on disk in Caches/shots, then from the Mac once.
@MainActor
final class ShotStore {
    static let shared = ShotStore()
    private let mem = NSCache<NSString, UIImage>()
    private var waiting: [String: [(UIImage?) -> Void]] = [:]
    private let dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("shots", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    /// Demo mode: images made on the phone, never fetched.
    var demo: [String: UIImage] = [:]

    func clear() {
        mem.removeAllObjects()
        for f in (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] { try? FileManager.default.removeItem(at: f) }
    }

    func cached(_ id: String) -> UIImage? {
        if let i = demo[id] ?? mem.object(forKey: id as NSString) { return i }
        guard id.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }),
              let data = try? Data(contentsOf: dir.appendingPathComponent(id)), let img = UIImage(data: data) else { return nil }
        mem.setObject(img, forKey: id as NSString)
        return img
    }

    func load(_ id: String, agent: String, link: Link, done: @escaping (UIImage?) -> Void) {
        if let i = cached(id) { done(i); return }
        if waiting[id] != nil { waiting[id]!.append(done); return }
        waiting[id] = [done]
        link.shot(agent: agent, id: id) { [weak self] data in
            guard let self else { return }
            var img: UIImage?
            if let data, let i = UIImage(data: data) {
                img = i
                self.mem.setObject(i, forKey: id as NSString)
                if id.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }) { try? data.write(to: self.dir.appendingPathComponent(id)) }
            }
            for d in self.waiting.removeValue(forKey: id) ?? [] { d(img) }
        }
    }
}

extension EnvironmentValues {
    /// The agent whose chat this is, for fetching its screenshots.
    @Entry var agentId: String? = nil
}

/// A tool's screenshots, as thumbnails under it. Tap one to see it big.
struct ShotStrip: View {
    let ids: [String]
    @State private var open: ShotPick?
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(ids, id: \.self) { id in
                    ShotThumb(id: id) { open = ShotPick(id: id, image: $0) }
                }
            }
        }
        .fullScreenCover(item: $open) { p in ShotViewer(pick: p) }
    }
}

struct ShotPick: Identifiable { let id: String; let image: UIImage }

private struct ShotThumb: View {
    let id: String
    let onOpen: (UIImage) -> Void
    @Environment(Link.self) private var link
    @Environment(\.agentId) private var agent
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Button { onOpen(image) } label: {
                    // The whole picture, never cropped: up to 150 tall and 280 wide, in its own shape.
                    Image(uiImage: image).resizable().scaledToFit()
                        .frame(width: thumbSize(image).width, height: thumbSize(image).height)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.fsLine))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Screenshot. Opens it big.")
            } else {
                RoundedRectangle(cornerRadius: 10).fill(Color.fsPanel)
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.fsLine))
                    .overlay {
                        if failed {
                            Text("Open it on \(Machine.your)").font(.fs(.caption)).foregroundStyle(Color.fsDim).multilineTextAlignment(.center).padding(8)
                        } else {
                            Image(systemName: "photo").font(.system(size: 16)).foregroundStyle(Color.fsDim.opacity(0.6))
                        }
                    }
                    .frame(width: 200, height: 150)
            }
        }
        .onAppear(perform: load)
    }

    private func thumbSize(_ i: UIImage) -> CGSize {
        guard i.size.height > 0, i.size.width > 0 else { return CGSize(width: 200, height: 150) }
        let ratio = i.size.width / i.size.height
        let w = 150 * ratio
        return w > 280 ? CGSize(width: 280, height: 280 / ratio) : CGSize(width: max(w, 24), height: 150)
    }

    private func load() {
        guard image == nil else { return }
        if let i = ShotStore.shared.cached(id) { image = i; return }
        guard let agent else { failed = true; return }
        ShotStore.shared.load(id, agent: agent, link: link) { i in
            if let i { image = i } else { failed = true }
        }
    }
}

/// One screenshot, full screen: pinch to zoom, double tap to zoom in or out, share it.
struct ShotViewer: View {
    let pick: ShotPick
    @Environment(\.dismiss) private var dismiss
    @State private var scale: CGFloat = 1
    @State private var last: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var lastOffset: CGSize = .zero

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            Image(uiImage: pick.image).resizable().scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
                .scaleEffect(scale)
                .offset(offset)
                .gesture(
                    MagnificationGesture()
                        .onChanged { scale = max(1, min(6, last * $0)) }
                        .onEnded { _ in last = scale; if scale == 1 { withAnimation(.snappy) { offset = .zero; lastOffset = .zero } } }
                        .simultaneously(with: DragGesture()
                            .onChanged { v in if scale > 1 { offset = CGSize(width: lastOffset.width + v.translation.width, height: lastOffset.height + v.translation.height) } }
                            .onEnded { _ in lastOffset = offset })
                )
                .onTapGesture(count: 2) {
                    withAnimation(.snappy) {
                        if scale > 1 { scale = 1; last = 1; offset = .zero; lastOffset = .zero } else { scale = 2.5; last = 2.5 }
                    }
                }
                .ignoresSafeArea()
            HStack {
                Button { dismiss() } label: {
                    Image(systemName: "xmark").font(.system(size: 14, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 36, height: 36).background(.black.opacity(0.55), in: Circle()).overlay(Circle().strokeBorder(.white.opacity(0.25)))
                }
                .accessibilityLabel("Close")
                Spacer()
                ShareLink(item: Image(uiImage: pick.image), preview: SharePreview("Screenshot", image: Image(uiImage: pick.image))) {
                    Image(systemName: "square.and.arrow.up").font(.system(size: 14, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 36, height: 36).background(.black.opacity(0.55), in: Circle()).overlay(Circle().strokeBorder(.white.opacity(0.25)))
                }
                .accessibilityLabel("Share")
            }
            .padding(.horizontal, 16).padding(.top, 8)
        }
        .statusBarHidden()
    }
}
