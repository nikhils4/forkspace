import Foundation

/// What the phone calls the machine it's paired with: a Mac, or a server for a cloud copy.
/// The machine says which in its snapshot ("cloud" in can).
enum Machine {
    private static let key = "fs.machine.cloud"
    static var cloud: Bool {
        get { UserDefaults.standard.bool(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
    static var noun: String { cloud ? "server" : "Mac" }
    static var your: String { "your \(noun)" }
    static var Your: String { "Your \(noun)" }
}

// What the Mac sends. Everything past the ids is optional: an older Mac sends less, and the app
// shows what it has. Lists decode item by item, so one odd item is skipped, not the whole list.

/// A list that keeps the items it can read and skips the rest.
struct Lossy<T: Decodable>: Decodable {
    var items: [T] = []
    private struct Skip: Decodable { init(from _: Decoder) {} }
    init(from d: Decoder) throws {
        var c = try d.unkeyedContainer()
        while !c.isAtEnd {
            if let v = try? c.decode(T.self) { items.append(v) } else { _ = try? c.decode(Skip.self) }
        }
    }
}

extension KeyedDecodingContainer {
    func list<T: Decodable>(_ key: Key) -> [T] { ((try? decodeIfPresent(Lossy<T>.self, forKey: key)) ?? nil)?.items ?? [] }
    func maybe<T: Decodable>(_ key: Key) -> T? { (try? decodeIfPresent(T.self, forKey: key)) ?? nil }
}

struct Todo: Codable, Identifiable, Hashable {
    let id: String
    var text: String
    /// doing, todo, backlog or done
    var status: String
    var priority: Int?
    var at: Double?
}

struct Project: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    var home: Bool?
    var path: String?
    var git: Bool?
    var permissionMode: String?
    var model: String?
    var effort: String?
    var team: Bool?
    var autoFix: Bool?
    var protectedBranches: [String]?
    var todos: [Todo]?
    /// Where this project's app runs on the Mac ("localhost:3000"), when the Mac lets the phone open it.
    var app: String?
    /// Where the app starts when its address has a path ("/admin/").
    var appHome: String?
    /// New agents start in Plan (Forkspace 0.209).
    var planFirst: Bool?
    /// The project's Run buttons, when the Mac lets this phone run commands (Forkspace 0.209).
    var runScripts: [RunScript]?

    enum CodingKeys: String, CodingKey { case id, name, home, path, git, permissionMode, model, effort, team, autoFix, protectedBranches, todos, app, appHome, planFirst, runScripts }
    init(id: String, name: String, path: String? = nil, git: Bool? = nil, permissionMode: String? = nil, model: String? = nil, effort: String? = nil, team: Bool? = nil, autoFix: Bool? = nil, protectedBranches: [String]? = nil, todos: [Todo]? = nil) {
        self.id = id; self.name = name; self.path = path; self.git = git; self.permissionMode = permissionMode; self.model = model
        self.effort = effort; self.team = team; self.autoFix = autoFix; self.protectedBranches = protectedBranches; self.todos = todos
    }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.maybe(.name) ?? "Project"
        home = c.maybe(.home); path = c.maybe(.path); git = c.maybe(.git); permissionMode = c.maybe(.permissionMode); model = c.maybe(.model)
        effort = c.maybe(.effort); team = c.maybe(.team); autoFix = c.maybe(.autoFix); protectedBranches = c.maybe(.protectedBranches)
        todos = c.list(.todos)
        app = c.maybe(.app)
        appHome = c.maybe(.appHome)
        planFirst = c.maybe(.planFirst)
        runScripts = c.maybe(.runScripts)
    }
}

/// A named command from the project's settings on the Mac: Dev, Test.
struct RunScript: Codable, Hashable { let name: String; let cmd: String }

struct PrSummary: Codable, Hashable {
    let number: Int
    let url: String
    var state: String?
    var draft: Bool?
    var failing: Int?
    var pending: Int?
    var passing: Int?
    var comments: Int?
    var conflicts: Bool?
    var changes: Bool?
    /// The agent stopped chasing it (Forkspace 0.145): over to you, and why.
    var need: String?

    /// Failing, conflicting, or handed back to you.
    var bad: Bool { (failing ?? 0) > 0 || conflicts == true || need != nil }

