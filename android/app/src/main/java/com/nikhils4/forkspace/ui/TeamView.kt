package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.BugReport
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Brief
import com.nikhils4.forkspace.PrItem
import com.nikhils4.forkspace.PrSummary
import com.nikhils4.forkspace.Round
import com.nikhils4.forkspace.Team

// Port of TeamView.swift.

/** Team mode, opened from the team bar: where it stands, the brief, and every round. */
@Composable
fun TeamView(agent: String, team: Team?) {
    Column(
        Modifier.fillMaxWidth().background(C.page).verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (team != null) {
            TeamHead(agent, team)
            team.brief?.let { TeamBrief(it, team) }
            for (r in team.rounds.reversed()) TeamRound(r)
        } else {
            Column(Modifier.card(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Team mode", style = fs(Fs.headline), color = C.text)
                Text(
                    "It writes a brief for you to approve, builds it, runs your checks, then a fresh adversary tries to break it. Up to 3 rounds of fixes.",
                    style = fs(Fs.subheadline), color = C.dim,
                )
            }
        }
    }
}

@Composable
private fun TeamHead(agent: String, t: Team) {
    val link = LocalLink.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TeamBar(agent = agent, team = t, stage = t.stage, chevron = false) {}
        t.note?.let { Text(it, style = fs(Fs.footnote), color = C.dim) }
        val steps = t.handoff?.`do`
        if (t.stage == "paused" && !steps.isNullOrEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (s in steps) {
                    if (teamCommand(s)) CodeBlock(code = s.replace(Regex("^\\$\\s+"), ""), lang = "sh")
                    else Text(s, style = fs(Fs.subheadline), color = C.text)
                }
                Text("Done? Reply in the thread, or press Carry on. Either one runs the checks.", style = fs(Fs.footnote), color = C.dim)
            }
        }
        val st = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val parts = t.brief?.parts
            if (t.stage == "brief" && (parts?.size ?: 0) > 1) {
                PageButton("Build ${parts!!.size} parts at once", { link.team(agent, "approve", parallel = true) }, capsule = true, icon = "square.stack.3d.up", style = st)
            }
            if (t.stage !in listOf("stuck", "paused", "stopped", "done", "brief")) {
                PageButton("Stop the team", { link.team(agent, "stop") }, capsule = true, icon = "stop.fill", color = C.del, style = st)
            }
        }
    }
}

@Composable
private fun SmallLabel(t: String, c: Color = C.dim) {
    Text(t.uppercase(), style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, letterSpacing = androidx.compose.ui.unit.TextUnit(0.6f, androidx.compose.ui.unit.TextUnitType.Sp)), color = c)
}

