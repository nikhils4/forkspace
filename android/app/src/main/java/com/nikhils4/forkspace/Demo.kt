package com.nikhils4.forkspace

import android.os.Handler
import android.os.Looper
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement

/** Sample agents for trying the app without a Mac (and for Play review). Nothing leaves the phone.
 *  The same agents as the iPhone's Demo.swift. */
object Demo {
    private val now: Double get() = System.currentTimeMillis().toDouble()
    private fun ago(min: Double) = now - min * 60_000
    private val main = Handler(Looper.getMainLooper())
    private fun later(s: Double, f: () -> Unit) { main.postDelayed(f, (s * 1000).toLong()) }

    val projects: List<Project>
        get() = listOf(
            Project("p1", "web-app", "~/code/web-app", true, "default", "", "", false, true, null, listOf(
                Todo("t1", "Dark mode for settings", "doing", 2, ago(300.0)),
                Todo("t2", "Speed up the search page", "todo", 1, ago(600.0)),
                Todo("t3", "Upgrade the test runner", "backlog", null, ago(900.0)),
            )).copy(runScripts = listOf(RunScript("Dev", "npm run dev"), RunScript("Test", "npm test"))),
            Project("p2", "api", "~/code/api", true, "acceptEdits", "", "high", true, false, null, emptyList()),
        )

    fun snapshot() = Snapshot(
        proto = 2, mac = "Demo Mac", showCode = true, allowRun = true, projects = projects, agents = agents(),
        history = listOf(
            Agent(id = "h1", project = "p1", title = "Add a footer with links", stage = "done", at = ago(1440.0), last = "Committed in 3 files.", cost = 0.21, files = 3, add = 48, del = 4, kept = Kept("commit", "a1b2c3d", 3)),
        ),
        repeats = listOf(RepeatTask(id = "r1", project = "p1", agent = "a5", prompt = "Check for outdated packages and tell me which ones matter.", time = "09:00", days = listOf(1, 2, 3, 4, 5), notify = true, on = true, whenText = "Weekdays at 9:00 AM", status = "Next tomorrow at 9:00 AM")),
        can = listOf("line", "todos", "history", "tour", "login", "plan", "review", "clocks", "mentions"),
        clocks = listOf(
            if (BuildConfig.DEBUG && com.nikhils4.forkspace.ui.DebugArgs.has("-rang")) Clock(id = "c1", kind = "timer", label = "tea", at = now, len = 600_000.0, rang = now)
            else Clock(id = "c1", kind = "timer", label = "tea", at = now + 252_000, len = 600_000.0),
            Clock(id = "c2", kind = "alarm", label = "standup", at = com.nikhils4.forkspace.ui.ClockText.nextAt(9, 30), daily = true),
        ),
        weatherPlace = WeatherPlace(name = "Lisbon, PT", lat = 38.72, lon = -9.14, units = "c"),
    )

    /** Debug: -many adds 60 more rows, to measure a long home screen. */
    fun agents() = if (BuildConfig.DEBUG && com.nikhils4.forkspace.ui.DebugArgs.has("-many")) sample() + (1..60).map {
        Agent(id = "m$it", project = if (it % 2 == 0) "p1" else "p2", title = "Sample agent number $it with a title that can wrap", stage = "ready", at = ago(if (it < 20) it * 10.0 else it * 60.0), steps = 2, last = "Done. The change is in and the tests pass on both browsers.", files = 2, add = it * 7, del = it, team = if (it % 5 == 0) "done" else null)
    } else sample()

