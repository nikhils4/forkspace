import Foundation

/// Sample agents for trying the app without a Mac (and for App Review). Nothing leaves the phone.
@MainActor
enum Demo {
    static let now = Date().timeIntervalSince1970 * 1000

    static func make() -> (projects: [Project], agents: [Agent]) {
        let projects = [Project(id: "web", name: "storefront"), Project(id: "api", name: "orders-api")]
        let agents = [
            Agent(id: "a1", project: "api", title: "Add rate limiting to the checkout endpoint", stage: "needs", at: now - 60_000, last: "I need to install a package for this."),
            Agent(id: "a2", project: "web", title: "Fix the cart badge count on mobile", stage: "working", at: now - 120_000, last: "Reading the cart store to see where the count comes from."),
            Agent(id: "a3", project: "web", title: "Write tests for the coupon form", stage: "ready", at: now - 3_600_000, last: "All 14 tests pass. The form now rejects expired codes."),
            Agent(id: "a4", project: "api", title: "Upgrade the Postgres driver", stage: "failed", at: now - 7_200_000, last: "The migration test fails on the new driver."),
        ]
        return (projects, agents)
    }

    static func detail(_ id: String, agents: [Agent]) -> Detail? {
        guard let a = agents.first(where: { $0.id == id }) else { return nil }
        var items: [Item] = [Item(k: "you", text: a.title)]
        switch a.id {
        case "a1":
            items += [
                Item(k: "said", text: "I'll add a limiter in front of `POST /checkout`. Let me look at how the routes are set up."),
                Item(k: "tool", name: "Read", what: "src/routes/checkout.ts"),
                Item(k: "tool", name: "Grep", what: "rateLimit"),
                Item(k: "said", text: "There's no limiter yet. I'll use a small token bucket keyed by customer id. I need to install a package for this."),
            ]
            return Detail(agent: a, items: items, pending: Pending(step: "s1", requestId: "r1", tool: "Bash", what: "npm install rate-limiter-flexible", why: nil, risk: nil), queued: 0)
        case "a2":
            items += [
                Item(k: "said", text: "Looking at why the badge shows the wrong number on small screens."),
                Item(k: "tool", name: "Read", what: "src/cart/store.ts"),
                Item(k: "tool", name: "Bash", what: "npm test -- cart", open: true),
            ]
        case "a3":
            items += [
                Item(k: "tool", name: "Write", what: "src/coupon/form.test.tsx"),
                Item(k: "tool", name: "Bash", what: "npm test -- coupon"),
                Item(k: "said", text: "All 14 tests pass. The form now rejects expired codes and trims spaces before checking."),
                Item(k: "changed", files: 2, add: 118, del: 6),
            ]
        default:
            items += [
                Item(k: "tool", name: "Edit", what: "package.json"),
                Item(k: "tool", name: "Bash", what: "npm run test:db", err: true),
                Item(k: "said", text: "The migration test fails on the new driver: it returns dates as strings. Want me to convert them in the data layer, or pin the old driver?"),
            ]
        }
        return Detail(agent: a, items: items, pending: nil, queued: 0)
    }

    static func act(_ body: [String: Any], link: Link) -> String {
        let op = body["op"] as? String ?? ""
        let id = body["agent"] as? String ?? ""
        var agents = link.agents
        func set(_ stage: String, last: String) {
            if let i = agents.firstIndex(where: { $0.id == id }) {
                let a = agents[i]
                agents[i] = Agent(id: a.id, project: a.project, title: a.title, stage: stage, at: Date().timeIntervalSince1970 * 1000, last: last)
            }
        }
        switch op {
        case "answer":
            let allow = body["decision"] as? String == "allow"
            set("working", last: allow ? "Installing rate-limiter-flexible." : "Skipping the install, writing a small limiter by hand.")
        case "send":
            set("working", last: "Reading your message.")
        case "stop":
            set("ready", last: "Stopped.")
        case "done":
            agents.removeAll { $0.id == id }
        case "new":
            let text = body["text"] as? String ?? ""
            agents.append(Agent(id: UUID().uuidString, project: body["project"] as? String ?? "web", title: text, stage: "working", at: Date().timeIntervalSince1970 * 1000, last: "Starting."))
        default:
            break
        }
        var d = id.isEmpty ? nil : detail(id, agents: agents)
        if let base = d {
            let sent = op == "send" ? (body["text"] as? String).map { [Item(k: "you", text: $0)] } ?? [] : []
            d = Detail(agent: base.agent, items: base.items + sent, pending: nil, queued: 0)
        }
        link.demoSet(agents: agents, detail: d)
        return "Demo: nothing was sent."
    }
}
