import SwiftUI

// Timers, alarms and the weather, kept by the Mac (Forkspace 0.209). The Mac rings them, so they ring
// with this app closed too: a notification here, a chime and a banner there. Same words as the desktop's
// Today widgets: "10m tea", "1h30m", "7:30 standup daily".

/// A timer or alarm from a few words, before it's set. Same rules as shared/clock.ts.
struct ClockDraft: Equatable {
    /// timer or alarm
    let kind: String
    var len: Double = 0
    var at: Double = 0
    var label = ""
    var daily = false
}

enum ClockText {
    private static let min = 60_000.0
    private static let hour = 60 * min
    /// The longest timer: anything longer is an alarm.
    static let maxTimer = 24 * hour
    private static let unit: [String: Double] = ["s": 1000, "sec": 1000, "secs": 1000, "second": 1000, "seconds": 1000, "m": min, "min": min, "mins": min, "minute": min, "minutes": min, "h": hour, "hr": hour, "hrs": hour, "hour": hour, "hours": hour]

    private static func re(_ p: String) -> NSRegularExpression { try! NSRegularExpression(pattern: p, options: .caseInsensitive) }
    private static let dailyRe = re(#"\s(daily|every ?day|each day)\s"#)
    private static let runRe = re(#"(?:^|\s)(?:in\s+)?((?:\d+(?:\.\d+)?\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\s*)+)(?=\s)"#)
    private static let ampmRe = re(#"\d\s*(am|pm)"#)
    private static let partRe = re(#"(\d+(?:\.\d+)?)\s*([a-z]+)"#)
    private static let timeRe = re(#"(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\s)"#)
    private static let bareRe = re(#"^\s(\d{1,3})(?=\s)"#)

    private static func group(_ m: NSTextCheckingResult, _ i: Int, _ s: NSString) -> String? {
        let r = m.range(at: i)
        return r.location == NSNotFound ? nil : s.substring(with: r)
    }

    private static func tidy(_ s: String) -> String {
        var t = s.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        t = t.replacingOccurrences(of: #"^(for|in|at|to)\s+|\s+(for|in|at|to)$"#, with: "", options: [.regularExpression, .caseInsensitive]).trimmingCharacters(in: .whitespaces)
        return String(t.prefix(60))
    }

    /// The next time the clock shows h:m, after now.
    static func nextAt(_ h: Int, _ m: Int, now: Date = Date()) -> Double {
        var d = Calendar.current.date(bySettingHour: h, minute: m, second: 0, of: now) ?? now
        if d <= now { d = Calendar.current.date(byAdding: .day, value: 1, to: d) ?? d }
        return d.timeIntervalSince1970 * 1000
    }

    /// What a line asks for, or nil when it isn't a time.
    static func parse(_ text: String, now: Date = Date()) -> ClockDraft? {
        var s = " \(text.trimmingCharacters(in: .whitespacesAndNewlines)) "
        let daily = dailyRe.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil
        s = dailyRe.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: " ")
        let ns = s as NSString
        let all = NSRange(location: 0, length: ns.length)

        // A length: 10m, 1h30m, 90 sec, 1.5h, 25 minutes.
        if let run = runRe.firstMatch(in: s, range: all), let body = group(run, 1, ns),
           ampmRe.firstMatch(in: body, range: NSRange(location: 0, length: (body as NSString).length)) == nil {
            var len = 0.0
            for p in partRe.matches(in: body, range: NSRange(location: 0, length: (body as NSString).length)) {
                let b = body as NSString
                len += (Double(b.substring(with: p.range(at: 1))) ?? 0) * (unit[b.substring(with: p.range(at: 2)).lowercased()] ?? 0)
            }
            len = (len / 1000).rounded() * 1000
            if len >= 1000, len <= maxTimer, !daily { return ClockDraft(kind: "timer", len: len, label: tidy(ns.replacingCharacters(in: run.range, with: " "))) }
        }

        // A time of day: 7:30, 7:30pm, 19:30, 7pm, at 7 am.
        if let t = timeRe.firstMatch(in: s, range: all), group(t, 2, ns) != nil || group(t, 3, ns) != nil {
            var h = Int(group(t, 1, ns) ?? "") ?? 0
            let m = Int(group(t, 2, ns) ?? "0") ?? 0
            let ap = group(t, 3, ns)?.lowercased().first
            if m > 59 || h > 23 || (ap != nil && (h < 1 || h > 12)) { return nil }
            if ap == "p", h < 12 { h += 12 }
            if ap == "a", h == 12 { h = 0 }
            return ClockDraft(kind: "alarm", at: nextAt(h, m, now: now), label: tidy(ns.replacingCharacters(in: t.range, with: " ")), daily: daily)
        }
        // A bare number is minutes: "5" or "5 tea".
        if let n = bareRe.firstMatch(in: s, range: all), let v = Int(group(n, 1, ns) ?? ""), v >= 1, !daily {
            return ClockDraft(kind: "timer", len: Double(v) * min, label: tidy(ns.substring(from: n.range.location + n.range.length)))
        }
        return nil
    }

    /// 4:05 or 1:02:09: what's left on a timer.
    static func left(_ ms: Double) -> String {
        let s = Int(max(0, (ms / 1000).rounded(.up)))
        let h = s / 3600, m = (s % 3600) / 60, ss = String(format: "%02d", s % 60)
        return h > 0 ? "\(h):\(String(format: "%02d", m)):\(ss)" : "\(m):\(ss)"
    }

    /// "10 min", "1 h 30 min", "45 s": a length in words.
    static func len(_ ms: Double) -> String {
        let s = Int((ms / 1000).rounded())
        let h = s / 3600, m = (s % 3600) / 60, r = s % 60
        let bits = [h > 0 ? "\(h) h" : nil, m > 0 ? "\(m) min" : nil, r > 0 && h == 0 ? "\(r) s" : nil].compactMap { $0 }
        return bits.isEmpty ? "0 s" : bits.joined(separator: " ")
    }

    /// 7:30 AM, as this phone shows times.
    static func time(_ at: Double) -> String { Date(timeIntervalSince1970: at / 1000).formatted(date: .omitted, time: .shortened) }

    /// What a draft will be, in a few words: "10 min", "Daily 7:30 AM".
    static func hint(_ d: ClockDraft) -> String { d.kind == "timer" ? len(d.len) : "\(d.daily ? "Daily " : "")\(time(d.at))" }

    /// A clock's name: its label, or what it is.
    static func name(_ c: Clock) -> String {
        if let l = c.label, !l.isEmpty { return l }
        return c.kind == "timer" ? "\(len(c.len ?? 0)) timer" : "Alarm"
    }
}

extension Clock {
    /// Ms left on a timer now, paused or not.
    func rest(_ now: Double) -> Double { paused ?? max(0, at - now) }
    /// How far a timer has run, 0 to 1. Nil for an alarm.
    func done(_ now: Double) -> Double? {
        guard kind == "timer", let len, len > 0 else { return nil }
        return rang != nil ? 1 : 1 - rest(now) / len
    }
}

/// A picture for the sky, from the Mac's word for it.
enum Sky {
    static func symbol(_ scene: String?) -> String {
        switch scene {
        case "moon": "moon.stars"
        case "cloud": "cloud"
        case "fog": "cloud.fog"
        case "rain": "cloud.rain"
        case "snow": "cloud.snow"
        case "storm": "cloud.bolt.rain"
        default: "sun.max"
        }
    }
}

/// On home: the weather and your timers, small. Tap for all of it.
struct TodayStrip: View {
    @Environment(Link.self) private var link
    @State private var open = false

    var body: some View {
        let list = link.clocks.sorted(by: Self.order)
        Button { open = true } label: {
            HStack(spacing: 8) {
                if let w = link.weather {
                    chip {
                        Image(systemName: Sky.symbol(w.scene)).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.fsAccent)
                        Text("\(w.temp)°").font(.fs(.footnote).weight(.semibold)).monospacedDigit()
                        Text(link.weatherPlace?.name.components(separatedBy: ",").first ?? w.label ?? "").font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(1)
                    }
                }
                if list.isEmpty {
                    chip {
                        Image(systemName: "timer").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.fsDim)
                        Text(link.weatherPlace == nil && link.weather == nil ? "Timers and weather" : "Timer").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                    }
                } else {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let now = ctx.date.timeIntervalSince1970 * 1000
                        HStack(spacing: 8) {
                            ForEach(list.prefix(2)) { c in ClockChip(c: c, now: now) }
                            if list.count > 2 { Text("+\(list.count - 2)").font(.fs(.footnote).weight(.medium)).foregroundStyle(Color.fsDim) }
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Timers and weather")
        .sheet(isPresented: $open) { ClocksSheet().fsLook() }
        #if DEBUG
        .onAppear { if CommandLine.arguments.contains("-clocks") { open = true } }
        #endif
    }

    /// Rung first, then running, then paused, soonest first. Same as the desktop.
    static func order(_ a: Clock, _ b: Clock) -> Bool {
        let ra = a.rang != nil ? 0 : 1, rb = b.rang != nil ? 0 : 1
        if ra != rb { return ra < rb }
        let pa = a.paused != nil ? 1 : 0, pb = b.paused != nil ? 1 : 0
        if pa != pb { return pa < pb }
        return a.at < b.at
    }

    private func chip<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        HStack(spacing: 5) { c() }
            .padding(.horizontal, 10).frame(height: 30)
            .background(Color.fsPanel, in: Capsule())
            .overlay(Capsule().stroke(Color.fsLine))
    }
}

/// One timer or alarm as a chip: its ring, the time, its name.
private struct ClockChip: View {
    let c: Clock
    let now: Double
    var body: some View {
        HStack(spacing: 5) {
            ClockRing(c: c, now: now, size: 14)
            Text(c.rang != nil ? (c.kind == "timer" ? "Done" : ClockText.time(c.at)) : c.kind == "timer" ? ClockText.left(c.rest(now)) : ClockText.time(c.at))
                .font(.fs(.footnote).weight(.semibold)).monospacedDigit()
                .foregroundStyle(c.rang != nil ? Color.fsAccent : Color.fsText)
            if let l = c.label, !l.isEmpty { Text(l).font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(1) }
        }
        .padding(.horizontal, 10).frame(height: 30)
        .background(c.rang != nil ? Color.fsAccent.opacity(0.14) : Color.fsPanel, in: Capsule())
        .overlay(Capsule().stroke(c.rang != nil ? Color.fsAccent.opacity(0.5) : Color.fsLine))
    }
}

/// How far a timer has run, as a ring. An alarm is a dot.
struct ClockRing: View {
    let c: Clock
    let now: Double
    var size: CGFloat = 22
    var body: some View {
        ZStack {
            Circle().stroke(Color.fsLine, lineWidth: 2)
            if let p = c.done(now) {
                Circle().trim(from: 0, to: max(0.001, min(1, p))).stroke(c.rang != nil ? Color.fsAccent : Color.fsAccent.opacity(c.paused != nil ? 0.5 : 1), style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
            } else {
                Circle().fill(c.rang != nil ? Color.fsAccent : Color.fsDim).frame(width: size * 0.28, height: size * 0.28)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Every timer and alarm, a box to set one, and the weather.
struct ClocksSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var typing: Bool
    @State private var city = ""
    @State private var found: [WeatherPlace]?
    @State private var finding = false
    @State private var picking = false

    private static let quick = [5, 15, 25]

    var body: some View {
        let draft = text.trimmingCharacters(in: .whitespaces).isEmpty ? nil : ClockText.parse(text)
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 10) {
                        Image(systemName: "timer").foregroundStyle(Color.fsDim)
                        TextField("10m tea · 7:30 standup", text: $text)
                            .font(.fs(.body))
                            .focused($typing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.done)
                            .onSubmit { add(draft) }
                        if !text.trimmingCharacters(in: .whitespaces).isEmpty {
                            Text(draft.map(ClockText.hint) ?? "Say a time").font(.fs(.footnote).weight(.medium)).foregroundStyle(draft == nil ? Color.fsDim : Color.fsAccent).lineLimit(1)
                            Button { add(draft) } label: { Image(systemName: "plus.circle.fill").font(.system(size: 22)).foregroundStyle(draft == nil ? Color.fsDim : Color.fsAccent) }
                                .buttonStyle(.plain).disabled(draft == nil).accessibilityLabel("Set it")
                        }
                    }
                    .fsRow()
                    if link.clocks.isEmpty {
                        HStack(spacing: 8) {
                            ForEach(Self.quick, id: \.self) { m in
                                Button { add(ClockDraft(kind: "timer", len: Double(m) * 60_000)) } label: {
                                    Text("\(m) min").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
                                        .padding(.horizontal, 14).frame(height: 32)
                                        .background(Color.fsRaised, in: Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                            Spacer(minLength: 0)
                        }
                        .fsRow()
                    }
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let now = ctx.date.timeIntervalSince1970 * 1000
                        VStack(spacing: 0) {
                            ForEach(Array(link.clocks.sorted(by: TodayStrip.order).enumerated()), id: \.element.id) { i, c in
                                if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.vertical, 8) }
                                ClockRow(c: c, now: now)
                            }
                        }
                    }
                    .fsRow()
                } header: { head("Timers and alarms") } footer: {
                    Text("\(Machine.Your) rings them, so they ring with this app closed. Type a length like 10m, or a time like 7:30. Add daily for every day.").font(.fs(.caption)).foregroundStyle(Color.fsDim)
                }
                weather
            }
            .listStyle(.insetGrouped)
            .fsList()
            .navigationTitle("Today")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() }.font(.fs(.body).weight(.semibold)) } }
            .fsBars()
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .onAppear { if link.weatherPlace != nil { link.weatherGet() } }
    }

    private func head(_ t: String) -> some View { Text(t).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDim).textCase(nil) }

    private func add(_ d: ClockDraft?) {
        guard let d else { return }
        if link.demo {
            let now = Date().timeIntervalSince1970 * 1000
            link.demoClocks(link.clocks + [Clock(id: UUID().uuidString, kind: d.kind, label: d.label, at: d.kind == "timer" ? now + d.len : d.at, len: d.kind == "timer" ? d.len : nil, daily: d.daily ? true : nil)])
            text = ""
            return
        }
        link.clockAdd(d) { ok in if ok { text = "" } }
    }

    @ViewBuilder private var weather: some View {
        Section {
            if let p = link.weatherPlace, !picking {
                HStack(alignment: .center, spacing: 14) {
                    Image(systemName: Sky.symbol(link.weather?.scene)).font(.system(size: 30)).foregroundStyle(Color.fsAccent).frame(width: 40)
                    VStack(alignment: .leading, spacing: 3) {
                        if let w = link.weather {
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text("\(w.temp)°").font(.fs(.title).weight(.semibold)).monospacedDigit()
                                Text(w.label ?? "").font(.fs(.callout)).foregroundStyle(Color.fsDim)
                            }
                            Text([w.high.map { "H \($0)°" }, w.low.map { "L \($0)°" }, w.feels.flatMap { abs($0 - w.temp) >= 3 ? "Feels \($0)°" : nil }].compactMap { $0 }.joined(separator: " · "))
                                .font(.fs(.footnote)).foregroundStyle(Color.fsDim).monospacedDigit()
                        } else {
                            Text("Reading the weather…").font(.fs(.callout)).foregroundStyle(Color.fsDim)
                        }
                        Text(p.name).font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Button { link.weatherSet(WeatherPlace(name: p.name, lat: p.lat, lon: p.lon, units: p.units == "c" ? "f" : "c")) } label: {
                        Text("°\(p.units.uppercased())").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
                            .padding(.horizontal, 10).frame(height: 28).background(Color.fsRaised, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Switch °C and °F")
                }
                .fsRow()
                Button { picking = true; found = nil; city = "" } label: { Text("Change the place").font(.fs(.body)).foregroundStyle(Color.fsAccent) }.fsRow()
                Button { link.weatherSet(nil) } label: { Text("Turn weather off").font(.fs(.body)).foregroundStyle(Color.fsDel) }.fsRow()
            } else {
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Color.fsDim)
                    TextField("Your city", text: $city)
                        .font(.fs(.body))
                        .submitLabel(.search)
                        .onSubmit(find)
                    if finding { ProgressView().controlSize(.small) }
                    else if city.trimmingCharacters(in: .whitespaces).count >= 2 {
                        Button("Find", action: find).font(.fs(.body).weight(.semibold)).foregroundStyle(Color.fsAccent).buttonStyle(.plain)
                    }
                }
                .fsRow()
                if let found {
                    if found.isEmpty { Text("Nothing by that name").font(.fs(.footnote)).foregroundStyle(Color.fsDim).fsRow() }
                    ForEach(found, id: \.self) { p in
                        Button { link.weatherSet(p); picking = false; self.found = nil } label: {
                            Text(p.name).font(.fs(.body)).foregroundStyle(Color.fsText).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .fsRow()
                    }
                }
                if picking { Button { picking = false; found = nil } label: { Text("Cancel").font(.fs(.body)).foregroundStyle(Color.fsAccent) }.fsRow() }
            }
        } header: { head("Weather") } footer: {
            Text("Off until you add a city. \(Machine.Your) reads it from Open-Meteo, free with no account. Only the city and its position are sent.").font(.fs(.caption)).foregroundStyle(Color.fsDim)
        }
    }

    private func find() {
        let q = city.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2, !finding else { return }
        if link.demo { found = Demo.places(q); return }
        finding = true
        link.weatherFind(q) { got in
            finding = false
            found = got
        }
    }
}

/// One timer or alarm: what's left, its name, and what you can do with it.
struct ClockRow: View {
    @Environment(Link.self) private var link
    let c: Clock
    let now: Double

    var body: some View {
        HStack(spacing: 12) {
            ClockRing(c: c, now: now)
            VStack(alignment: .leading, spacing: 1) {
                Text(c.rang != nil ? (c.kind == "timer" ? "Done" : ClockText.time(c.at)) : c.kind == "timer" ? ClockText.left(c.rest(now)) : ClockText.time(c.at))
                    .font(.fs(.headline)).monospacedDigit()
                    .foregroundStyle(c.rang != nil ? Color.fsAccent : Color.fsText)
                Text(c.label?.isEmpty == false ? c.label! : c.kind == "timer" ? ClockText.len(c.len ?? 0) : c.daily == true ? "Every day" : "Alarm")
                    .font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(1)
            }
            Spacer(minLength: 0)
            if c.rang != nil {
                pill("+5", primary: false) { snooze() }.accessibilityLabel("Ring again in 5 minutes")
                pill("Stop", primary: true) { stop(remove: false) }
            } else {
                if c.kind == "timer" {
                    round(c.paused != nil ? "play.fill" : "pause.fill") { pause() }.accessibilityLabel(c.paused != nil ? "Carry on" : "Pause")
                }
                round("xmark") { stop(remove: true) }.accessibilityLabel(c.kind == "timer" ? "Cancel" : "Remove")
            }
        }
    }

    private func pill(_ t: String, primary: Bool, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Text(t).font(.fs(.footnote).weight(.semibold)).foregroundStyle(primary ? Color.fsPage : Color.fsText)
                .padding(.horizontal, 12).frame(height: 30)
                .background(primary ? Color.fsAccent : Color.fsRaised, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func round(_ icon: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: icon).font(.system(size: 11, weight: .bold)).foregroundStyle(Color.fsText)
                .frame(width: 30, height: 30).background(Color.fsRaised, in: Circle())
        }
        .buttonStyle(.plain)
    }

    private func stop(remove: Bool) {
        if link.demo { link.demoClocks(link.clocks.filter { $0.id != c.id }); return }
        link.clockStop(c, remove: remove)
    }
    private func pause() {
        if link.demo {
            let t = Date().timeIntervalSince1970 * 1000
            link.demoClocks(link.clocks.map { x in
                guard x.id == c.id else { return x }
                var y = x
                if let p = x.paused { y = Clock(id: x.id, kind: x.kind, label: x.label, at: t + p, len: x.len) } else { y.paused = max(1000, x.at - t) }
                return y
            })
            return
        }
        link.clockPause(c)
    }
    private func snooze() {
        if link.demo {
            let t = Date().timeIntervalSince1970 * 1000
            link.demoClocks(link.clocks.map { $0.id == c.id ? Clock(id: c.id, kind: c.kind, label: c.label, at: t + 300_000, len: c.kind == "timer" ? 300_000 : nil) : $0 })
            return
        }
        link.clockSnooze(c)
    }
}

/// A timer or alarm that just rang, over everything until you stop it or it has shown a minute.
struct RingBanner: View {
    @Environment(Macs.self) private var macs

    var body: some View {
        let link = macs.active
        Group {
            if let c = link.rung {
                HStack(spacing: 12) {
                    Image(systemName: "bell.fill").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.fsAccent)
                        .frame(width: 32, height: 32).background(Color.fsAccent.opacity(0.14), in: Circle())
                    VStack(alignment: .leading, spacing: 1) {
                        Text(ClockText.name(c)).font(.fs(.subheadline).weight(.semibold)).foregroundStyle(Color.fsText).lineLimit(1)
                        Text(c.kind == "timer" ? "Done" : ClockText.time(c.at)).font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                    }
                    Spacer(minLength: 0)
                    Button { link.rung = nil; link.clockSnooze(c) } label: {
                        Text("+5 min").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsText)
                            .padding(.horizontal, 12).frame(height: 30).background(Color.fsRaised, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    Button { link.rung = nil; link.clockStop(c) } label: {
                        Text("Stop").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsPage)
                            .padding(.horizontal, 14).frame(height: 30).background(Color.fsAccent, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                .padding(12)
                .background(Color.fsRaised, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Color.fsLine))
                .shadow(color: .black.opacity(0.15), radius: 16, y: 6)
                .padding(.horizontal, 12)
                .transition(.move(edge: .top).combined(with: .opacity))
                .gesture(DragGesture().onEnded { v in if v.translation.height < -10 { withAnimation { link.rung = nil } } })
                .task(id: c.id + "\(c.rang ?? 0)") {
                    try? await Task.sleep(for: .seconds(60))
                    withAnimation { if link.rung?.id == c.id { link.rung = nil } }
                }
            }
        }
        .animation(.spring(duration: 0.35), value: link.rung)
    }
}
