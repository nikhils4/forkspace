import Foundation
import UIKit

/// Sample agents for trying the app without a Mac (and for App Review). Nothing leaves the phone.
@MainActor
enum Demo {
    private static var now: Double { Date().timeIntervalSince1970 * 1000 }
    private static func ago(_ min: Double) -> Double { now - min * 60_000 }

    static let projects: [Project] = [
        { () -> Project in
            var p = Project(id: "p1", name: "web-app", path: "~/code/web-app", git: true, permissionMode: "default", model: "", effort: "", team: false, autoFix: true, protectedBranches: nil,
                todos: [
                    Todo(id: "t1", text: "Dark mode for settings", status: "doing", priority: 2, at: ago(300)),
                    Todo(id: "t2", text: "Speed up the search page", status: "todo", priority: 1, at: ago(600)),
                    Todo(id: "t3", text: "Upgrade the test runner", status: "backlog", priority: nil, at: ago(900)),
                ])
            p.runScripts = [RunScript(name: "Dev", cmd: "npm run dev"), RunScript(name: "Test", cmd: "npm test")]
            return p
        }(),
        Project(id: "p2", name: "api", path: "~/code/api", git: true, permissionMode: "acceptEdits", model: "", effort: "high", team: true, autoFix: false, protectedBranches: nil, todos: []),
    ]

    static func snapshot() -> Snapshot {
        var s = Snapshot(mac: "Demo Mac", showCode: true, projects: projects, agents: agents(), history: [
            Agent(id: "h1", project: "p1", title: "Add a footer with links", stage: "done", at: ago(1440), last: "Committed in 3 files.", cost: 0.21, files: 3, add: 48, del: 4, kept: Kept(mode: "commit", commit: "a1b2c3d", files: 3)),
        ])
        s.allowRun = true
        s.can = ["line", "todos", "history", "tour", "login", "plan", "review", "clocks", "mentions"]
        s.clocks = [
            Clock(id: "c1", kind: "timer", label: "tea", at: now + 252_000, len: 600_000),
            Clock(id: "c2", kind: "alarm", label: "standup", at: ClockText.nextAt(9, 30), daily: true),
        ]
        #if DEBUG
        if CommandLine.arguments.contains("-rang") { s.clocks?[0] = Clock(id: "c1", kind: "timer", label: "tea", at: now, len: 600_000, rang: now) }
        #endif
        s.weatherPlace = WeatherPlace(name: "Lisbon, PT", lat: 38.72, lon: -9.14, units: "c")
        s.repeats = [RepeatTask(id: "r1", project: "p1", agent: "a5", prompt: "Check for outdated packages and tell me which ones matter.", time: "09:00", days: [1, 2, 3, 4, 5], notify: true, on: true, when: "Weekdays at 9:00 AM", status: "Next tomorrow at 9:00 AM")]
        return s
    }

    static func agents() -> [Agent] {
        [
            Agent(id: "a1", tip: "s1b", project: "p1", title: "Fix the flaky login test", stage: "needs", at: ago(1), startedAt: ago(9), steps: 2, last: "Wants to use Bash: npm test -- login", cost: 0.12, files: 3, add: 9, del: 5, gitBranch: "fix-login",
                  ask: Ask(step: "s1b", requestId: "r1", tool: "Bash", what: "npm test -- login", canAlways: true, question: false)),
            Agent(id: "a2", project: "p2", title: "Rate limit the public endpoints", stage: "needs", at: ago(3), startedAt: ago(20), steps: 1, last: "Has a question for you", cost: 0.08,
                  ask: Ask(step: "s2", requestId: "r2", tool: "AskUserQuestion", what: "", canAlways: false, question: true)),
            Agent(id: "a3", project: "p2", title: "Move sessions to Redis", stage: "working", at: ago(0.5), startedAt: ago(30), steps: 3, last: "Running the checks from the brief", cost: 0.64, files: 7, add: 212, del: 90, gitBranch: "redis-sessions", team: "challenging", subs: [SubRun(what: "Adversary", tools: 12, start: ago(2))]),
            Agent(id: "a4", project: "p1", title: "Make the pricing page responsive", stage: "ready", at: ago(12), startedAt: ago(50), steps: 2, last: "Done. The cards stack under 640px and the table scrolls.", cost: 0.31, files: 2, add: 54, del: 18, gitBranch: "pricing-mobile",
                  pr: PrSummary(number: 128, url: "https://github.com", state: "OPEN", draft: false, failing: 1, pending: 0, passing: 6, comments: 2, conflicts: false, changes: false),
                  prs: [
                    PrLine(number: 121, title: "Shared price table", url: "https://github.com/#121", label: "Merged", kind: "done", branch: "p121"),
                    PrLine(number: 128, title: "Pricing page on phones", url: "https://github.com/#128", label: "Needs you", kind: "warn", branch: "p128",
                           need: "Should tablets show two cards in a row or three? The reviewer asked for two. The design file shows three.", suggest: "Two cards, as the reviewer asked. Prices stay readable at 768 px.",
                           points: [PrPoint(said: "Show two cards in a row on tablets, not three.", fix: "Use two columns from 640 to 1024 px wide.", plan: "Change the grid in pricing.css and check it at 768 px."),
                                    PrPoint(said: "Use the shared breakpoint instead of a fixed 640 px.", fix: "Swap 640px for $bp-sm from vars.css.", plan: "Edit pricing.css only. Nothing else changes.")], how: "answer"),
                    PrLine(number: 131, title: "Yearly and monthly switch", url: "https://github.com/#131", label: "Working", kind: "fix", working: true, branch: "p131"),
                  ], morePrs: 2),
            Agent(id: "a5", project: "p1", title: "Update the README badges", stage: "failed", at: ago(40), startedAt: ago(45), steps: 1, last: "Fable is out of usage for now.", cost: 0.02),
            Agent(id: "a6", project: "p1", title: "Speed up the search page", stage: "ready", at: ago(6), startedAt: ago(15), steps: 1, last: "The plan is ready for you.", cost: 0.05),
        ]
    }