    var label: String {
        if need != nil && state == "OPEN" { return "Needs you" }
        if state == "MERGED" { return "Merged" }
        if state == "CLOSED" { return "Closed" }
        if conflicts == true { return "Conflicts" }
        if (failing ?? 0) > 0 { return "\(failing ?? 0) failing" }
        if (pending ?? 0) > 0 { return "Checks running" }
        if changes == true { return "Changes asked" }
        return draft == true ? "Draft" : "Open"
    }
}

struct Kept: Codable, Hashable {
    let mode: String
    var commit: String?
    var files: Int?
}

/// A quick look at what an agent is asking, so you can answer from a list.
struct Ask: Codable, Hashable {
    let step: String
    let requestId: String
    let tool: String
    var what: String?
    var canAlways: Bool?
    var question: Bool?
    /// Which of its chats asks ("PR #12"), when it isn't the main one (Forkspace 0.177).
    var branch: String?
    var label: String?
}

struct Agent: Codable, Identifiable, Hashable {
    let id: String
    var tip: String?
    let project: String
    let title: String
    /// needs, working, failed, ready or done
    let stage: String
    let at: Double
    var startedAt: Double?
    var steps: Int?
    let last: String
    var cost: Double?
    var files: Int?
    var add: Int?
    var del: Int?
    var gitBranch: String?
    /// The team's stage when it runs as a team; "next" when the next message starts one.
    var team: String?
    var pr: PrSummary?
    /// Every pull request it opened, oldest first (Forkspace 0.175). The oldest merged ones are only counted.
    var prs: [PrLine]?
    var morePrs: Int?
    var kept: Kept?
    var discarded: Bool?
    /** Finished because its pull request was merged or closed, not marked done. You can still reply. */
    var closedBy: String?
    var memo: String?
    var subs: [SubRun]?
    var ask: Ask?
    /// You moved it to Active or Idle yourself (Forkspace 0.161).
    var shelf: Shelf?
    /// One of its pull requests is open, on any of its branches.
    var openPr: Bool?
    /// Only a repeating task's quiet run did something: no news, and it stays where it is in the list.
    var quiet: Bool?
}

/// A task the Mac runs by itself (Forkspace 0.162). `when` and `status` are the Mac's own words.
struct RepeatTask: Codable, Identifiable, Hashable {
    let id: String
    let project: String
    var agent: String?
    let prompt: String
    var every: Int?
    var time: String?
    var days: [Int]?
    var fresh: Bool?
    let notify: Bool
    var on: Bool
    let when: String
    let status: String
    var failed: Bool?
}

struct Shelf: Codable, Hashable { let to: String; let at: Double }

struct SubRun: Codable, Hashable { let what: String; var tools: Int?; var start: Double? }

struct Edit: Codable, Hashable { let old: String; let new: String }

struct SubAgent: Codable, Hashable {
    var state: String?
    var task: String?
    var now: String?
    var tools: Int?
    var report: String?
    var ms: Double?
}

struct CardLearn: Codable, Hashable { var mark: String?; var again: String? }

struct Item: Codable, Hashable {
    /// said, you, think or tool
    let k: String
    var id: String?
    var text: String?
    var name: String?
    var what: String?
    /// The whole command, when `what` was cut short (Forkspace 0.185).
    var cmd: String?
    var err: Bool?
    var open: Bool?
    var out: String?
    var edit: Edit?
    var sub: SubAgent?
    /// A Mac on Forkspace 0.123 marks what a step changed with a "changed" item.
    var files: Int?
    var add: Int?
    var del: Int?
    /// A live note from the agent (Forkspace 0.144): why, concept, decision or look.
    var nk: String?
    var concept: String?
    /// A live diagram from the agent (Forkspace 0.152): drawn as a card.
    var dg: Diagram?
    /// Whether you got that card, and the other explanation you asked for (Forkspace 0.164).
    var learn: CardLearn?
    /// Screenshots this call returned (Forkspace 0.152), fetched with the "shot" op.
    var shots: [String]?
    /// What a command is for, in plain words (Forkspace 0.209).
    var desc: String?
    /// An agent's own review: what it looks at hardest, and the repo when it's another one (0.209).
    var focus: String?
    var `where`: String?

