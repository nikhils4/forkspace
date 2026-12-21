import SwiftUI

// Repeating tasks: the Mac runs them by itself, with nothing open. Set one up from a chat or from
// Settings; see, change and stop them here. Same as the desktop's Repeats.

/// What the setup sheet opens with: a chat, one you already have, or nothing.
struct RepeatTarget: Identifiable {
    var task: RepeatTask?
    var agent: String?
    var prompt = ""
    let id = UUID()
}

struct RepeatForm: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let target: RepeatTarget
    @State private var prompt = ""
    @State private var project = ""
    @State private var daily = true
    @State private var time = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var days: Set<Int> = Set(0...6)
    @State private var every = 60
    /// Asked every time: nothing is picked for you.
    @State private var notify: Bool?
    @State private var remember = true
    @State private var sending = false
    @State private var filled = false

    private static let gaps = [15, 30, 60, 120, 180, 240, 360, 480, 720, 1440]
    private static let letters = ["S", "M", "T", "W", "T", "F", "S"]
    private static let names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    private var text: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ready: Bool { !text.isEmpty && notify != nil && (!daily || !days.isEmpty) && (target.task != nil || target.agent != nil || !project.isEmpty) }

    static func gap(_ m: Int) -> String {
        m < 60 ? "\(m) minutes" : m == 60 ? "Hour" : m % 60 == 0 ? "\(m / 60) hours" : "\(m) minutes"
    }

    var body: some View {
        NavigationStack {
            Form { Group {
                Section {
                    TextField("Check the error log and tell me what's new", text: $prompt, axis: .vertical).lineLimit(3...8)
                } header: { head("What to do each time") }

                if target.task == nil && target.agent == nil {
                    Section {
                        Picker("Project", selection: $project) { ForEach(link.projects) { Text($0.name).tag($0.id) } }
                    } footer: { foot("The first run starts a chat there. Later runs go on in it.") }
                }

                Section {
                    Picker("When", selection: $daily) { Text("At a time").tag(true); Text("Every so often").tag(false) }.pickerStyle(.segmented)
                    if daily {
                        DatePicker("Time", selection: $time, displayedComponents: .hourAndMinute)
                        HStack {
                            ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { d in
                                let on = days.contains(d)
                                Button { if on { days.remove(d) } else { days.insert(d) } } label: {
                                    Text(Self.letters[d]).font(.fs(.footnote).weight(.semibold))
                                        .foregroundStyle(on ? Color.fsText : Color.fsDim)
                                        .frame(maxWidth: .infinity, minHeight: 34)
                                        .background(Circle().fill(on ? Color.fsAccent.opacity(0.18) : .clear))
                                        .overlay(Circle().stroke(on ? Color.fsAccent : Color.fsLine))
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(Self.names[d])
                                .accessibilityAddTraits(on ? .isSelected : [])
                            }
                        }
                    } else {
                        Picker("Every", selection: $every) {
                            ForEach(Array(Set(Self.gaps + [every])).sorted(), id: \.self) { Text(Self.gap($0)).tag($0) }
                        }
                    }
                } header: { head("When") } footer: { if daily { foot("\(Machine.Your)'s time.") } }

                Section {
                    Picker("When a run finishes", selection: $notify) { Text("Notify me").tag(Bool?.some(true)); Text("Don't notify me").tag(Bool?.some(false)) }.pickerStyle(.segmented)
                } header: { head("When a run finishes") } footer: { foot("You always hear about it when a run needs you or fails.") }

                Section {
                    Toggle("Remember this chat", isOn: $remember)
                } footer: {
                    foot("Off: each run starts clean, which costs less when runs are frequent.\n\nIt runs as long as Forkspace is running on \(Machine.your) and the \(Machine.noun) is awake. If a time is missed, it runs once when it's back.")
                }
            }.fsRow() }
            .fsList()
            .navigationTitle(target.task == nil ? "Repeat on a schedule" : "Repeating task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save", action: save).fontWeight(.semibold).disabled(!ready || sending) }
            }
            .fsBars()
            .onAppear(perform: fill)
        }
        .fsLook()
    }

    private func head(_ s: String) -> some View { Text(s).font(.fs(.footnote)).foregroundStyle(Color.fsDim) }
    private func foot(_ s: String) -> some View { Text(s).font(.fs(.footnote)).foregroundStyle(Color.fsDim) }

    private func fill() {
        guard !filled else { return }
        filled = true
        prompt = target.task?.prompt ?? target.prompt
        project = link.projects.first(where: { $0.home != true })?.id ?? link.projects.first?.id ?? ""
        guard let t = target.task else { return }
        daily = t.every == nil
        if let e = t.every { every = e }
        if let p = t.time?.split(separator: ":").compactMap({ Int($0) }), p.count == 2 { time = Calendar.current.date(bySettingHour: p[0], minute: p[1], second: 0, of: Date()) ?? time }
        if let d = t.days { days = Set(d) }
        notify = t.notify
        remember = t.fresh != true
    }

    private func save() {
        guard let notify else { return }
        var b: [String: Any] = ["op": "saveRepeat", "text": text, "notify": notify, "fresh": !remember]
        if let t = target.task { b["item"] = t.id } else if let a = target.agent { b["agent"] = a } else { b["project"] = project }
        if daily {
            let c = Calendar.current.dateComponents([.hour, .minute], from: time)
            b["time"] = String(format: "%02d:%02d", c.hour ?? 9, c.minute ?? 0)
            b["days"] = days.sorted()
        } else { b["every"] = every }
        // Online: wait for the Mac, so a refusal keeps what you typed. Offline it's queued.
        let online = link.status == .online && !link.demo
        sending = online
        link.act(b) { r in
            sending = false
            if r.ok && online { dismiss() }
        }
        if !online { dismiss() }
    }
}