    /// The weather a demo place has.
    static func weather(_ p: WeatherPlace) -> WeatherNow {
        WeatherNow(place: p.name, units: p.units, temp: p.units == "f" ? 64 : 18, feels: p.units == "f" ? 64 : 18, high: p.units == "f" ? 70 : 21, low: p.units == "f" ? 55 : 13, label: "Partly cloudy", scene: "cloud", at: now)
    }

    static func places(_ q: String) -> [WeatherPlace] {
        [WeatherPlace(name: "\(q.capitalized), PT", lat: 38.7, lon: -9.1, units: "c"), WeatherPlace(name: "\(q.capitalized), US", lat: 40.7, lon: -74, units: "f")]
    }

    static func mentions(_ q: String) -> [String] {
        let all = ["src/", "src/search/", "src/search/index.ts", "src/search/rank.ts", "tests/search.test.ts", "package.json", "README.md"]
        return q.isEmpty ? ["src/", "tests/", "package.json", "README.md"] : all.filter { $0.localizedCaseInsensitiveContains(q) }
    }

    static func activity() -> [Activity] {
        let d = Date()
        return [
            Activity(agent: "a1", title: "Fix the flaky login test", project: "p1", stage: "needs", text: "Needs your OK", at: d.addingTimeInterval(-60)),
            Activity(agent: "a2", title: "Rate limit the public endpoints", project: "p2", stage: "needs", text: "Has a question", at: d.addingTimeInterval(-180)),
            Activity(agent: "a4", title: "Make the pricing page responsive", project: "p1", stage: "ready", text: "Finished", at: d.addingTimeInterval(-720)),
            Activity(agent: "a5", title: "Update the README badges", project: "p1", stage: "failed", text: "Stopped with an error", at: d.addingTimeInterval(-2400)),
        ]
    }

    static func detail(_ id: String, link: Link) -> Detail? {
        guard var d = baseDetail(id, link: link) else { return nil }
        // A side question already asked about the fix, so the marker under the step shows.
        if id == "a4", !d.steps.isEmpty {
            d.steps[0].asides = [SideQ(id: "q0", quote: "work on phones", question: "Which breakpoint did you use?", answer: "The shared **$bp-sm** (640px), so it matches the rest of the site.", at: ago(5))]
        }
        if id == "a1" {
            d.branch = link.onBranch ?? "b1"
            d.runs = [RunLog(cmd: "npm test -- login", at: ago(4), state: "done", code: 0)]
            d.branches = [Detail.BranchLine(id: "b1", label: "Main", at: ago(1), busy: true), Detail.BranchLine(id: "b2", label: "Retry instead of waiting", from: "The login test fails about one run in five", at: ago(30))]
        }
        if id == "a4", let prs = d.agent.prs {
            d.branch = link.onBranch ?? "m4"
            d.branches = [Detail.BranchLine(id: "m4", label: "Main", at: ago(12))] + prs.map { Detail.BranchLine(id: $0.branch ?? "", label: "PR #\($0.number)", from: "Make the pricing page work on phones.", at: ago(8), busy: $0.working) }
            if let pr = prs.first(where: { $0.branch == d.branch }) { d.steps = prSteps(pr) }
        }
        d.teamTab = Detail.TeamTab(on: d.team != nil, reviewer: "sonnet")
        d.canPlan = d.team == nil
        if id == "a4", d.branch == "m4" || d.branch == nil {
            let trail = ReviewTrail(files: ["src/pricing.css", "src/Pricing.tsx", "e2e/pricing.spec.ts"], stage: "Checking each one", looks: [
                ReviewTrail.Peek(who: "screens", tool: "Read", what: "src/Pricing.tsx", at: ago(0.6)),
                ReviewTrail.Peek(who: "logic", tool: "Grep", what: "bp-sm", at: ago(0.4)),
                ReviewTrail.Peek(who: "running", tool: "Bash", what: "npx playwright test pricing", at: ago(0.2)),
            ], lookCount: 14, thought: "Does the table still scroll on a 320 px screen?", raised: [ReviewTrail.Raised(what: "The yearly price wraps under 360 px.", where: "src/pricing.css:30", severity: "low")], kept: 0)
            d.review = StepReview(step: d.steps.last?.id ?? "s4b", stage: "clean", rounds: 0, minor: ["The yearly price wraps under 360 px."], at: ago(12), trail: trail)
            #if DEBUG
            if CommandLine.arguments.contains("-reviewing") { d.review?.stage = "checking"; d.review?.at = ago(1.5); d.review?.minor = nil }
            #endif
        }
        return d
    }