    private fun sample() = listOf(
        Agent(id = "a1", tip = "s1b", project = "p1", title = "Fix the flaky login test", stage = "needs", at = ago(1.0), startedAt = ago(9.0), steps = 2, last = "Wants to use Bash: npm test -- login", cost = 0.12, files = 3, add = 9, del = 5, gitBranch = "fix-login",
            ask = Ask("s1b", "r1", "Bash", "npm test -- login", true, false)),
        Agent(id = "a2", project = "p2", title = "Rate limit the public endpoints", stage = "needs", at = ago(3.0), startedAt = ago(20.0), steps = 1, last = "Has a question for you", cost = 0.08,
            ask = Ask("s2", "r2", "AskUserQuestion", "", false, true)),
        Agent(id = "a3", project = "p2", title = "Move sessions to Redis", stage = "working", at = ago(0.5), startedAt = ago(30.0), steps = 3, last = "Running the checks from the brief", cost = 0.64, files = 7, add = 212, del = 90, gitBranch = "redis-sessions", team = "challenging", subs = listOf(SubRun("Adversary", 12, ago(2.0)))),
        Agent(id = "a4", project = "p1", title = "Make the pricing page responsive", stage = "ready", at = ago(12.0), startedAt = ago(50.0), steps = 2, last = "Done. The cards stack under 640px and the table scrolls.", cost = 0.31, files = 2, add = 54, del = 18, gitBranch = "pricing-mobile",
            pr = PrSummary(128, "https://github.com", "OPEN", false, 1, 0, 6, 2, false, false),
            prs = listOf(
                PrLine(121, "Shared price table", "https://github.com/#121", "Merged", "done", branch = "p121"),
                PrLine(128, "Pricing page on phones", "https://github.com/#128", "Needs you", "warn", branch = "p128",
                    need = "Should tablets show two cards in a row or three? The reviewer asked for two. The design file shows three.", suggest = "Two cards, as the reviewer asked. Prices stay readable at 768 px.", how = "answer",
                    points = listOf(PrPoint("Show two cards in a row on tablets, not three.", "Use two columns from 640 to 1024 px wide.", "Change the grid in pricing.css and check it at 768 px."),
                        PrPoint("Use the shared breakpoint instead of a fixed 640 px.", "Swap 640px for \$bp-sm from vars.css.", "Edit pricing.css only. Nothing else changes."))),
                PrLine(131, "Yearly and monthly switch", "https://github.com/#131", "Working", "fix", working = true, branch = "p131"),
            ), morePrs = 2),
        Agent(id = "a5", project = "p1", title = "Update the README badges", stage = "failed", at = ago(40.0), startedAt = ago(45.0), steps = 1, last = "Fable is out of usage for now.", cost = 0.02),
        Agent(id = "a6", project = "p1", title = "Speed up the search page", stage = "ready", at = ago(6.0), startedAt = ago(15.0), steps = 1, last = "The plan is ready for you.", cost = 0.05),
    )

    /** The weather a demo place has. */
    fun weather(p: WeatherPlace): WeatherNow {
        val f = p.units == "f"
        return WeatherNow(place = p.name, units = p.units, temp = if (f) 64 else 18, feels = if (f) 64 else 18, high = if (f) 70 else 21, low = if (f) 55 else 13, label = "Partly cloudy", scene = "cloud", at = now)
    }

    fun places(q: String): List<WeatherPlace> {
        val c = q.split(" ").joinToString(" ") { w -> w.lowercase().replaceFirstChar { it.uppercase() } }
        return listOf(WeatherPlace(name = "$c, PT", lat = 38.7, lon = -9.1, units = "c"), WeatherPlace(name = "$c, US", lat = 40.7, lon = -74.0, units = "f"))
    }

    fun mentions(q: String): List<String> {
        val all = listOf("src/", "src/search/", "src/search/index.ts", "src/search/rank.ts", "tests/search.test.ts", "package.json", "README.md")
        return if (q.isEmpty()) listOf("src/", "tests/", "package.json", "README.md") else all.filter { it.contains(q, ignoreCase = true) }
    }

    fun activity(): List<Activity> {
        val d = System.currentTimeMillis()
        return listOf(
            Activity("a1", "Fix the flaky login test", "p1", "needs", "Needs your OK", d - 60_000),
            Activity("a2", "Rate limit the public endpoints", "p2", "needs", "Has a question", d - 180_000),
            Activity("a4", "Make the pricing page responsive", "p1", "ready", "Finished", d - 720_000),
            Activity("a5", "Update the README badges", "p1", "failed", "Stopped with an error", d - 2_400_000),
        )
    }

    fun detail(id: String, link: Link): Detail? {
        var d = baseDetail(id, link) ?: return null
        // A side question already asked about the fix, so the marker under the step shows.
        if (id == "a4" && d.steps.isNotEmpty()) {
            val s0 = d.steps[0].copy(asides = listOf(SideQ("q0", "work on phones", null, "Which breakpoint did you use?", "The shared **\$bp-sm** (640px), so it matches the rest of the site.", ago(5.0))))
            d = d.copy(steps = listOf(s0) + d.steps.drop(1))
        }
        if (id == "a1") {
            d = d.copy(
                branch = link.onBranch ?: "b1",
                runs = listOf(RunLog("npm test -- login", ago(4.0), "done", 0)),
                branches = listOf(Detail.BranchLine("b1", "Main", null, ago(1.0), true), Detail.BranchLine("b2", "Retry instead of waiting", "The login test fails about one run in five", ago(30.0))),
            )
        }
        val prs = d.agent.prs
        if (id == "a4" && prs != null) {
            val on = link.onBranch ?: "m4"
            d = d.copy(
                branch = on,
                branches = listOf(Detail.BranchLine("m4", "Main", null, ago(12.0))) + prs.map { Detail.BranchLine(it.branch ?: "", "PR #${it.number}", "Make the pricing page work on phones.", ago(8.0), it.working) },
                steps = prs.firstOrNull { it.branch == on }?.let { prSteps(it) } ?: d.steps,
            )
        }
        d = d.copy(teamTab = Detail.TeamTab(on = d.team != null, reviewer = "sonnet"), canPlan = d.team == null)
        if (id == "a4" && (d.branch == "m4" || d.branch == null)) {
            val trail = ReviewTrail(files = listOf("src/pricing.css", "src/Pricing.tsx", "e2e/pricing.spec.ts"), stage = "Checking each one", looks = listOf(
                ReviewTrail.Peek(who = "screens", tool = "Read", what = "src/Pricing.tsx", at = ago(0.6)),
                ReviewTrail.Peek(who = "logic", tool = "Grep", what = "bp-sm", at = ago(0.4)),
                ReviewTrail.Peek(who = "running", tool = "Bash", what = "npx playwright test pricing", at = ago(0.2)),
            ), lookCount = 14, thought = "Does the table still scroll on a 320 px screen?", raised = listOf(ReviewTrail.Raised(what = "The yearly price wraps under 360 px.", where = "src/pricing.css:30", severity = "low")), kept = 0)
            var rv = StepReview(step = d.steps.lastOrNull()?.id ?: "s4b", stage = "clean", rounds = 0, minor = listOf("The yearly price wraps under 360 px."), at = ago(12.0), trail = trail)
            if (BuildConfig.DEBUG && com.nikhils4.forkspace.ui.DebugArgs.has("-reviewing")) rv = rv.copy(stage = "checking", at = ago(1.5), minor = null)
            d = d.copy(review = rv)
        }
        return d
    }

