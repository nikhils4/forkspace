import SwiftUI

/// What to walk through: an agent's whole change, or the change up to one step.
struct TourTarget: Identifiable, Hashable {
    let agent: String
    var step: String?
    var id: String { "\(agent) \(step ?? "")" }
}

/// "Walk me through it": the change as a guided tour, one stop at a time, in the order the code runs.
/// Each stop is a few real lines from the Mac with what they do, what to notice and sometimes a
/// quick check. Swipe or tap Next. The Mac writes it once and keeps it until the change moves on.
struct TourSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let target: TourTarget
    @State private var tour: Tour?
    @State private var error: String?
    @State private var at = 0
    @State private var shown: Set<Int> = []

    private var end: Int { tour?.stops.count ?? 0 }

    var body: some View {
        NavigationStack {
            Group {
                if let tour { pages(tour) } else if let error { failed(error) } else { waiting }
            }
            .background(Color.fsPage)
            .navigationTitle(tour == nil ? "Walk me through it" : at < end ? "Stop \(at + 1) of \(end)" : "The rest")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
                }
            }
            .fsBars()
        }
        .task { load(fresh: false) }
    }

    private func load(fresh: Bool) {
        error = nil
        if fresh { tour = nil; at = 0; shown = [] }
        link.tour(target.agent, step: target.step, fresh: fresh) { t, err in
            if let t { tour = t } else { error = err ?? "Couldn't write the tour." }
        }
    }

    private var waiting: some View {
        VStack(spacing: 12) {
            ProgressView()
            Text(link.status == .online || link.demo ? "Reading the change and planning a tour. This takes about 20 seconds." : "Waits for \(Machine.your). It starts when it's back.")
                .font(.fs(.footnote)).foregroundStyle(Color.fsDim).multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failed(_ e: String) -> some View {
        VStack(spacing: 12) {
            Text(e).font(.fs(.subheadline)).foregroundStyle(Color.fsDim).multilineTextAlignment(.center)
            Button("Try again") { load(fresh: false) }.buttonStyle(.bordered).buttonBorderShape(.capsule)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func pages(_ t: Tour) -> some View {
        VStack(spacing: 0) {
            progress
            TabView(selection: $at) {
                ForEach(Array(t.stops.enumerated()), id: \.offset) { i, s in
                    ScrollView { stopPage(t, s, i).padding(16) }.tag(i)
                }
                ScrollView { rest(t).padding(16) }.tag(end)
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .animation(.snappy, value: at)
            nav
        }
    }

    /// One segment per stop: done, here, to come.
    private var progress: some View {
        HStack(spacing: 4) {
            ForEach(0...end, id: \.self) { i in
                Capsule()
                    .fill(i <= at ? Color.fsAccent : Color.fsLine)
                    .opacity(i < at ? 0.5 : 1)
                    .frame(height: 3)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .animation(.snappy, value: at)
    }

    @ViewBuilder private func stopPage(_ t: Tour, _ s: Tour.Stop, _ i: Int) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            if i == 0 {
                VStack(alignment: .leading, spacing: 6) {
                    Text(t.title).font(.fs(.headline))
                    Text(Markdown.inline(t.intro, size: .subheadline)).font(.fs(.subheadline)).foregroundStyle(Color.fsDim)
                    if let left = t.left, !left.isEmpty {
                        Text("This change is too big to read at once. The tour doesn't cover \(left.map { ($0.part == true ? "the end of " : "") + $0.file }.joined(separator: ", ")).")
                            .font(.fs(.footnote)).foregroundStyle(Color.fsNote("decision"))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .card(padding: 14)
            }
            Text(s.title).font(.fs(.title3).weight(.semibold))
            TourCode(stop: s)
            Text(Markdown.inline(s.say, size: .body)).font(.fs(.body)).fixedSize(horizontal: false, vertical: true)
            if let n = s.notice, !n.isEmpty {
                HStack(alignment: .top, spacing: 10) {
                    Rectangle().fill(Color.fsAccent).frame(width: 3)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("NOTICE").font(.fs(.caption2).weight(.semibold)).foregroundStyle(Color.fsAccent)
                        Text(Markdown.inline(n, size: .subheadline)).font(.fs(.subheadline)).fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.vertical, 10)
                }
                .padding(.trailing, 12)
                .background(Color.fsAccent.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            if let c = s.check {
                VStack(alignment: .leading, spacing: 8) {
                    Text("QUICK CHECK").font(.fs(.caption2).weight(.semibold)).foregroundStyle(Color.fsNote("decision"))
                    Text(Markdown.inline(c.q, size: .subheadline)).font(.fs(.subheadline)).fixedSize(horizontal: false, vertical: true)
                    if shown.contains(i) {
                        Text(Markdown.inline(c.a, size: .subheadline)).font(.fs(.subheadline)).foregroundStyle(Color.fsDim).fixedSize(horizontal: false, vertical: true)
                            .transition(.opacity)
                    } else {
                        Button("Show the answer") { withAnimation(.snappy) { _ = shown.insert(i) } }
                            .font(.fs(.subheadline).weight(.medium))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.fsLine, style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func rest(_ t: Tour) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("That's the tour").font(.fs(.title3).weight(.semibold))
            Text("You saw \(end) stop\(end == 1 ? "" : "s"). Open Changes to read every line, or ask the agent about any part.")
                .font(.fs(.body)).foregroundStyle(Color.fsDim)
            if !t.skipped.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Not on the tour").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDim)
                    ForEach(t.skipped, id: \.file) { x in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text((x.file as NSString).lastPathComponent).font(.fsMono(.caption))
                            Text(x.why).font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .card(padding: 14)
            }
            Button { load(fresh: true) } label: { Label("Write the tour again", systemImage: "arrow.clockwise") }
                .font(.fs(.subheadline))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var nav: some View {
        HStack(spacing: 10) {
            Button { at = max(0, at - 1) } label: {
                Label("Back", systemImage: "chevron.left").frame(maxWidth: .infinity).padding(.vertical, 6)
            }
            .buttonStyle(.bordered)
            .disabled(at == 0)
            if at < end {
                Button { at += 1 } label: {
                    HStack(spacing: 4) { Text(at == end - 1 ? "Finish" : "Next stop"); Image(systemName: "chevron.right") }
                        .frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
            } else {
                Button { dismiss() } label: { Text("Done").frame(maxWidth: .infinity).padding(.vertical, 6) }
                    .buttonStyle(.borderedProminent)
            }
        }
        .font(.fs(.subheadline).weight(.semibold))
        .buttonBorderShape(.capsule)
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)
        .background(Color.fsPage)
    }
}

/// A stop's lines: numbered, the ones the change wrote tinted, long lines scroll sideways.
struct TourCode: View {
    let stop: Tour.Stop
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "doc").font(.fs(.caption2))
                Text(stop.file).font(.fsMono(.caption2)).lineLimit(1).truncationMode(.head)
                Spacer(minLength: 8)
                Text(stop.from == stop.to ? "line \(stop.from)" : "lines \(stop.from)–\(stop.to)").font(.fs(.caption2))
            }
            .foregroundStyle(Color.fsDim)
            .padding(.horizontal, 12).padding(.vertical, 8)
            Rectangle().fill(Color.fsLine).frame(height: 1)
            ScrollView(.horizontal, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(stop.code.enumerated()), id: \.offset) { i, l in
                        let n = stop.from + i
                        let mine = stop.added.contains(n)
                        HStack(alignment: .top, spacing: 10) {
                            Text("\(n)").foregroundStyle(Color.fsDim).frame(minWidth: 26, alignment: .trailing)
                            Text(l.isEmpty ? " " : l).foregroundStyle(mine ? Color.fsAdd : Color.fsText)
                        }
                        .font(.fsMono(.caption))
                        .padding(.vertical, 1.5).padding(.leading, 6).padding(.trailing, 14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(mine ? Color.fsAdd.opacity(0.1) : Color.clear)
                    }
                }
                .padding(.vertical, 6)
                .textSelection(.enabled)
            }
        }
        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsLine))
    }
}