    /// A pull request's own chat.
    private static func prSteps(_ pr: PrLine) -> [Step] {
        var s = Step(id: "s\(pr.number)", prompt: "The pull request #\(pr.number) has new comments.\n\nRead them in the code and say what you would do. Don't change anything.", status: pr.working == true ? "running" : "done", at: ago(8), ms: 42000, cost: 0.04, items: [
            Item(k: "tool", name: "Read", what: "src/pricing.css"),
            Item(k: "said", text: pr.working == true ? "The switch keeps its place when you scroll. Running the tests before I finish." : pr.need == nil ? "Both comments are answered and the checks pass." : "The reviewer wants two cards in a row on tablets. The design shows three, so this one is your call.\n\nI haven't changed anything yet."),
        ])
        s.auto = AutoStep(title: pr.working == true ? "To fix, from GitHub" : "New comment on GitHub", lines: [pr.working == true ? "The switch jumps when you scroll." : "Three cards are too narrow on a tablet. Can we show two?"])
        return [s]
    }

    static func baseDetail(_ id: String, link: Link) -> Detail? {
        guard let a = link.agent(id) else { return nil }
        switch id {
        case "a1":
            return Detail(agent: a, earlier: 0, steps: [
                Step(id: "s1", prompt: "The login test fails about one run in five. Find out why and fix it.", status: "done", at: ago(9), ms: 84000, cost: 0.07, diff: DiffStat(files: 3, add: 9, del: 5), items: [
                    Item(k: "tool", name: "Grep", what: "waitFor.*login"),
                    Item(k: "tool", name: "Read", what: "tests/login.test.ts", out: "test('logs in', async () => {\n  await page.click('#login')\n  expect(await page.title()).toBe('Home')\n})"),
                    Item(k: "tool", name: "Read", what: "src/auth/redirect.ts"),
                    Item(k: "tool", id: "c0", name: "Bash", what: "npm test -- login --repeat 20", out: " ✓ logs in (18 passed)\n ✗ logs in (2 failed)\n   Expected title 'Home', got 'Log in'\n\nTests  2 failed | 18 passed (20)", desc: "Run the login test 20 times to see how often it fails"),
                    Item(k: "said", text: "The test clicks **Log in** and checks the title right away. When the redirect is slow, the title is still the old one.\n\n| Run | Redirect | Result |\n|---|---:|---|\n| Before the fix | 40 to 900 ms | 4 of 20 failed |\n| After the fix | 40 to 900 ms | 20 of 20 passed |\n\nI changed it to wait for the URL first, in `tests/login.test.ts`. To check it yourself:\n\n```bash\nnpm test -- login\n```"),
                    Item(k: "tool", name: "Edit", what: "tests/login.test.ts", edit: Edit(old: "  expect(await page.title()).toBe('Home')", new: "  await page.waitForURL('/home')\n  expect(await page.title()).toBe('Home')")),
                ]),
                Step(id: "s1b", prompt: "Run it a few times to be sure.", status: "waiting", at: ago(1), items: [
                    Item(k: "tool", name: "mcp__forkspace__note", what: "Running it 5 times in a row. A flaky test can pass once by luck; five clean runs in a row is real evidence the race is gone.", nk: "why"),
                    Item(k: "said", text: "I'll run the login tests now."),
                ]),
            ], pending: Pending(step: "s1b", requestId: "r1", tool: "Bash", what: "npm test -- login --repeat 5", does: "Runs the login tests five times.", risk: nil, canAlways: true), queued: [], plan: [
                PlanItem(text: "Find why the login test flakes", status: "completed"),
                PlanItem(text: "Wait for the redirect", status: "completed"),
                PlanItem(text: "Run it five times", status: "in_progress"),
            ], team: nil, prItems: [], canKeep: true)
        case "a2":
            return Detail(agent: a, steps: [
                Step(id: "s2", prompt: "Add rate limiting to the public endpoints.", status: "waiting", at: ago(20), items: [
                    Item(k: "tool", name: "Glob", what: "src/routes/public/**"),
                    Item(k: "said", text: "There are 6 public routes. Before I pick limits:"),
                ]),
            ], pending: Pending(step: "s2", requestId: "r2", tool: "AskUserQuestion", what: "", canAlways: false, questions: [
                Question(question: "Where should the limits live?", header: "Storage", multi: false, options: [
                    QOption(label: "In memory", description: "Simple. Resets on deploy."),
                    QOption(label: "Redis", description: "Shared across servers."),
                ]),
                Question(question: "Which routes?", header: "Routes", multi: true, options: [
                    QOption(label: "Login", description: nil), QOption(label: "Sign up", description: nil), QOption(label: "Search", description: nil),
                ]),
            ]), queued: [], plan: [], team: nil, prItems: [])
        case "a3":
            LiveOut.shared.set("c3", " ✓ creates a session (12 ms)\n ✓ reads it back after a restart (40 ms)\n ✓ two servers share one session (55 ms)\n ⠋ logs out and deletes the key")
            return Detail(agent: a, steps: [
                Step(id: "s3", prompt: "Move sessions from memory to Redis.", status: "done", at: ago(30), ms: 120000, cost: 0.2, role: "brief", items: [Item(k: "said", text: "Brief ready for you to approve.")]),
                Step(id: "s3b", prompt: "", status: "done", at: ago(22), ms: 600000, cost: 0.4, diff: DiffStat(files: 7, add: 212, del: 90), role: "build", items: [
                    Item(k: "tool", name: "Task", what: "Write the Redis store", sub: SubAgent(state: "completed", task: "Write src/session/redis.ts", tools: 14, report: "Wrote the store with TTL and a fallback for local runs.", ms: 210000)),
                ] + diagrams + [
                    Item(k: "said", text: "Built. Handing it to the adversary."),
                ]),
                Step(id: "s3c", prompt: "", status: "running", at: ago(1.2), items: [
                    Item(k: "said", text: "Running the session tests against a real Redis before I hand it over."),
                    Item(k: "tool", id: "c3", name: "Bash", what: "npm test -- session", open: true, desc: "Run the session tests against Redis"),
                ]),
            ], pending: nil, queued: [Queued(id: "q1", text: "Also add a health check for Redis")], plan: [], team: Team(stage: "challenging", note: nil, maxRounds: 3, brief: Brief(goal: "Sessions survive a restart and work across two servers.", approach: ["Store sessions in Redis with a 7 day TTL", "Keep the memory store for tests"], checks: [BriefCheck(id: "c1", text: "Log in, restart, still logged in"), BriefCheck(id: "c2", text: "npm test passes")], outOfScope: ["Moving carts"], questions: [], parts: nil), rounds: [
                Round(n: 1, verdict: "fix", summary: "One real issue.", busy: nil, error: nil, checks: [TeamCheckLine(cmd: "npm test", ok: true)], findings: [Finding(what: "Logout doesn't delete the Redis key, so the old cookie still works.", where: "src/session/redis.ts:41", severity: "high", sure: "certain", inScope: true)]),
                Round(n: 2, verdict: nil, summary: nil, busy: "adversary", error: nil, checks: [TeamCheckLine(cmd: "npm test", ok: true)], findings: []),
            ], evidence: [Evidence(id: "c2", status: "pass", proof: "84 passed")]), prItems: [])
        case "a4":
            return Detail(agent: a, steps: [
                Step(id: "s4", prompt: "Make the pricing page work on phones.", status: "done", at: ago(50), ms: 300000, cost: 0.31, diff: DiffStat(files: 2, add: 54, del: 18), items: [
                    Item(k: "tool", name: "mcp__chrome__take_screenshot", what: "localhost:5173/pricing at 390 px", shots: ["demo-shot-1"]),
                    Item(k: "said", text: "Done. The cards stack under 640px and the table scrolls sideways.\n\n| Screen | Before | After | Notes |\n|---|---|---|---|\n| Small phone | Cards overflow the screen and the price is cut off | Cards stack, full price shows | Checked in Safari and Chrome |\n| Tablet | Fine | Fine | No change |\n| Desktop | Fine | Fine | No change |\n\n```css\n@media (max-width: 640px) {\n  .plans { flex-direction: column; }\n}\n```\n\nI opened **PR #128**."),
                ]),
                Step(id: "s4b", prompt: "Answer the review threads and fix what they ask.", status: "done", at: ago(14), ms: 120000, cost: 0.12, diff: DiffStat(files: 2, add: 9, del: 3), items: [
                    Item(k: "said", text: "I answered both review threads and pushed the fixes.\n\n1. **Use the shared breakpoint**: https://github.com/acme/shop/pull/128#discussion_r1931204\n   Swapped `640px` for `$bp-sm` in `src/pricing.css`.\n2. **Test the middle size**: <https://github.com/acme/shop/pull/128#discussion_r1931377>\n   Added a tablet case to [pricing.spec.ts](https://github.com/acme/shop/blob/pricing-mobile/e2e/pricing.spec.ts).\n\nChecks are running: https://github.com/acme/shop/pull/128/checks."),
                ]),
            ], pending: nil, queued: [], plan: [], team: nil, prItems: [
                PrItem(kind: "check", title: "e2e / pricing.spec.ts failed", body: "Expected 3 cards in a row, got 1.", path: nil, line: nil, who: nil, url: nil),
                PrItem(kind: "comment", title: "Use the shared breakpoint", body: "We have `$bp-sm` for this, in https://github.com/acme/shop/blob/main/src/vars.css.", path: "src/pricing.css", line: 12, who: "reviewer", url: "https://github.com/acme/shop/pull/128#discussion_r1931204"),
            ], canKeep: true)
        case "a6":
            var s6 = Step(id: "s6", prompt: "The search page takes 3 seconds to show results. Make it fast.", status: "done", at: ago(15), ms: 95000, cost: 0.05, items: [
                Item(k: "tool", name: "Read", what: "src/search/index.ts"),
                Item(k: "tool", name: "Read", what: "src/search/rank.ts"),
                Item(k: "tool", id: "c6", name: "Bash", what: "npm run bench -- search", out: "search 1k docs   2,940 ms\nrank             2,610 ms\nrender             180 ms", desc: "Time the search page to see where it's slow"),
                Item(k: "said", text: "Ranking is the slow part: it scores every document on each key press.\n\n1. Build the index once at start in `src/search/index.ts`, not per query.\n2. Score only the top 200 matches in `src/search/rank.ts`.\n3. Wait 150 ms after typing stops before searching.\n\nTo check it: `npm run bench -- search` should be under 300 ms, and `npm test` passes.\n\nI won't touch the search page's look."),
            ])
            s6.plan = "plan"
            s6.buildable = true
            return Detail(agent: a, steps: [s6], pending: nil, queued: [], plan: [], team: nil, prItems: [], canKeep: true)
        case _ where id.hasPrefix("n"):
            return Detail(agent: a, steps: [Step(id: "\(id)-1", prompt: a.title, status: "running", at: a.at, items: [Item(k: "tool", name: "Grep", what: "login", open: true)])], pending: nil, queued: [], plan: [], team: nil, prItems: [])
        default:
            var s5 = Step(id: "s5", prompt: "Update the README badges.", status: "error", at: ago(45), error: "You've reached your Fable limit.", items: [])
            s5.outOf = "Fable"
            return Detail(agent: a, steps: [s5], pending: nil, queued: [], plan: [], team: nil, prItems: [])
        }
    }