    /** A pull request's own chat. */
    private fun prSteps(pr: PrLine): List<Step> {
        val on = pr.working == true
        return listOf(
            Step("s${pr.number}", "The pull request #${pr.number} has new comments.\n\nRead them in the code and say what you would do. Don't change anything.", if (on) "running" else "done", ago(8.0), 42000.0, 0.04,
                auto = AutoStep(if (on) "To fix, from GitHub" else "New comment on GitHub", listOf(if (on) "The switch jumps when you scroll." else "Three cards are too narrow on a tablet. Can we show two?")),
                items = listOf(
                    Item(k = "tool", name = "Read", what = "src/pricing.css"),
                    Item(k = "said", text = if (on) "The switch keeps its place when you scroll. Running the tests before I finish." else if (pr.need == null) "Both comments are answered and the checks pass." else "The reviewer wants two cards in a row on tablets. The design shows three, so this one is your call.\n\nI haven't changed anything yet."),
                )),
        )
    }

    private fun baseDetail(id: String, link: Link): Detail? {
        val a = link.agent(id) ?: return null
        return when (id) {
            "a1" -> Detail(agent = a, earlier = 0, steps = listOf(
                Step("s1", "The login test fails about one run in five. Find out why and fix it.", "done", ago(9.0), 84000.0, 0.07, diff = DiffStat(3, 9, 5), items = listOf(
                    Item(k = "tool", name = "Grep", what = "waitFor.*login"),
                    Item(k = "tool", name = "Read", what = "tests/login.test.ts", out = "test('logs in', async () => {\n  await page.click('#login')\n  expect(await page.title()).toBe('Home')\n})"),
                    Item(k = "tool", name = "Read", what = "src/auth/redirect.ts"),
                    Item(k = "tool", id = "c0", name = "Bash", what = "npm test -- login --repeat 20", out = " ✓ logs in (18 passed)\n ✗ logs in (2 failed)\n   Expected title 'Home', got 'Log in'\n\nTests  2 failed | 18 passed (20)", desc = "Run the login test 20 times to see how often it fails"),
                    Item(k = "said", text = "The test clicks **Log in** and checks the title right away. When the redirect is slow, the title is still the old one.\n\n| Run | Redirect | Result |\n|---|---:|---|\n| Before the fix | 40 to 900 ms | 4 of 20 failed |\n| After the fix | 40 to 900 ms | 20 of 20 passed |\n\nI changed it to wait for the URL first, in `tests/login.test.ts`. To check it yourself:\n\n```bash\nnpm test -- login\n```"),
                    Item(k = "tool", name = "Edit", what = "tests/login.test.ts", edit = Edit("  expect(await page.title()).toBe('Home')", "  await page.waitForURL('/home')\n  expect(await page.title()).toBe('Home')")),
                )),
                Step("s1b", "Run it a few times to be sure.", "waiting", ago(1.0), items = listOf(Item(k = "tool", name = "mcp__forkspace__note", what = "Running it 5 times in a row. A flaky test can pass once by luck; five clean runs in a row is real evidence the race is gone.", nk = "why"), Item(k = "said", text = "I'll run the login tests now."))),
            ), pending = Pending("s1b", "r1", "Bash", "npm test -- login --repeat 5", does = "Runs the login tests five times.", canAlways = true), plan = listOf(
                PlanItem("Find why the login test flakes", "completed"),
                PlanItem("Wait for the redirect", "completed"),
                PlanItem("Run it five times", "in_progress"),
            ), canKeep = true)
            "a2" -> Detail(agent = a, steps = listOf(
                Step("s2", "Add rate limiting to the public endpoints.", "waiting", ago(20.0), items = listOf(
                    Item(k = "tool", name = "Glob", what = "src/routes/public/**"),
                    Item(k = "said", text = "There are 6 public routes. Before I pick limits:"),
                )),
            ), pending = Pending("s2", "r2", "AskUserQuestion", "", canAlways = false, questions = listOf(
                Question("Where should the limits live?", "Storage", false, listOf(QOption("In memory", "Simple. Resets on deploy."), QOption("Redis", "Shared across servers."))),
                Question("Which routes?", "Routes", true, listOf(QOption("Login"), QOption("Sign up"), QOption("Search"))),
            )))
            "a3" -> Detail(agent = a, steps = listOf(
                Step("s3", "Move sessions from memory to Redis.", "done", ago(30.0), 120000.0, 0.2, role = "brief", items = listOf(Item(k = "said", text = "Brief ready for you to approve."))),
                Step("s3b", "", "done", ago(22.0), 600000.0, 0.4, diff = DiffStat(7, 212, 90), role = "build", items = listOf(
                    Item(k = "tool", name = "Task", what = "Write the Redis store", sub = SubAgent("completed", "Write src/session/redis.ts", null, 14, "Wrote the store with TTL and a fallback for local runs.", 210000.0)),
                    *diagrams.map { Item(k = "tool", id = "dg-${it.kind}", name = "mcp__forkspace__diagram", what = it.title, dg = it) }.toTypedArray(),
                    Item(k = "said", text = "Built. Handing it to the adversary."),
                )),
                Step("s3c", "", "running", ago(1.2), items = listOf(
                    Item(k = "said", text = "Running the session tests against a real Redis before I hand it over."),
                    Item(k = "tool", id = "c3", name = "Bash", what = "npm test -- session", open = true, desc = "Run the session tests against Redis"),
                )),
            ).also { com.nikhils4.forkspace.ui.LiveOut.set("c3", " ✓ creates a session (12 ms)\n ✓ reads it back after a restart (40 ms)\n ✓ two servers share one session (55 ms)\n ⠋ logs out and deletes the key") }, queued = listOf(Queued("q1", "Also add a health check for Redis")), team = Team("challenging", null, 3,
                Brief("Sessions survive a restart and work across two servers.", listOf("Store sessions in Redis with a 7 day TTL", "Keep the memory store for tests"), listOf(BriefCheck("c1", "Log in, restart, still logged in"), BriefCheck("c2", "npm test passes")), listOf("Moving carts"), emptyList()),
                listOf(
                    Round(1, "fix", "One real issue.", checks = listOf(TeamCheckLine("npm test", true)), findings = listOf(Finding("Logout doesn't delete the Redis key, so the old cookie still works.", "src/session/redis.ts:41", "high", "certain", true))),
                    Round(2, busy = "adversary", checks = listOf(TeamCheckLine("npm test", true))),
                ), listOf(Evidence("c2", "pass", "84 passed"))))
            "a4" -> Detail(agent = a, steps = listOf(
                Step("s4", "Make the pricing page work on phones.", "done", ago(50.0), 300000.0, 0.31, diff = DiffStat(2, 54, 18), items = listOf(
                    Item(k = "tool", name = "mcp__chrome__take_screenshot", what = "localhost:3000/pricing at 390 px", shots = listOf("demoShot01")),
                    Item(k = "said", text = "Done. The cards stack under 640px and the table scrolls sideways.\n\n| Screen | Before | After | Notes |\n|---|---|---|---|\n| Small phone | Cards overflow the screen and the price is cut off | Cards stack, full price shows | Checked in Safari and Chrome |\n| Tablet | Fine | Fine | No change |\n| Desktop | Fine | Fine | No change |\n\n```css\n@media (max-width: 640px) {\n  .plans { flex-direction: column; }\n}\n```\n\nI opened **PR #128**."),
                )),
                Step("s4b", "Answer the review threads and fix what they ask.", "done", ago(14.0), 120000.0, 0.12, diff = DiffStat(2, 9, 3), items = listOf(
                    Item(k = "said", text = "I answered both review threads and pushed the fixes.\n\n1. **Use the shared breakpoint**: https://github.com/acme/shop/pull/128#discussion_r1931204\n   Swapped `640px` for `\$bp-sm` in `src/pricing.css`.\n2. **Test the middle size**: <https://github.com/acme/shop/pull/128#discussion_r1931377>\n   Added a tablet case to [pricing.spec.ts](https://github.com/acme/shop/blob/pricing-mobile/e2e/pricing.spec.ts).\n\nChecks are running: https://github.com/acme/shop/pull/128/checks."),
                )),
            ), prItems = listOf(
                PrItem("check", "e2e / pricing.spec.ts failed", "Expected 3 cards in a row, got 1."),
                PrItem("comment", "Use the shared breakpoint", "We have `\$bp-sm` for this, in https://github.com/acme/shop/blob/main/src/vars.css.", "src/pricing.css", 12, "reviewer", "https://github.com/acme/shop/pull/128#discussion_r1931204"),
            ), canKeep = true)
            "a6" -> Detail(agent = a, steps = listOf(
                Step("s6", "The search page takes 3 seconds to show results. Make it fast.", "done", ago(15.0), 95000.0, 0.05, plan = "plan", buildable = true, items = listOf(
                    Item(k = "tool", name = "Read", what = "src/search/index.ts"),
                    Item(k = "tool", name = "Read", what = "src/search/rank.ts"),
                    Item(k = "tool", id = "c6", name = "Bash", what = "npm run bench -- search", out = "search 1k docs   2,940 ms\nrank             2,610 ms\nrender             180 ms", desc = "Time the search page to see where it's slow"),
                    Item(k = "said", text = "Ranking is the slow part: it scores every document on each key press.\n\n1. Build the index once at start in `src/search/index.ts`, not per query.\n2. Score only the top 200 matches in `src/search/rank.ts`.\n3. Wait 150 ms after typing stops before searching.\n\nTo check it: `npm run bench -- search` should be under 300 ms, and `npm test` passes.\n\nI won't touch the search page's look."),
                )),
            ), canKeep = true)
            else -> if (id.startsWith("n")) Detail(agent = a, steps = listOf(Step("$id-1", a.title, "running", a.at, items = listOf(Item(k = "tool", name = "Grep", what = "login", open = true)))))
            else Detail(agent = a, steps = listOf(Step("s5", "Update the README badges.", "error", ago(45.0), error = "You've reached your Fable limit.", outOf = "Fable")))
        }
    }