    /// A shell command or an agent's own review: shown on its own, with its output as it runs.
    var isCommand: Bool { name == "Bash" || (name ?? "").hasSuffix("review_changes") }
}

struct DiffStat: Codable, Hashable { let files: Int; let add: Int; let del: Int }

struct Step: Codable, Identifiable, Hashable {
    let id: String
    let prompt: String
    let status: String
    let at: Double
    var ms: Double?
    var cost: Double?
    var error: String?
    /// The model that ran out of usage, when that is why it failed.
    var outOf: String?
    /// Claude Code is logged out on the Mac, so it stopped (Forkspace 0.186).
    var loggedOut: Bool?
    var diff: DiffStat?
    var role: String?
    /// Started by Forkspace from what's on GitHub (0.175).
    var auto: AutoStep?
    /// Forkspace started it (a GitHub fix, the review's findings), not you (0.199).
    var started: Bool?
    var items: [Item]
    /// Tool calls the Mac left out because the step is so long (Forkspace 0.177). What was said is always here.
    var hidden: Int?
    /// The AI service is busy and it's trying again, in words.
    var slow: String?
    /// Side questions about this step's answer.
    var asides: [SideQ] = []
    /// Plan first (Forkspace 0.209): "plan" only planned, "build" built an approved plan.
    var plan: String?
    /// A finished plan, still the newest in its chat: Build it and Change plan show under it.
    var buildable: Bool?

    enum CodingKeys: String, CodingKey { case id, prompt, status, at, ms, cost, error, outOf, loggedOut, diff, role, auto, started, items, hidden, slow, asides, plan, buildable }
    init(id: String, prompt: String, status: String, at: Double, ms: Double? = nil, cost: Double? = nil, error: String? = nil, diff: DiffStat? = nil, role: String? = nil, items: [Item]) {
        self.id = id; self.prompt = prompt; self.status = status; self.at = at; self.ms = ms; self.cost = cost
        self.error = error; self.diff = diff; self.role = role; self.items = items
    }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        prompt = c.maybe(.prompt) ?? ""
        status = c.maybe(.status) ?? "done"
        at = c.maybe(.at) ?? 0
        ms = c.maybe(.ms); cost = c.maybe(.cost); error = c.maybe(.error); outOf = c.maybe(.outOf); loggedOut = c.maybe(.loggedOut); diff = c.maybe(.diff); role = c.maybe(.role); auto = c.maybe(.auto); started = c.maybe(.started)
        items = c.list(.items)
        hidden = c.maybe(.hidden)
        slow = c.maybe(.slow)
        asides = c.list(.asides)
        plan = c.maybe(.plan)
        buildable = c.maybe(.buildable)
    }
}

/// Forkspace's own review of a chat's latest change, under the step it read (Forkspace 0.209).
struct StepReview: Codable, Hashable {
    let step: String
    /// checking, clean, fixing, found, settled, failed, skipped
    var stage: String
    /// Newer steps came after it.
    var later: Bool?
    var rounds: Int?
    var found: [String]?
    var minor: [String]?
    var note: String?
    var at: Double?
    var trail: ReviewTrail?
}

/// The review in the open: the files, where it is, what its reviewers opened and ran, what they raised.
struct ReviewTrail: Codable, Hashable {
    var files: [String] = []
    var stage: String?
    var looks: [Peek] = []
    var lookCount: Int?
    var thought: String?
    var raised: [Raised]?
    var kept: Int?
    struct Peek: Codable, Hashable { var who: String?; let tool: String; let what: String; var at: Double? }
    struct Raised: Codable, Hashable { let what: String; var `where`: String?; var severity: String? }

    enum CodingKeys: String, CodingKey { case files, stage, looks, lookCount, thought, raised, kept }
    init(files: [String], stage: String?, looks: [Peek], lookCount: Int?, thought: String? = nil, raised: [Raised]? = nil, kept: Int? = nil) {
        self.files = files; self.stage = stage; self.looks = looks; self.lookCount = lookCount; self.thought = thought; self.raised = raised; self.kept = kept
    }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        files = c.list(.files); stage = c.maybe(.stage); looks = c.list(.looks); lookCount = c.maybe(.lookCount)
        thought = c.maybe(.thought); raised = c.maybe(.raised); kept = c.maybe(.kept)
    }
}