    /// One live diagram of each kind, as the agent would draw them while building.
    static let diagrams: [Item] = {
        func dg(_ d: Diagram) -> Item { Item(k: "tool", id: "dg-\(d.kind)", name: "mcp__forkspace__diagram", what: d.title, dg: d) }
        // Screenshots of one kind: `-dg flow` keeps only that diagram.
        let args = CommandLine.arguments
        let only = args.firstIndex(of: "-dg").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
        var card = Diagram(kind: "states", title: "Life of a held order", why: "Taking the stock at the start is the only way two people can't both reach the payment page for one ring.", instead: "A timer per order: simple, but every hold is lost when the server restarts.")
        card.remember = "Take the stock when checkout starts, and give it back when the hold runs out unpaid."
        card.how = [
            .init(text: "`startCheckout` checks the stock and takes it with nothing in between, so a second buyer can only look after the first has it.", file: "src/checkout.ts", symbol: "startCheckout"),
            .init(text: "The hold lasts 35 minutes. The payment page lives 30, and the extra 5 covers a slow webhook.", file: "src/checkout.ts", symbol: "HOLD_MINUTES"),
            .init(text: "`releaseExpired` runs at the start of every checkout and gives back what nobody paid for.", file: "src/checkout.ts", symbol: "releaseExpired"),
        ]
        card.breaks = "Any wait placed between checking the stock and taking it lets two buyers through again."
        card.check = .init(q: "Someone pays at minute 40 and the ring has been sold since. What happens?", a: "The hold ended at 35, so the order is marked as needing a refund instead of selling the ring twice.")
        card.states = [.init(name: "Open", mark: "changed", note: "The stock is held"), .init(name: "Paid", note: "The hold becomes a sale"), .init(name: "Expired", mark: "new", note: "The stock went back")]
        card.moves = [.init(from: "Open", to: "Paid", when: "The payment arrives in time"), .init(from: "Open", to: "Expired", when: "35 minutes pass", mark: "new")]
        let all = [
            dg(card),
            dg(Diagram(kind: "flow", title: "Logging in", why: "The route only checks the password; the session store owns where sessions live, so swapping memory for Redis touched one file.", steps: [
                .init(label: "Log in button", file: "src/pages/Login.tsx", symbol: "onSubmit", via: "POST /api/login"),
                .init(label: "Check the password", file: "src/routes/auth.ts", symbol: "login"),
                .init(label: "Save the session", file: "src/session/redis.ts", symbol: "RedisStore.set", mark: "new", via: "SET sess:<id> EX 604800"),
                .init(label: "Old memory store", file: "src/session/memory.ts", symbol: "MemoryStore.set", mark: "removed"),
            ])),
            dg(Diagram(kind: "model", title: "A session in Redis", why: "One key per session with a TTL, so Redis deletes old ones by itself.", instead: "A Postgres table: needs a cleanup job and is slower on every request.", entities: [
                .init(name: "Session", file: "src/session/types.ts", mark: "changed", fields: [
                    .init(name: "id", type: "string"), .init(name: "userId", type: "string"),
                    .init(name: "expiresAt", type: "Date", mark: "removed", note: "Redis TTL does this now"),
                    .init(name: "ip", type: "string", mark: "new"),
                ], links: [.init(to: "User", label: "belongs to")]),
            ])),
            dg(Diagram(kind: "files", title: "Where sessions live now", why: "Each layer only talks to the one below it.", files: [
                .init(path: "src/pages/Login.tsx", layer: "screen", role: "The form"),
                .init(path: "src/routes/auth.ts", layer: "api", mark: "changed", role: "Log in and log out"),
                .init(path: "src/session/redis.ts", layer: "data", mark: "new", role: "Reads and writes session keys"),
                .init(path: "src/config.ts", layer: "config", mark: "changed", role: "REDIS_URL"),
            ], links: [.init(from: "src/pages/Login.tsx", to: "src/routes/auth.ts", label: "POST /api/login"), .init(from: "src/routes/auth.ts", to: "src/session/redis.ts", label: "set, destroy")])),
            dg(Diagram(kind: "request", title: "POST /api/login", why: "The cookie is httpOnly so page scripts can't read it, and SameSite stops other sites sending it.", request: .init(method: "POST", path: "/api/login", file: "src/routes/auth.ts", symbol: "login", auth: "None: this is where you get a session", headers: [
                .init(name: "Content-Type", value: "application/json", side: "request"),
                .init(name: "Set-Cookie", value: "sid=…; HttpOnly; Secure; SameSite=Lax", side: "response", why: "Carries the session id back on every request"),
            ], body: [.init(name: "email", type: "string"), .init(name: "password", type: "string")], responses: [
                .init(status: 200, when: "Signed in", shape: "{ user: { id, name } }"), .init(status: 401, when: "Wrong email or password"), .init(status: 429, when: "Too many tries"),
            ]))),
            dg(Diagram(kind: "sequence", title: "A request after restart", why: "The session is in Redis, not the server's memory, so a restart doesn't log anyone out.", actors: ["Browser", "Server", "Redis"], messages: [
                .init(from: "Browser", to: "Server", label: "GET /account + cookie sid"),
                .init(from: "Server", to: "Redis", label: "GET sess:<sid>"),
                .init(from: "Redis", to: "Server", label: "the session", note: "Still there after the restart"),
                .init(from: "Server", to: "Browser", label: "200 the account page"),
            ])),
        ]
        return all.filter { only == nil || $0.dg?.kind == only }
    }()