@Composable
private fun TeamBrief(b: Brief, t: Team) {
    Column(Modifier.card(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (b.questions.isNotEmpty()) {
            Column(
                Modifier.fillMaxWidth().background(C.amber.copy(alpha = 0.1f), RoundedCornerShape(12.dp)).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                SmallLabel(if (t.stage == "brief") "Questions before it builds" else "It asked", C.amber)
                for (q in b.questions) Markdown(text = "- $q", size = Fs.subheadline)
                if (t.stage == "brief") Text("Reply to answer. Approving goes with what it recommends.", style = fs(Fs.caption), color = C.dim)
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            SmallLabel("Goal")
            Markdown(text = b.goal, size = Fs.subheadline)
        }
        if (b.approach.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                SmallLabel("Approach")
                Markdown(text = b.approach.joinToString("\n") { "- $it" }, size = Fs.subheadline)
            }
        }
        if (b.checks.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SmallLabel("Done when")
                for (c in b.checks) {
                    val ev = t.evidence?.firstOrNull { it.id == c.id }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(
                            sym(if (ev?.status == "pass") "checkmark.circle.fill" else if (ev?.status == "fail") "xmark.circle.fill" else "circle"),
                            null, Modifier.padding(top = 2.dp).size(15.dp),
                            tint = if (ev?.status == "pass") C.add else if (ev?.status == "fail") C.del else C.dim,
                        )
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(c.text, style = fs(Fs.subheadline), color = C.text)
                            val p = ev?.proof
                            if (!p.isNullOrEmpty()) Text(p, style = fsMono(Fs.caption2), color = C.dim, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
        if (b.outOfScope.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                SmallLabel("Leaves alone")
                Markdown(text = b.outOfScope.joinToString("\n") { "- $it" }, size = Fs.subheadline)
            }
        }
    }
}

@Composable
private fun TeamRound(r: Round) {
    Column(Modifier.card(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Round ${r.n}", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text, modifier = Modifier.weight(1f))
            r.busy?.let { b -> Chip(text = if (b == "checks") "Running checks" else "Adversary at work", color = C.accent) }
            r.verdict?.let { v ->
                Chip(
                    text = if (v == "ship") "Ship it" else if (v == "fix") "Fix first" else "Rethink",
                    color = if (v == "ship") C.add else if (v == "fix") C.amber else C.del,
                )
            }
        }
        r.summary?.let { Text(it, style = fs(Fs.footnote), color = C.dim) }
        r.error?.let { e ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(sym("exclamationmark.triangle"), null, Modifier.padding(top = 1.dp).size(14.dp), tint = C.del)
                Text(e, style = fs(Fs.footnote), color = C.del)
            }
        }
        for (c in r.checks) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(
                    sym(if (c.skipped != null) "minus.circle" else if (c.ok) "checkmark.circle.fill" else "xmark.circle.fill"),
                    null, Modifier.size(15.dp),
                    tint = if (c.skipped != null) C.dim else if (c.ok) C.add else C.del,
                )
                Text(c.cmd, style = fsMono(Fs.caption), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        for (f in r.findings) {
            Column(Modifier.padding(top = 2.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Chip(
                        text = f.severity.replaceFirstChar { it.uppercase() },
                        color = if (f.severity == "high") C.del else if (f.severity == "medium") C.amber else C.dim,
                    )
                    Text(f.sure, style = fs(Fs.caption), color = C.dim)
                    if (!f.inScope) Text("· set aside", style = fs(Fs.caption), color = C.dim)
                }
                Text(f.what, style = fs(Fs.subheadline), color = C.text)
                f.where?.let { Text(it, style = fsMono(Fs.caption), color = C.dim) }
            }
        }
    }
}

/** The pull request this agent opened: checks, review comments, conflicts, and a Fix it button. */
@Composable
fun PRView(agent: String, pr: PrSummary?, items: List<PrItem>) {
    val link = LocalLink.current
    val uri = LocalUriHandler.current
    val clipboard = LocalClipboardManager.current
    var url by remember { mutableStateOf("") }
    var confirmUnlink by remember { mutableStateOf(false) }
    var checking by remember { mutableStateOf(false) }

    fun check(quiet: Boolean) {
        if (checking) return
        checking = true
        link.pr(agent, "refresh", quiet = quiet) { checking = false }
    }

    LaunchedEffect(Unit) { if (pr != null && pr.state != "MERGED" && pr.state != "CLOSED") check(quiet = true) }

    @Composable
    fun rowLabel(text: String, icon: String, color: Color = C.accent, style: androidx.compose.ui.text.TextStyle = fs(Fs.body)) {
        Icon(sym(icon), null, Modifier.size(18.dp), tint = color)
        Text(text, style = style, color = color)
    }

    LazyColumn(Modifier.fillMaxWidth().background(C.page)) {
        if (pr != null) {
            item {
                ListSection {
                    ListRow {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(sym("arrow.triangle.pull"), null, Modifier.size(18.dp), tint = C.accent)
                                Box(Modifier.weight(1f)) {
                                    Text("#${pr.number}", style = fs(Fs.headline), color = C.accent, modifier = Modifier.clickable { runCatching { uri.openUri(pr.url) } })
                                }
                                Chip(text = pr.label, color = if (pr.state == "MERGED") PrPurple else if ((pr.failing ?: 0) > 0 || pr.conflicts == true) C.del else C.add)
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                                PrCount(pr.passing, "passing", C.add)
                                PrCount(pr.failing, "failing", C.del)
                                PrCount(pr.pending, "running", C.amber)
                                PrCount(pr.comments, "comments", C.secondary)
                            }
                        }
                    }
                    ListRow(onClick = { runCatching { uri.openUri(pr.url) } }) { rowLabel("Open on GitHub", "safari") }
                    ListRow(onClick = if (checking) null else ({ check(quiet = false) })) {
                        rowLabel(if (checking) "Checking GitHub…" else "Check again", "arrow.clockwise", if (checking) C.dim else C.accent)
                        if (checking) { Spacer(Modifier.weight(1f)); Spinner(14.dp) }
                    }
                    if (pr.state != "MERGED" && pr.state != "CLOSED" && items.isNotEmpty()) {
                        ListRow(onClick = { link.pr(agent, "fix") }) { rowLabel("Fix what's wrong", "wand.and.stars") }
                    }
                    ListRow(onClick = { confirmUnlink = true }, last = true) { rowLabel("Unlink", "xmark.circle", C.del) }
                }
            }
            if (items.isNotEmpty()) {
                item {
                    ListSection(header = "What needs attention") {
                        items.forEachIndexed { n, i ->
                            ListRow(last = n == items.lastIndex) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Icon(
                                            // "ladybug" isn't in Sym.kt: Material's bug icon here.
                                            if (i.kind == "bug") Icons.Rounded.BugReport else sym(if (i.kind == "check") "xmark.octagon" else if (i.kind == "conflict") "arrow.triangle.merge" else "text.bubble"),
                                            null, Modifier.size(16.dp), tint = if (i.kind == "comment") C.accent else C.del,
                                        )
                                        Text(i.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    }
                                    i.path?.let { p -> Text(p + (i.line?.let { ":$it" } ?: ""), style = fsMono(Fs.caption), color = C.secondary) }
                                    // Review comments are markdown: code, lists and links read as they do on GitHub.
                                    i.body?.let { Markdown(it, Fs.footnote) }
                                    i.who?.let { Text(it, style = fs(Fs.caption), color = C.tertiary) }
                                    i.url?.let { s ->
                                        Row(
                                            Modifier.padding(top = 2.dp).clickable { runCatching { uri.openUri(s) } },
                                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
                                        ) {
                                            Icon(sym("arrow.up.right.square"), null, Modifier.size(13.dp), tint = C.accent)
                                            Text("Open on GitHub", style = fs(Fs.caption), color = C.accent)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } else {
            item { EmptyNote(icon = "arrow.triangle.pull", title = "No pull request", text = "Ask the agent to open one from ⋯, or link one that's already on GitHub.") }
            item {
                ListSection(header = "Link one", footer = "Forkspace then watches its checks and review comments, and Fix sends them to the agent.") {
                    ListRow {
                        PlainField(
                            value = url, onValue = { url = it }, placeholder = "https://github.com/you/repo/pull/12",
                            style = fsMono(Fs.footnote), modifier = Modifier.weight(1f),
                        )
                        if (url.isEmpty() && clipboard.hasText()) {
                            Text(
                                "Paste", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.accent,
                                modifier = Modifier.padding(start = 4.dp).clickable { url = clipboard.getText()?.text ?: "" },
                            )
                        }
                    }
                    val ok = url.contains("/pull/")
                    ListRow(onClick = if (ok) ({ link.linkPr(agent, url = url.trim()) { r -> if (r.ok) url = "" } }) else null, last = true) {
                        rowLabel("Link this pull request", "link", if (ok) C.accent else C.dim)
                    }
                }
            }
        }
    }

    Confirm(
        show = confirmUnlink,
        title = "Unlink this pull request?",
        message = "The pull request stays on GitHub. Forkspace stops watching it for this agent.",
        buttons = listOf(DialogButton("Unlink", destructive = true) { link.linkPr(agent, url = null) }),
        onDismiss = { confirmUnlink = false },
    )
}

@Composable
private fun PrCount(n: Int?, label: String, color: Color) {
    Column {
        Text("${n ?: 0}", style = fs(Fs.headline).copy(fontFeatureSettings = "tnum"), color = if ((n ?: 0) > 0) color else C.secondary)
        Text(label, style = fs(Fs.caption2), color = C.secondary)
    }
}

/** iOS .purple, for a merged pull request. Look.kt has no purple yet. */
private val PrPurple = Color(0xFFAF52DE)

/** A step that reads as a shell command rather than a sentence, same test as the desktop (Team.command). */
fun teamCommand(s: String): Boolean =
    Regex("""^(\$\s+)?(\.{0,2}/|[a-z][\w.-]*(\s|$))""").containsMatchIn(s) &&
        !Regex("""^[a-z]+\s+(the|your|a|an|to|it|in|on)\b""", RegexOption.IGNORE_CASE).containsMatchIn(s)