/// A timer or an alarm, kept and rung by the Mac (Forkspace 0.209).
struct Clock: Codable, Hashable, Identifiable {
    let id: String
    /// timer or alarm
    let kind: String
    var label: String?
    /// When it rings (ms).
    let at: Double
    /// A timer's whole length (ms).
    var len: Double?
    /// A paused timer: what's left (ms).
    var paused: Double?
    var daily: Bool?
    /// It rang at this time and waits for you to stop it.
    var rang: Double?
}

/// Where the weather is for. Only this goes to the weather service, from the Mac.
struct WeatherPlace: Codable, Hashable { let name: String; let lat: Double; let lon: Double; var units: String }

/// The weather now, in words and as a picture (Forkspace 0.209).
struct WeatherNow: Codable, Hashable {
    var place: String?
    var units: String?
    let temp: Int
    var feels: Int?
    var high: Int?
    var low: Int?
    var label: String?
    /// sun, moon, cloud, fog, rain, snow, storm
    var scene: String?
    var at: Double?
}

struct SideAsk: Codable, Hashable { let requestId: String; let tool: String; var what: String?; var canAlways: Bool? }

/// A side question about part of a step's answer, and its answer. Never part of the thread.
struct SideQ: Codable, Hashable, Identifiable {
    let id: String
    let quote: String
    var root: String?
    let question: String
    var answer: String
    var at: Double?
    var busy: Bool?
    var doing: String?
    var error: String?
    var pending: SideAsk?
}

struct QOption: Codable, Hashable { let label: String; var description: String? }
struct Question: Codable, Hashable {
    let question: String
    var header: String?
    var multi: Bool?
    let options: [QOption]
}

struct Pending: Codable, Hashable {
    let step: String
    let requestId: String
    let tool: String
    let what: String
    var why: String?
    var does: String?
    var risk: String?
    var canAlways: Bool?
    var edit: Edit?
    var questions: [Question]?
}

struct Queued: Codable, Hashable, Identifiable { let id: String; let text: String }
struct PlanItem: Codable, Hashable { let text: String; let status: String }

struct TeamCheckLine: Codable, Hashable { let cmd: String; let ok: Bool; var skipped: String? }
struct Finding: Codable, Hashable {
    let what: String
    var `where`: String?
    let severity: String
    let sure: String
    let inScope: Bool
}
struct Round: Codable, Hashable {
    let n: Int
    var verdict: String?
    var summary: String?
    var busy: String?
    var error: String?
    let checks: [TeamCheckLine]
    let findings: [Finding]
}
struct BriefCheck: Codable, Hashable { let id: String; let text: String }
struct BriefPart: Codable, Hashable { let id: String; let title: String }
struct Brief: Codable, Hashable {
    let goal: String
    let approach: [String]
    let checks: [BriefCheck]
    let outOfScope: [String]
    let questions: [String]
    var parts: [BriefPart]?
}
struct Evidence: Codable, Hashable { let id: String; let status: String; let proof: String }
struct Team: Codable, Hashable {
    let stage: String
    var note: String?
    var maxRounds: Int?
    var brief: Brief?
    var rounds: [Round]
    var evidence: [Evidence]?
    /// Steps only you can do; the team waits until you reply or carry on.
    var handoff: Handoff?
    struct Handoff: Codable, Hashable { var why: String?; var `do`: [String]? }

    enum CodingKeys: String, CodingKey { case stage, note, maxRounds, brief, rounds, evidence, handoff }
    init(stage: String, note: String? = nil, maxRounds: Int? = nil, brief: Brief? = nil, rounds: [Round], evidence: [Evidence]? = nil) {
        self.stage = stage; self.note = note; self.maxRounds = maxRounds; self.brief = brief; self.rounds = rounds; self.evidence = evidence
    }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        stage = c.maybe(.stage) ?? "building"
        note = c.maybe(.note); maxRounds = c.maybe(.maxRounds); brief = c.maybe(.brief)
        rounds = c.list(.rounds); evidence = c.list(.evidence); handoff = c.maybe(.handoff)
    }
}

struct PrItem: Codable, Hashable {
    let kind: String
    let title: String
    var body: String?
    var path: String?
    var line: Int?
    var who: String?
    var url: String?
}