/// Every repeating task, or just one chat's.
struct RepeatsView: View {
    @Environment(Link.self) private var link
    var agent: String?
    /// What a new one for this chat starts with.
    var prompt = ""
    @State private var editing: RepeatTarget?
    @State private var deleting: RepeatTask?

    private var list: [RepeatTask] { (link.repeats ?? []).filter { agent == nil || $0.agent == agent } }

    var body: some View {
        Form { Group {
            if list.isEmpty {
                Section { Text("Something you want done every morning, or every hour? Set it up once and \(Machine.your) does it by itself, with nothing open.").font(.fs(.subheadline)).foregroundStyle(Color.fsDim) }
            }
            ForEach(list) { t in
                Section {
                    Button { editing = RepeatTarget(task: t) } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(t.prompt).lineLimit(2).foregroundStyle(t.on ? Color.fsText : Color.fsDim)
                            Text(t.when).font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                            Text(t.status).font(.fs(.footnote)).foregroundStyle(t.failed == true ? Color.fsDel : Color.fsDim)
                            Text([agent == nil ? link.projects.first(where: { $0.id == t.project })?.name : nil, t.notify ? "Notifies you" : "Quiet"].compactMap { $0 }.joined(separator: " · "))
                                .font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .accessibilityHint("Edit")
                    Toggle("On", isOn: Binding(get: { t.on }, set: { link.act(["op": "saveRepeat", "item": t.id, "on": $0]) }))
                    HStack {
                        Button("Run now") { link.act(["op": "runRepeat", "item": t.id]) }.foregroundStyle(t.on ? Color.fsAccent : Color.fsDim).disabled(!t.on)
                        Spacer()
                        Button("Delete", role: .destructive) { deleting = t }.foregroundStyle(Color.fsDel)
                    }
                    .buttonStyle(.borderless)
                }
            }
            Section { Button { editing = RepeatTarget(agent: agent, prompt: prompt) } label: { Label("New repeating task", systemImage: "plus.circle") } }
        }.fsRow() }
        .fsList()
        .navigationTitle("Repeats")
        .navigationBarTitleDisplayMode(.inline)
        .fsBars()
        .sheet(item: $editing) { RepeatForm(target: $0) }
        .confirmationDialog("Delete this repeating task?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { t in
            Button("Delete", role: .destructive) { link.act(["op": "deleteRepeat", "item": t.id]) }
        } message: { _ in Text("It stops running. Its chat stays.") }
    }
}
