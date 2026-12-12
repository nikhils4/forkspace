import Foundation

// What the Mac sends. Everything past the ids is optional: an older Mac sends less, and the app
// shows what it has.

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
    var path: String?
    var git: Bool?
    var permissionMode: String?
    var model: String?
    var effort: String?
    var team: Bool?
    var autoFix: Bool?
    var protectedBranches: [String]?
    var todos: [Todo]?
}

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

    var label: String {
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
    var kept: Kept?
    var discarded: Bool?
    var memo: String?
    var ask: Ask?
}

struct Edit: Codable, Hashable { let old: String; let new: String }

struct SubAgent: Codable, Hashable {
    var state: String?
    var task: String?
    var now: String?
    var tools: Int?
    var report: String?
    var ms: Double?
}

struct Item: Codable, Hashable {
    /// said, you, think or tool
    let k: String
    var id: String?
    var text: String?
    var name: String?
    var what: String?
    var err: Bool?
    var open: Bool?
    var out: String?
    var edit: Edit?
    var sub: SubAgent?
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
    var diff: DiffStat?
    var role: String?
    let items: [Item]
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
    let rounds: [Round]
    var evidence: [Evidence]?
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
    let agent: Agent
    var earlier: Int?
    let steps: [Step]
    let pending: Pending?
    let queued: [Queued]
    let plan: [PlanItem]
    let team: Team?
    let prItems: [PrItem]
    var canKeep: Bool?
}

struct Snapshot: Codable {
    let mac: String
    var showCode: Bool?
    let projects: [Project]
    let agents: [Agent]
    var history: [Agent]?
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
    var startedDate: Date { Date(timeIntervalSince1970: (startedAt ?? at) / 1000) }
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}