struct Detail: Codable {
    var agent: Agent
    var earlier: Int?
    var steps: [Step]
    /// What this chat asks you. Another chat's question is in `pendingElsewhere`, never here.
    var pending: Pending?
    /// Another chat of this agent waits for you, and this one doesn't (Forkspace 0.177).
    var pendingElsewhere: Elsewhere?
    /// This chat is at work or waiting for you, whatever the agent's other chats do. Nil: an older Mac.
    var busy: Bool?
    var queued: [Queued]
    var plan: [PlanItem]
    var team: Team?
    var prItems: [PrItem]
    var canKeep: Bool?
    /// The line you're on, and every line this agent has when it has more than one.
    var branch: String?
    var branches: [BranchLine]?
    /// Team mode for this tab: on (now or for the next message), and who reviews.
    var teamTab: TeamTab?
    /// What ran in this agent's shells, from anywhere.
    var runs: [RunLog]?
    /// Plan is offered in this chat's message box (Forkspace 0.209).
    var canPlan: Bool?
    /// Forkspace's review of this chat's latest change (Forkspace 0.209).
    var review: StepReview?

    struct BranchLine: Codable, Hashable, Identifiable { let id: String; let label: String; var from: String?; var at: Double?; var busy: Bool? }
    struct TeamTab: Codable, Hashable { var on: Bool?; var reviewer: String? }
    struct Elsewhere: Codable, Hashable { let branch: String; let label: String }

    enum CodingKeys: String, CodingKey { case agent, earlier, steps, pending, queued, plan, team, prItems, canKeep, items, branch, branches, teamTab, runs, pendingElsewhere, busy, canPlan, review }
    init(agent: Agent, earlier: Int? = nil, steps: [Step], pending: Pending?, queued: [Queued], plan: [PlanItem], team: Team?, prItems: [PrItem], canKeep: Bool? = nil) {
        self.agent = agent; self.earlier = earlier; self.steps = steps; self.pending = pending; self.queued = queued
        self.plan = plan; self.team = team; self.prItems = prItems; self.canKeep = canKeep
    }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        agent = try c.decode(Agent.self, forKey: .agent)
        earlier = c.maybe(.earlier)
        steps = c.list(.steps)
        // A Mac on Forkspace 0.123 sends one flat list of items.
        if steps.isEmpty, c.contains(.items) {
            steps = [Step(id: agent.id, prompt: "", status: agent.stage == "working" ? "running" : "done", at: agent.at, items: c.list(.items))]
        }
        // That Mac also leaves the counts off the agent: add them up from its "changed" items.
        if agent.files == nil {
            let changed = steps.flatMap(\.items).filter { $0.k == "changed" }
            let files = changed.reduce(0) { $0 + ($1.files ?? 0) }
            if files > 0 {
                agent.files = files
                agent.add = changed.reduce(0) { $0 + ($1.add ?? 0) }
                agent.del = changed.reduce(0) { $0 + ($1.del ?? 0) }
            }
        }
        pending = c.maybe(.pending)
        queued = c.list(.queued)
        plan = c.list(.plan)
        team = c.maybe(.team)
        prItems = c.list(.prItems)
        canKeep = c.maybe(.canKeep)
        branch = c.maybe(.branch); branches = c.maybe(.branches); teamTab = c.maybe(.teamTab); runs = c.maybe(.runs)
        pendingElsewhere = c.maybe(.pendingElsewhere); busy = c.maybe(.busy)
        canPlan = c.maybe(.canPlan); review = c.maybe(.review)
    }
    func encode(to e: Encoder) throws {
        var c = e.container(keyedBy: CodingKeys.self)
        // Everything the page shows: this is also how it's kept on the phone between launches.
        try c.encode(agent, forKey: .agent); try c.encodeIfPresent(earlier, forKey: .earlier); try c.encode(steps, forKey: .steps)
        try c.encodeIfPresent(pending, forKey: .pending); try c.encodeIfPresent(pendingElsewhere, forKey: .pendingElsewhere); try c.encodeIfPresent(busy, forKey: .busy)
        try c.encode(queued, forKey: .queued); try c.encode(plan, forKey: .plan); try c.encodeIfPresent(team, forKey: .team)
        try c.encode(prItems, forKey: .prItems); try c.encodeIfPresent(canKeep, forKey: .canKeep)
        try c.encodeIfPresent(branch, forKey: .branch); try c.encodeIfPresent(branches, forKey: .branches)
        try c.encodeIfPresent(teamTab, forKey: .teamTab); try c.encodeIfPresent(runs, forKey: .runs)
    }
}