    /** One of each kind of live diagram, as an agent moving sessions to Redis would draw them. */
    private val diagrams = listOf(
        Diagram("states", "Life of a held order", "Taking the stock at the start is the only way two people can't both reach the payment page for one ring.",
            "A timer per order: simple, but every hold is lost when the server restarts.",
            remember = "Take the stock when checkout starts, and give it back when the hold runs out unpaid.",
            how = listOf(
                DgHow("`startCheckout` checks the stock and takes it with nothing in between, so a second buyer can only look after the first has it.", "src/checkout.ts", "startCheckout"),
                DgHow("The hold lasts 35 minutes. The payment page lives 30, and the extra 5 covers a slow webhook.", "src/checkout.ts", "HOLD_MINUTES"),
                DgHow("`releaseExpired` runs at the start of every checkout and gives back what nobody paid for.", "src/checkout.ts", "releaseExpired"),
            ),
            breaks = "Any wait placed between checking the stock and taking it lets two buyers through again.",
            check = DgCheck("Someone pays at minute 40 and the ring has been sold since. What happens?", "The hold ended at 35, so the order is marked as needing a refund instead of selling the ring twice."),
            states = listOf(DgState("Open", "changed", "The stock is held"), DgState("Paid", null, "The hold becomes a sale"), DgState("Expired", "new", "The stock went back")),
            moves = listOf(DgMove("Open", "Paid", "The payment arrives in time"), DgMove("Open", "Expired", "35 minutes pass", "new"))),
        Diagram("files", "Where sessions live now", "The store sits behind one small interface, so routes never know whether it is Redis or memory.",
            "Calling Redis straight from each route: fewer files, but every route would need changing again to swap stores.",
            files = listOf(
                DgFile("src/routes/auth.ts", "api", "changed", "Login and logout call the store"),
                DgFile("src/session/store.ts", "logic", "new", "The interface: get, set, drop"),
                DgFile("src/session/redis.ts", "data", "new", "Redis with a 7 day TTL"),
                DgFile("src/session/memory.ts", "data", "changed", "Kept for tests"),
                DgFile("src/config.ts", "config", null, "REDIS_URL"),
            ),
            links = listOf(DgLink("src/routes/auth.ts", "src/session/store.ts", "get / set / drop"), DgLink("src/session/store.ts", "src/session/redis.ts", "in production"), DgLink("src/session/store.ts", "src/session/memory.ts", "in tests"))),
        Diagram("model", "A session in Redis", "One key per session with its own TTL, so Redis forgets old sessions by itself.",
            entities = listOf(
                DgEntity("session:<id>", "src/session/redis.ts", "RedisStore", "new", "A JSON value under one key", listOf(
                    DgField("userId", "string"), DgField("createdAt", "number"), DgField("expiresAt", "number", "new", "Mirrors the key's TTL"), DgField("csrf", "string", "changed"),
                ), listOf(DgEntityLink("User", "belongs to"))),
            )),
        Diagram("flow", "Logging in", "The cookie only carries the id; everything else stays on the server.",
            steps = listOf(
                DgStep("LoginForm submit", "web/LoginForm.tsx", "onSubmit", via = "POST /api/login"),
                DgStep("login route", "src/routes/auth.ts", "login", "changed", via = "store.set(id, session)"),
                DgStep("RedisStore.set", "src/session/redis.ts", "set", "new", "SET with EX 604800"),
            )),
        Diagram("request", "Logging out", "Logout must delete the key; clearing only the cookie left the old session usable.",
            request = DgRequest("DELETE", "/api/session", "src/routes/auth.ts", "logout", "The session cookie (HttpOnly, SameSite=Lax)",
                headers = listOf(DgHeader("Cookie", "sid=…", "request", "Says which session to end"), DgHeader("X-CSRF-Token", "…", "request", "Stops other sites logging you out"), DgHeader("Set-Cookie", "sid=; Max-Age=0", "response", "Tells the browser to forget the cookie")),
                responses = listOf(DgResponse(204, "Logged out", null), DgResponse(403, "CSRF token missing or wrong", "{ error: string }")))),
        Diagram("sequence", "A request after login", "Every request looks the session up again, so logging out on one server counts everywhere.",
            actors = listOf("Browser", "Server", "Redis"),
            messages = listOf(
                DgMessage("Browser", "Server", "GET /account with the sid cookie"),
                DgMessage("Server", "Redis", "GET session:<id>"),
                DgMessage("Redis", "Server", "The session, or nothing", "Nothing means expired or logged out"),
                DgMessage("Server", "Browser", "200 with the page, or 401"),
            )),
    )