    /// The demo's screenshots, drawn on the phone so the demo never fetches.
    @MainActor static func shots() -> [String: UIImage] {
        let size = CGSize(width: 390, height: 640)
        let img = UIGraphicsImageRenderer(size: size).image { ctx in
            UIColor(white: 0.97, alpha: 1).setFill(); ctx.fill(CGRect(origin: .zero, size: size))
            UIColor(white: 0.12, alpha: 1).setFill(); ctx.fill(CGRect(x: 0, y: 0, width: 390, height: 56))
            let head: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 22), .foregroundColor: UIColor.black]
            ("Pricing" as NSString).draw(at: CGPoint(x: 24, y: 76), withAttributes: head)
            for (i, (name, price)) in [("Starter", "$9"), ("Team", "$29"), ("Business", "$79")].enumerated() {
                let r = CGRect(x: 24, y: 126 + CGFloat(i) * 160, width: 342, height: 140)
                UIColor.white.setFill(); UIBezierPath(roundedRect: r, cornerRadius: 14).fill()
                UIColor(white: 0.85, alpha: 1).setStroke(); UIBezierPath(roundedRect: r, cornerRadius: 14).stroke()
                (name as NSString).draw(at: CGPoint(x: r.minX + 18, y: r.minY + 18), withAttributes: [.font: UIFont.systemFont(ofSize: 17, weight: .semibold), .foregroundColor: UIColor.darkGray])
                (price as NSString).draw(at: CGPoint(x: r.minX + 18, y: r.minY + 52), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 34), .foregroundColor: UIColor.black])
                UIColor.systemIndigo.setFill(); UIBezierPath(roundedRect: CGRect(x: r.maxX - 118, y: r.maxY - 52, width: 100, height: 36), cornerRadius: 18).fill()
            }
        }
        return ["demo-shot-1": img]
    }

    static func tour() -> Tour {
        Tour(title: "Wait for the redirect before checking", intro: "The login test was flaky because it read the page title before the redirect finished. The tour follows the test from the click to the check, then the helper it now uses.", stops: [
            .init(title: "The test clicks Log in", file: "tests/login.test.ts", from: 3, to: 9, code: [
                "test('logs in', async ({ page }) => {", "  await page.goto('/login');", "  await page.fill('#email', 'asha@example.com');", "  await page.fill('#password', 'right-horse-battery');", "  await page.click('text=Log in');", "  await page.waitForURL('/home');", "  await expect(page).toHaveTitle('Home');",
            ], added: [8], say: "The test fills the form and clicks **Log in**. The new line waits until the address is `/home` before anything is checked.", notice: "`waitForURL` waits for the navigation itself, not for a fixed time, so a slow server can't make it fail.", check: .init(q: "What happens if the server takes 3 seconds to redirect?", a: "The test waits the 3 seconds at `waitForURL`, then checks the title. It still passes, up to the 30 second limit.")),
            .init(title: "Only then the title", file: "tests/login.test.ts", from: 9, to: 11, code: ["  await expect(page).toHaveTitle('Home');", "  await expect(page.locator('h1')).toHaveText('Welcome back');", "});"], added: [10], say: "With the page settled, the title and the heading are checked. The heading check is new: it proves the home page really drew.", notice: "", check: nil),
        ], skipped: [.init(file: "package.json", why: "Version bump only")], left: nil)
    }

    static func explained(_ scope: String) -> Explained {
        switch scope {
        case "thread":
            return Explained(scope: scope, asked: "Find out why the login test fails one run in five, and fix it.", done: ["Found the test checks the title before the redirect finishes", "Made it wait for the URL first", "Ran the test 20 times: all passed"], now: "Waiting for you to allow one more test run.", needs: "Allow npm test so it can confirm the fix.")
        case "file":
            return Explained(scope: scope, summary: "The test now waits for the page to land before it reads the title.", points: ["Waits for /dashboard before checking", "Same 5 second limit as the other tests"], look: nil)
        default:
            return Explained(scope: scope, summary: "One test change. The login test no longer races the redirect.", parts: [Explained.Part(title: "Wait for the redirect", what: "The test waits for the URL before reading the title.", files: ["tests/login.test.ts"])], look: nil)
        }
    }

    static var runStart = Date()
    static var cleared = false

    static func act(_ body: [String: Any], link: Link) -> Reply {
        let op = body["op"] as? String ?? ""
        let id = body["agent"] as? String ?? ""
        func done(_ note: String, data: Data? = nil) -> Reply { Reply(ok: true, note: note, error: nil, data: data) }
        func set(_ stage: String, last: String) {
            guard let a = link.agent(id) else { return }
            var b = Agent(id: a.id, tip: a.tip, project: a.project, title: a.title, stage: stage, at: now, startedAt: a.startedAt, steps: a.steps, last: last, cost: a.cost, files: a.files, add: a.add, del: a.del, gitBranch: a.gitBranch, team: a.team, pr: a.pr, kept: a.kept, discarded: a.discarded, memo: a.memo, ask: nil)
            b.prs = a.prs; b.morePrs = a.morePrs
            var d = link.detail
            if d?.agent.id == id, let old = d { d = Detail(agent: b, earlier: old.earlier, steps: old.steps, pending: nil, queued: old.queued, plan: old.plan, team: old.team, prItems: old.prItems, canKeep: old.canKeep); d?.branch = old.branch; d?.branches = old.branches }
            link.demoSet([b], detail: d)
        }
        switch op {
        case "answer":
            set("working", last: "Carrying on…")
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { set("ready", last: "All 5 runs passed.") }
            return done(body["decision"] as? String == "deny" ? "Denied. (Demo)" : "Answered. (Demo)")
        case "send", "challenge", "askPr", "build":
            set("working", last: op == "challenge" ? "The adversary is looking for problems" : op == "build" ? "Building the plan" : "Working on it")
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { set("ready", last: "Done. (Demo)") }
            return done("Sent. (Demo)")
        case "pr" where body["url"] != nil && body["action"] as? String != "link":
            // Answered or put away: it's gone at once, like on the Mac.
            if var a = link.agent(id), let i = a.prs?.firstIndex(where: { $0.url == body["url"] as? String }), let p = a.prs?[i] {
                let say = body["action"] as? String != "hide"
                a.prs?[i] = PrLine(number: p.number, title: p.title, url: p.url, label: say ? "Working" : "1 comment", kind: say ? "fix" : nil, working: say ? true : nil, branch: p.branch)
                var d = link.detail
                if d?.agent.id == id { d?.agent = a }
                link.demoSet([a], detail: d)
            }
            return done("Sent. (Demo)")
        case "stop": set("ready", last: "Stopped."); return done("Stopped. (Demo)")
        case "done": set("done", last: "Marked done."); return done("Marked done. (Demo)")
        case "reopen": set("ready", last: "Reopened."); return done("Reopened. (Demo)")
        case "discard": set("done", last: "Discarded."); return done("Discarded. (Demo)")
        case "saveRepeat":
            var list = link.repeats ?? []
            let every = body["every"] as? Int, time = body["time"] as? String, days = body["days"] as? [Int]
            let when = every.map { $0 < 60 ? "Every \($0) minutes" : $0 == 60 ? "Every hour" : "Every \($0 / 60) hours" } ?? "\((days?.count ?? 7) == 7 ? "Every day" : days == [1, 2, 3, 4, 5] ? "Weekdays" : "\(days?.count ?? 0) days a week") at \(time ?? "09:00")"
            let i = list.firstIndex { $0.id == body["item"] as? String }
            if let i, let on = body["on"] as? Bool {
                let o = list[i]
                list[i] = RepeatTask(id: o.id, project: o.project, agent: o.agent, prompt: o.prompt, every: o.every, time: o.time, days: o.days, fresh: o.fresh, notify: o.notify, on: on, when: o.when, status: on ? "On" : "Off")
            } else {
                let t = RepeatTask(id: i.map { list[$0].id } ?? UUID().uuidString, project: i.map { list[$0].project } ?? link.agent(id)?.project ?? body["project"] as? String ?? "p1", agent: i.flatMap { list[$0].agent } ?? (id.isEmpty ? nil : id), prompt: body["text"] as? String ?? "", every: every, time: time, days: days, fresh: body["fresh"] as? Bool, notify: body["notify"] as? Bool ?? true, on: true, when: when, status: "On")
                if let i { list[i] = t } else { list.append(t) }
            }
            link.repeats = list
            return done("Saved. (Demo)")
        case "deleteRepeat":
            link.repeats?.removeAll { $0.id == body["item"] as? String }
            return done("Deleted. (Demo)")
        case "runRepeat", "card": return done(body["op"] as? String == "card" ? "Noted. (Demo)" : "Running. (Demo)")
        case "shelf":
            let to = body["to"] as? String ?? "active"
            if var a = link.agent(id) {
                a.shelf = Shelf(to: to, at: now)
                link.demoSet([a], detail: link.detail)
            }
            return done(to == "active" ? "Moved to Active. (Demo)" : "Moved to Idle. (Demo)")
        case "diff":
            let diff = """
            diff --git a/tests/login.test.ts b/tests/login.test.ts
            index 1a2b3c4..5d6e7f8 100644
            --- a/tests/login.test.ts
            +++ b/tests/login.test.ts
            @@ -1,9 +1,10 @@ import { test, expect } from '@playwright/test'
             import { test, expect } from '@playwright/test'
             
             test('logs in', async ({ page }) => {
               await page.goto('/login')
               await page.fill('#email', 'demo@example.com')
            -  await page.click('#login')
            -  expect(await page.title()).toBe('Home')
            +  await page.click('#login')
            +  await page.waitForURL('/home', { timeout: 10_000 }) // the redirect can take up to a second on CI
            +  expect(await page.title()).toBe('Home')
             })
            diff --git a/tests/helpers/wait.ts b/tests/helpers/wait.ts
            new file mode 100644
            --- /dev/null
            +++ b/tests/helpers/wait.ts
            @@ -0,0 +1,6 @@
            +import type { Page } from '@playwright/test'
            +
            +/** Waits for the app to land on a page after a redirect. */
            +export async function landed(page: Page, path: string) {
            +  await page.waitForURL(path, { timeout: 10_000 })
            +}
            diff --git a/tests/old-login.spec.ts b/tests/old-login.spec.ts
            deleted file mode 100644
            --- a/tests/old-login.spec.ts
            +++ /dev/null
            @@ -1,3 +0,0 @@
            -// Replaced by login.test.ts
            -import './login.test'
            -export {}
            """
            return done("", data: try? JSONSerialization.data(withJSONObject: ["diff": diff]))
        case "aside":
            guard var d = link.detail, let i = d.steps.firstIndex(where: { $0.id == body["step"] as? String }) else { return done("Asked.") }
            let qid = "q\(Int(Date().timeIntervalSince1970 * 1000))"
            let q = SideQ(id: qid, quote: body["quote"] as? String ?? "", root: body["root"] as? String, question: body["text"] as? String ?? "", answer: "", at: Date().timeIntervalSince1970 * 1000, busy: true, doing: "Reading the step")
            d.steps[i].asides.append(q)
            link.demoSet([], detail: d)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) {
                guard var d = link.detail, let i = d.steps.firstIndex(where: { $0.asides.contains { $0.id == qid } }), let j = d.steps[i].asides.firstIndex(where: { $0.id == qid }) else { return }
                d.steps[i].asides[j].busy = false
                d.steps[i].asides[j].answer = "It waits for the **redirect** to finish before checking the title. Without it the check ran on the login page, so it failed about one run in five."
                link.demoSet([], detail: d)
            }
            return done("Asked.", data: try? JSONSerialization.data(withJSONObject: ["id": qid]))
        case "dropAside":
            if var d = link.detail {
                for i in d.steps.indices { d.steps[i].asides.removeAll { $0.id == body["id"] as? String || $0.root == body["id"] as? String } }
                link.demoSet([], detail: d)
            }
            return done("Removed.")
        case "run":
            runStart = Date()
            cleared = false
            return done("Running on your Mac.", data: try? JSONSerialization.data(withJSONObject: ["term": "t1", "base": 0]))
        case "peek":
            let t = Date().timeIntervalSince(runStart)
            let lines = ["> forkspace@0.126.0 test", "> vitest run", "", " ✓ tests/login.test.ts (5)", " ✓ tests/pricing.test.ts (12)", " ✓ tests/remote.test.ts (31)", "", " Test Files  3 passed (3)", "      Tests  48 passed (48)", "   Duration  2.41s"]
            let n = min(lines.count, 1 + Int(t * 4))
            let doneRun = n == lines.count
            let earlier = TermBlock(cmd: "npm run lint", out: "src/login.ts\n  14:7  error  'user' is assigned a value but never used  no-unused-vars\n\n✖ 1 problem (1 error, 0 warnings)", exit: 1)
            let now = TermBlock(cmd: "npm test", out: lines.prefix(n).joined(separator: "\n"), exit: doneRun ? 0 : nil)
            let peek = RunPeek(busy: !doneRun, running: doneRun ? nil : "node", finished: doneRun ? 2 : 1, lastExit: doneRun ? 0 : 1, out: lines.prefix(n).joined(separator: "\n"), blocks: cleared ? [] : runStart == .distantPast ? [earlier] : [earlier, now], before: "")
            return done("", data: try? JSONEncoder().encode(peek))
        case "terms":
            let list = [TermItem(id: "t1", label: "This agent", mine: true, busy: Date().timeIntervalSince(runStart) < 2.5 ? true : nil), TermItem(id: "t2", label: "Fix the pricing page", lastExit: 1), TermItem(id: "t3", label: "zsh 1", running: "vite")]
            return done("", data: try? JSONEncoder().encode(list))
        case "termClear":
            cleared = true
            return done("Cleared.")
        case "termRestart":
            cleared = true
            return done("Restarted.", data: try? JSONSerialization.data(withJSONObject: ["term": body["term"] as? String ?? "t1", "base": 0]))
        case "termInput":
            return done("Sent.")
        case "interrupt":
            runStart = .distantPast
            return done("Stopped.")
        case "again": return done("Trying again.")
        case "login": return done("", data: try? JSONSerialization.data(withJSONObject: ["url": "https://claude.com/"]))
        case "loginCode": return done("Sent. Logging in…")
        case "models":
            return done("", data: try? JSONEncoder().encode([ModelChoice(value: "opus", name: "Opus"), ModelChoice(value: "sonnet", name: "Sonnet"), ModelChoice(value: "haiku", name: "Haiku")]))
        case "new":
            let a = Agent(id: "n\(Int(now))", project: body["project"] as? String ?? "p1", title: String((body["text"] as? String ?? "").prefix(60)), stage: "working", at: now, startedAt: now, steps: 1, last: "Starting…", team: body["team"] as? Bool == true ? "understanding" : nil)
            link.demoSet([a], detail: nil)
            return done("Started. (Demo)", data: try? JSONSerialization.data(withJSONObject: ["agent": a.id]))
        case "project":
            if var p = link.projects.first(where: { $0.id == body["project"] as? String }), let patch = body["patch"] as? [String: Any] {
                if let m = patch["permissionMode"] as? String { p.permissionMode = m }
                if let t = patch["team"] as? Bool { p.team = t }
                if let t = patch["autoFix"] as? Bool { p.autoFix = t }
                if let m = patch["model"] as? String { p.model = m }
                if let e = patch["effort"] as? String { p.effort = e }
                if let raw = patch["todos"], let d = try? JSONSerialization.data(withJSONObject: raw), let t = try? JSONDecoder().decode([Todo].self, from: d) { p.todos = t }
                link.demoProjects(link.projects.map { $0.id == p.id ? p : $0 })
            }
            return done("Saved.")
        case "save":
            return done("Saved to Notes on your Mac.")
        default:
            return done("Done. (Demo)")
        }
    }
}