struct Snapshot: Codable {
    var proto: Int?
    let mac: String
    var showCode: Bool?
    var allowRun: Bool?
    var projects: [Project]
    var agents: [Agent]
    var history: [Agent]?
    /// nil: this Mac is older than repeating tasks.
    var repeats: [RepeatTask]?
    /// What this Mac understands (Forkspace 0.177): line, todos, history.
    var can: [String]?
    /// Finished agents it has beyond the ones in `history`.
    var historyMore: Int?
    /// Timers and alarms, and where the weather is for (Forkspace 0.209).
    var clocks: [Clock]?
    var weatherPlace: WeatherPlace?

    enum CodingKeys: String, CodingKey { case proto, mac, showCode, allowRun, projects, agents, history, repeats, can, historyMore, clocks, weatherPlace }
    init(proto: Int? = 2, mac: String, showCode: Bool?, projects: [Project], agents: [Agent], history: [Agent]?) {
        self.proto = proto; self.mac = mac; self.showCode = showCode; self.projects = projects; self.agents = agents; self.history = history
    }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        mac = try c.decode(String.self, forKey: .mac)
        proto = c.maybe(.proto) ?? 1
        showCode = c.maybe(.showCode)
        allowRun = c.maybe(.allowRun)
        projects = c.list(.projects)
        agents = c.list(.agents)
        history = c.list(.history)
        repeats = c.maybe(.repeats)
        can = c.maybe(.can)
        historyMore = c.maybe(.historyMore)
        clocks = c.maybe(.clocks)
        weatherPlace = c.maybe(.weatherPlace)
    }
}

/// A change as the Mac sends it. Too big: every file is still listed, the biggest ones cut short.
struct DiffText: Decodable, Hashable {
    var diff: String
    var cut: Bool?
    /// The files cut short, with what they really add and remove.
    var cutFiles: [CutFile]?
    /// Files that aren't listed at all (only with thousands of them).
    var moreFiles: Int?
    struct CutFile: Codable, Hashable { let path: String; let add: Int; let del: Int }
}

/// A command's terminal on the Mac, as the phone last saw it.
struct RunPeek: Codable, Hashable {
    var gone: Bool?
    var busy: Bool?
    var running: String?
    var exited: Int?
    var finished: Int?
    var lastExit: Int?
    var out: String?
    /// Command by command, from a Mac on 0.185.
    var blocks: [TermBlock]?
    var before: String?
}

/// One command in a terminal and what it printed. No exit code while it runs.
struct TermBlock: Codable, Hashable { let cmd: String; let out: String; var exit: Int? }

/// A terminal of the agent's project on the Mac: its own, another agent's, or one opened on the Mac.
struct TermItem: Codable, Hashable, Identifiable {
    let id: String
    let label: String
    var mine: Bool?
    var busy: Bool?
    var running: String?
    var exited: Int?
    var lastExit: Int?
    var cmd: String?
    var at: Double?
}

struct ModelChoice: Codable, Hashable, Identifiable {
    let value: String
    let name: String
    var description: String?
    var efforts: [String]?
    var id: String { value }
}

/// Something that happened, for the activity sidebar.
struct Activity: Identifiable, Hashable {
    let id = UUID()
    let agent: String
    let title: String
    let project: String
    let stage: String
    let text: String
    let at: Date
}

extension Agent {
    var live: Bool { stage != "done" }
    /** Can you still send it a message? Marked done or discarded, no; merged or closed PR, yes. */
    var open: Bool { live || closedBy != nil }
    /** What to show, like the desktop: Ready only until you open it after it finished, then Idle. */
    var state: String { stage == "ready" && !Seen.shared.unseen.contains(id) ? "idle" : stage }
    /// The state in words. Just finished isn't Idle yet.
    var stateLabel: String { state == "idle" && active ? "Finished" : StageStyle.of(state).label }
    /// Working or waiting on you: it can't be put away until it's done.
    var held: Bool { stage == "working" || stage == "needs" }
    /// Active or idle, the desktop's rule (isActive in shared/stage.ts): it stays Active until you put
    /// it away. Finishing, a merged pull request or quiet hours never move it.
    var active: Bool {
        if (held && !(quiet == true && stage == "working")) || shelf?.to == "active" { return true }
        if let s = shelf, s.to == "idle", at <= s.at { return false }
        return true
    }
}