    /** A made-up screenshot of the pricing page on a phone, drawn on the spot. */
    fun shot(@Suppress("UNUSED_PARAMETER") id: String): ByteArray {
        val w = 390; val h = 760
        val bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        c.drawColor(0xFFF7F5F0.toInt())
        p.color = 0xFF1F1D1A.toInt(); p.textSize = 26f; p.isFakeBoldText = true
        c.drawText("Pricing", 24f, 56f, p)
        p.isFakeBoldText = false; p.textSize = 15f; p.color = 0xFF6B675F.toInt()
        c.drawText("Pick the plan that fits.", 24f, 82f, p)
        val plans = listOf("Starter" to "\$9", "Team" to "\$29", "Business" to "\$79")
        plans.forEachIndexed { i, (name, price) ->
            val top = 108f + i * 210f
            p.color = if (i == 1) 0xFF4F5BD5.toInt() else 0xFFFFFFFF.toInt()
            c.drawRoundRect(24f, top, w - 24f, top + 190f, 18f, 18f, p)
            p.color = if (i == 1) 0xFFFFFFFF.toInt() else 0xFF1F1D1A.toInt(); p.textSize = 18f; p.isFakeBoldText = true
            c.drawText(name, 44f, top + 40f, p)
            p.textSize = 34f
            c.drawText(price, 44f, top + 88f, p)
            val after = 44f + p.measureText(price) + 8f
            p.isFakeBoldText = false; p.textSize = 14f; p.color = if (i == 1) 0xCCFFFFFF.toInt() else 0xFF6B675F.toInt()
            c.drawText("per month", after, top + 88f, p)
            p.color = if (i == 1) 0xFFFFFFFF.toInt() else 0xFF1F1D1A.toInt()
            c.drawRoundRect(44f, top + 120f, w - 44f, top + 164f, 22f, 22f, p)
            p.color = if (i == 1) 0xFF4F5BD5.toInt() else 0xFFFFFFFF.toInt(); p.textSize = 15f
            c.drawText("Choose $name", 64f, top + 148f, p)
        }
        val out = java.io.ByteArrayOutputStream()
        bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, out)
        return out.toByteArray()
    }

    fun tour(): Tour = Tour(
        title = "Wait for the redirect before checking",
        intro = "The login test was flaky because it read the page title before the redirect finished. The tour follows the test from the click to the check, then the helper it now uses.",
        stops = listOf(
            Tour.Stop(
                title = "The test clicks Log in", file = "tests/login.test.ts", from = 3, to = 9,
                code = listOf("test('logs in', async ({ page }) => {", "  await page.goto('/login');", "  await page.fill('#email', 'asha@example.com');", "  await page.fill('#password', 'right-horse-battery');", "  await page.click('text=Log in');", "  await page.waitForURL('/home');", "  await expect(page).toHaveTitle('Home');"),
                added = listOf(8), say = "The test fills the form and clicks **Log in**. The new line waits until the address is `/home` before anything is checked.",
                notice = "`waitForURL` waits for the navigation itself, not for a fixed time, so a slow server can't make it fail.",
                check = Tour.Check("What happens if the server takes 3 seconds to redirect?", "The test waits the 3 seconds at `waitForURL`, then checks the title. It still passes, up to the 30 second limit."),
            ),
            Tour.Stop(
                title = "Only then the title", file = "tests/login.test.ts", from = 9, to = 11,
                code = listOf("  await expect(page).toHaveTitle('Home');", "  await expect(page.locator('h1')).toHaveText('Welcome back');", "});"),
                added = listOf(10), say = "With the page settled, the title and the heading are checked. The heading check is new: it proves the home page really drew.", notice = "", check = null,
            ),
        ),
        skipped = listOf(Tour.Skip("package.json", "Version bump only")), left = null,
    )

    fun explained(scope: String): Explained = when (scope) {
        "thread" -> Explained(scope, asked = "Find out why the login test fails one run in five, and fix it.", done = listOf("Found the test checks the title before the redirect finishes", "Made it wait for the URL first", "Ran the test 20 times: all passed"), now = "Waiting for you to allow one more test run.", needs = "Allow npm test so it can confirm the fix.")
        "file" -> Explained(scope, summary = "The test now waits for the page to land before it reads the title.", points = listOf("Waits for /dashboard before checking", "Same 5 second limit as the other tests"))
        else -> Explained(scope, summary = "One test change. The login test no longer races the redirect.", parts = listOf(Explained.Part("Wait for the redirect", "The test waits for the URL before reading the title.", listOf("tests/login.test.ts"))))
    }

    private var runStart = 0L
    private var cleared = false

    private val diff = """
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
""".trimStart('\n')

    private var refused = false

    fun act(body: Map<String, Any?>, link: Link): Reply {
        val op = body["op"] as? String ?: ""
        val id = body["agent"] as? String ?: ""
        // Debug: `-refuse` makes the Mac say no to the first message, to see what is left on screen.
        if (BuildConfig.DEBUG && !refused && op in listOf("send", "new") && "-refuse" in com.nikhils4.forkspace.ui.DebugArgs.args) {
            refused = true
            return Reply(false, null, "That agent is busy with a merge.", null)
        }
        fun done(note: String, data: JsonElement? = null) = Reply(true, note, null, data)
        fun set(stage: String, last: String) {
            val a = link.agent(id) ?: return
            val b = a.copy(stage = stage, at = now, last = last, ask = null)
            val old = link.detail
            val d = if (old?.agent?.id == id) old.copy(agent = b, pending = null) else old
            link.demoSet(listOf(b), d)
        }
        return when (op) {
            "answer" -> {
                set("working", "Carrying on…")
                later(2.5) { set("ready", "All 5 runs passed.") }
                done(if (body["decision"] == "deny") "Denied. (Demo)" else "Answered. (Demo)")
            }
            "send", "challenge", "askPr", "build" -> {
                set("working", if (op == "challenge") "The adversary is looking for problems" else if (op == "build") "Building the plan" else "Working on it")
                later(3.0) { set("ready", "Done. (Demo)") }
                done("Sent. (Demo)")
            }
            // Answered or put away: it's gone at once, like on the Mac.
            "pr" -> {
                val say = body["action"] != "hide"
                link.agent(id)?.takeIf { body["url"] != null && body["action"] != "link" }?.let { a ->
                    val b = a.copy(prs = a.prs?.map { p ->
                        if (p.url != body["url"]) p else PrLine(p.number, p.title, p.url, if (say) "Working" else "1 comment", if (say) "fix" else null, if (say) true else null, p.branch)
                    })
                    link.demoSet(listOf(b), link.detail?.let { if (it.agent.id == id) it.copy(agent = b) else it })
                }
                done("Sent. (Demo)")
            }
            "stop" -> { set("ready", "Stopped."); done("Stopped. (Demo)") }
            "done" -> { set("done", "Marked done."); done("Marked done. (Demo)") }
            "saveRepeat" -> {
                val list = link.repeats ?: emptyList()
                val old = list.firstOrNull { it.id == body["item"] }
                val every = body["every"] as? Int
                @Suppress("UNCHECKED_CAST") val days = body["days"] as? List<Int>
                val time = body["time"] as? String
                val on = body["on"] as? Boolean
                val t = if (old != null && on != null) old.copy(on = on, status = if (on) "On" else "Off") else RepeatTask(
                    id = old?.id ?: java.util.UUID.randomUUID().toString(), project = old?.project ?: link.agent(id)?.project ?: body["project"] as? String ?: "p1",
                    agent = old?.agent ?: id.ifEmpty { null }, prompt = body["text"] as? String ?: "", every = every, time = time, days = days,
                    fresh = body["fresh"] as? Boolean, notify = body["notify"] as? Boolean ?: true, on = true,
                    whenText = every?.let { if (it < 60) "Every $it minutes" else if (it == 60) "Every hour" else "Every ${it / 60} hours" }
                        ?: "${if (days == null || days.size == 7) "Every day" else if (days == listOf(1, 2, 3, 4, 5)) "Weekdays" else "${days.size} days a week"} at ${time ?: "09:00"}",
                    status = "On",
                )
                link.repeats = if (old == null) list + t else list.map { if (it.id == t.id) t else it }
                done("Saved. (Demo)")
            }
            "deleteRepeat" -> { link.repeats = link.repeats?.filter { it.id != body["item"] }; done("Deleted. (Demo)") }
            "runRepeat" -> done("Running. (Demo)")
            "card" -> done("Noted. (Demo)")
            "shelf" -> {
                val to = body["to"] as? String ?: "active"
                link.agent(id)?.let { link.demoSet(listOf(it.copy(shelf = Shelf(to, now))), link.detail) }
                done(if (to == "active") "Moved to Active. (Demo)" else "Moved to Idle. (Demo)")
            }
            "reopen" -> { set("ready", "Reopened."); done("Reopened. (Demo)") }
            "discard" -> { set("done", "Discarded."); done("Discarded. (Demo)") }
            "diff" -> done("", json(mapOf("diff" to diff)))
            "aside" -> {
                val d = link.detail ?: return done("Asked.")
                val i = d.steps.indexOfFirst { it.id == body["step"] }
                if (i < 0) return done("Asked.")
                val qid = "q${System.currentTimeMillis()}"
                val q = SideQ(qid, body["quote"] as? String ?: "", body["root"] as? String, body["text"] as? String ?: "", "", now, busy = true, doing = "Reading the step")
                link.demoSet(emptyList(), d.copy(steps = d.steps.mapIndexed { k, s -> if (k == i) s.copy(asides = s.asides + q) else s }))
                later(1.6) {
                    val d2 = link.detail ?: return@later
                    link.demoSet(emptyList(), d2.copy(steps = d2.steps.map { s ->
                        s.copy(asides = s.asides.map { if (it.id == qid) it.copy(busy = false, answer = "It waits for the **redirect** to finish before checking the title. Without it the check ran on the login page, so it failed about one run in five.") else it })
                    }))
                }
                done("Asked.", json(mapOf("id" to qid)))
            }
            "dropAside" -> {
                link.detail?.let { d ->
                    link.demoSet(emptyList(), d.copy(steps = d.steps.map { s -> s.copy(asides = s.asides.filterNot { it.id == body["id"] || it.root == body["id"] }) }))
                }
                done("Removed.")
            }
            "run" -> { runStart = System.currentTimeMillis(); cleared = false; done("Running on your Mac.", json(mapOf("term" to "t1", "base" to 0))) }
            "peek" -> {
                val t = (System.currentTimeMillis() - runStart) / 1000.0
                val lines = listOf("> forkspace@0.126.0 test", "> vitest run", "", " ✓ tests/login.test.ts (5)", " ✓ tests/pricing.test.ts (12)", " ✓ tests/remote.test.ts (31)", "", " Test Files  3 passed (3)", "      Tests  48 passed (48)", "   Duration  2.41s")
                val n = if (runStart == 0L) 0 else minOf(lines.size, 1 + (t * 4).toInt().coerceIn(0, 1000))
                val fin = runStart == 0L || n == lines.size
                val earlier = TermBlock("npm run lint", "src/login.ts\n  14:7  error  'user' is assigned a value but never used  no-unused-vars\n\n✖ 1 problem (1 error, 0 warnings)", 1)
                val now = TermBlock("npm test", lines.take(n).joinToString("\n"), if (fin) 0 else null)
                val blocks = if (cleared) emptyList() else if (runStart == 0L) listOf(earlier) else listOf(earlier, now)
                val peek = RunPeek(busy = !fin, running = if (fin) null else "node", finished = if (fin) 2 else 1, lastExit = if (fin) 0 else 1, out = lines.take(n).joinToString("\n"), blocks = blocks, before = "")
                done("", Wire.encodeToJsonElement(RunPeek.serializer(), peek))
            }
            "terms" -> {
                val list = listOf(TermItem("t1", "This agent", mine = true, busy = if (System.currentTimeMillis() - runStart < 2500) true else null), TermItem("t2", "Fix the pricing page", lastExit = 1), TermItem("t3", "zsh 1", running = "vite"))
                done("", Wire.encodeToJsonElement(ListSerializer(TermItem.serializer()), list))
            }
            "termClear" -> { cleared = true; done("Cleared.") }
            "termRestart" -> { cleared = true; done("Restarted.", json(mapOf("term" to ((body["term"] as? String) ?: "t1"), "base" to 0))) }
            "termInput" -> done("Sent.")
            "interrupt" -> { runStart = 0; done("Stopped.") }
            "again" -> done("Trying again.")
            "login" -> done("", json(mapOf("url" to "https://claude.com/")))
            "loginCode" -> done("Sent. Logging in…")
            "models" -> done("", Wire.encodeToJsonElement(ListSerializer(ModelChoice.serializer()), listOf(ModelChoice("opus", "Opus"), ModelChoice("sonnet", "Sonnet"), ModelChoice("haiku", "Haiku"))))
            "new" -> {
                val a = Agent(id = "n${now.toLong()}", project = body["project"] as? String ?: "p1", title = (body["text"] as? String ?: "").take(60), stage = "working", at = now, startedAt = now, steps = 1, last = "Starting…", team = if (body["team"] == true) "understanding" else null)
                link.demoSet(listOf(a), null)
                done("Started. (Demo)", json(mapOf("agent" to a.id)))
            }
            "project" -> done("Saved.") // Link.updateProject already showed the change.
            "save" -> done("Saved to Notes on your Mac.")
            else -> done("Done. (Demo)")
        }
    }
}