/// Agents that finished since you last opened them, the desktop's Ready. Kept on this phone.
@Observable
final class Seen: @unchecked Sendable {
    nonisolated(unsafe) static let shared = Seen()
    private(set) var unseen: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "unseen") ?? [])
    func mark(_ id: String) { guard !unseen.contains(id) else { return }; unseen.insert(id); save() }
    /// When you first opened each finished agent, kept for two days.
    private(set) var times: [String: Double] = UserDefaults.standard.dictionary(forKey: "seenAt") as? [String: Double] ?? [:]
    func clear(_ id: String) {
        guard unseen.contains(id) else { return }
        unseen.remove(id)
        let now = Date().timeIntervalSince1970 * 1000
        times = times.filter { now - $0.value < 2 * 86_400_000 }
        times[id] = now
        UserDefaults.standard.set(times, forKey: "seenAt")
        save()
    }
    private func save() { UserDefaults.standard.set(Array(unseen), forKey: "unseen") }
}

extension Agent {
    var startedDate: Date { Date(timeIntervalSince1970: (startedAt ?? at) / 1000) }
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

/// A photo or file sent up to the Mac before the message that uses it.
struct Attachment: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let kind: String
    let size: Int
    var dict: [String: Any] { ["id": id, "name": name, "kind": kind, "size": size] }
}

/// What Explain wrote: where an agent stands, or what a change or a file does.
/// "Walk me through it": a change as a guided tour of its code, one stop at a time (Forkspace 0.179).
struct Tour: Codable, Hashable {
    var title: String
    var intro: String
    var stops: [Stop]
    var skipped: [Skip]
    var left: [Left]?
    struct Stop: Codable, Hashable {
        var title: String
        var file: String
        var from: Int
        var to: Int
        var code: [String]
        var added: [Int]
        var say: String
        var notice: String?
        var check: Check?
    }
    struct Check: Codable, Hashable { var q: String; var a: String }
    struct Skip: Codable, Hashable { var file: String; var why: String }
    struct Left: Codable, Hashable { var file: String; var part: Bool? }
}

struct Explained: Codable, Hashable {
    var scope: String
    var asked: String?
    var done: [String]?
    var now: String?
    var needs: String?
    var summary: String?
    var parts: [Part]?
    var points: [String]?
    var look: [LookAt]?
    struct Part: Codable, Hashable { let title: String; let what: String; var files: [String]? }
    /// A file to look at: an object for a whole change, plain text for one file.
    struct LookAt: Codable, Hashable {
        var file: String?
        var note: String
        init(from d: Decoder) throws {
            if let s = try? d.singleValueContainer().decode(String.self) { note = s; file = nil; return }
            let c = try d.container(keyedBy: K.self)
            file = try? c.decode(String.self, forKey: .file)
            note = (try? c.decode(String.self, forKey: .note)) ?? ""
        }
        enum K: String, CodingKey { case file, note }
    }
}

struct MacUpdate: Codable, Hashable {
    var channel: String?
    var version: String
    var releases: [Release]?
    var restartPending: Bool?
    var conflicts: [String]?
    var error: String?
    struct Release: Codable, Hashable { let version: String; var when: String?; var notes: [String]? }
}

/// The cloud server the Mac set up: its version, and the Mac's (it updates to that).
struct CloudServer: Codable, Hashable {
    var ready: Bool
    var version: String?
    var mine: String?
    var busy: Bool?
    var step: String?
    var error: String?
    var behind: Bool { ready && mine != nil && version != mine }
}

extension Array where Element == Project {
    /// Forkspace 0.147 keeps one to-do list for all projects, so every project carries the same one.
    /// An older Mac has a list per project.
    var sharedTodos: Bool { Set(map { ($0.todos ?? []).map(\.id).joined(separator: ",") }).count <= 1 }
}
