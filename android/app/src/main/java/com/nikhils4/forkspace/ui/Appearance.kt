package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.*

/** Settings → Appearance: the desktop's themes, drawn as little phones, plus fonts, size and accent. */
@Composable
fun AppearanceView(onBack: (() -> Unit)? = null) {
    val dark = isSystemInDarkTheme()
    val follow = Look.theme == "system"

    Column(Modifier.fillMaxSize().background(C.page)) {
        if (onBack != null) PageBar("Appearance", onBack = onBack) else PageBar("Appearance")
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp).padding(bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
            Preview()
            Section("Theme") {
                Segmented(listOf("One theme", "Match phone"), if (follow) 1 else 0) { i ->
                    val on = i == 1
                    Look.theme = if (on) "system" else (if (dark) Look.darkTheme else Look.lightTheme)
                }
                if (follow) {
                    Text("Light: ${Theme.of(Look.lightTheme).label}. Dark: ${Theme.of(Look.darkTheme).label}. Tap a theme to use it on its side.", style = fs(Fs.footnote), color = C.dim)
                }
                for ((g, name) in listOf("core" to "Forkspace", "dev" to "Developer classics", "mood" to "Moods")) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(name, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
                        Grid(Theme.all.filter { it.group == g }) { t -> Card(t, follow) }
                    }
                }
            }
            Section("Text") {
                Segmented(TextFont.entries.map { it.label }, TextFont.entries.indexOf(Look.text)) { Look.text = TextFont.entries[it] }
                Segmented(Look.scales.map { it.second }, Look.scales.indexOfFirst { it.first == Look.scale }) { Look.scale = Look.scales[it].first }
            }
            Section("Code") {
                Segmented(CodeFont.entries.map { it.label }, CodeFont.entries.indexOf(Look.code)) { Look.code = CodeFont.entries[it] }
            }
            Section("Accent") {
                Row(Modifier.padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for ((hex, name) in Look.accents) {
                        val fill = hex?.let(::css) ?: Pal.of(Theme.of(if (follow) (if (dark) Look.darkTheme else Look.lightTheme) else Look.theme), null).accent
                        val on = Look.accent == hex
                        val ring = C.text
                        // The ring sits 4 outside the 30 circle, as the iPhone's .padding(-4).
                        Box(
                            Modifier.size(30.dp)
                                .drawBehind { if (on) drawCircle(ring, radius = size.minDimension / 2 + 4.dp.toPx(), style = Stroke(2.5.dp.toPx())) }
                                .background(fill, CircleShape).clip(CircleShape).clickable { Look.accent = hex }
                                .semantics { contentDescription = name; selected = on },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (hex == null) Icon(sym("paintpalette.fill"), null, Modifier.size(13.dp), tint = Color.White)
                        }
                    }
                }
                Text("Theme uses each theme's own accent.", style = fs(Fs.footnote), color = C.dim)
            }
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                TextButton(onClick = {
                    Look.theme = "system"; Look.lightTheme = "light"; Look.darkTheme = "dark"
                    Look.text = TextFont.geist; Look.code = CodeFont.jetbrains; Look.scale = 1.0; Look.accent = null
                }) { Text("Reset to the defaults", style = fs(Fs.subheadline), color = C.accent) }
            }
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(title.uppercase(), style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.6.sp), color = C.dim)
        content()
    }
}

/** The iPhone's segmented Picker: a track on the raised colour, the choice on a lifted pill. */
@Composable
private fun Segmented(options: List<String>, selected: Int, pick: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth().background(C.raised, RoundedCornerShape(9.dp)).padding(2.dp)) {
        options.forEachIndexed { i, o ->
            val on = i == selected
            Box(
                Modifier.weight(1f).heightIn(min = 30.dp)
                    .then(if (on) Modifier.shadow(2.dp, RoundedCornerShape(7.dp)).background(C.panel, RoundedCornerShape(7.dp)) else Modifier)
                    .clip(RoundedCornerShape(7.dp)).clickable { pick(i) }
                    .semantics { this.selected = on }
                    .padding(horizontal = 4.dp, vertical = 5.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(o, style = fs(Fs.footnote).copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
            }
        }
    }
}

/** LazyVGrid(.adaptive(minimum: 98), spacing 12) with 14 between rows, inside the page's scroll. */
@Composable
private fun Grid(themes: List<Theme>, cell: @Composable (Theme) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val n = maxOf(1, ((maxWidth.value + 12) / (98 + 12)).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            for (row in themes.chunked(n)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (t in row) Box(Modifier.weight(1f)) { cell(t) }
                    repeat(n - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** How a reply looks with these settings. */
@Composable
private fun Preview() {
    Column(
        Modifier.fillMaxWidth().background(C.page, RoundedCornerShape(16.dp)).border(1.dp, C.line, RoundedCornerShape(16.dp)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        YouBubble("Why does the login test flake?")
        Markdown("The check runs before the **redirect** lands. I wait for `/home` first now.")
        CodeBlock("await page.waitForURL('/home')", "ts")
        Row {
            Spacer(Modifier.weight(1f))
            DiffChip(add = 6, del = 2, files = 1)
        }
    }
}

@Composable
private fun Card(t: Theme, follow: Boolean) {
    val on = if (follow) (if (t.dark) Look.darkTheme == t.id else Look.lightTheme == t.id) else Look.theme == t.id
    val c = t.palette.map(::css)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(11.dp)).clickable {
            if (follow) { if (t.dark) Look.darkTheme = t.id else Look.lightTheme = t.id } else Look.theme = t.id
        }.semantics { contentDescription = "${t.label} theme, ${t.note}"; selected = on },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // A tiny phone: a bubble, two lines of reply, a diff, in the theme's own colours.
        Column(
            Modifier.fillMaxWidth().heightIn(min = 64.dp)
                .background(c[0], RoundedCornerShape(11.dp))
                .border(if (on) 2.5.dp else 1.dp, if (on) C.accent else C.line, RoundedCornerShape(11.dp))
                .padding(9.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Row { Spacer(Modifier.weight(1f)); Pill(c[6].copy(alpha = c[6].alpha * 0.3f), 34, 8) }
            Pill(c[4].copy(alpha = c[4].alpha * 0.85f), 52, 5)
            Pill(c[4].copy(alpha = c[4].alpha * 0.45f), 40, 5)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Pill(c[7], 16, 5)
                Pill(c[8], 10, 5)
                Spacer(Modifier.weight(1f))
                Box(Modifier.size(9.dp).background(c[6], CircleShape))
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(t.label, style = fs(Fs.caption).copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal), color = C.text, maxLines = 1)
            if (on) Icon(sym("checkmark"), null, Modifier.size(11.dp), tint = C.accent)
        }
    }
}

@Composable
private fun Pill(color: Color, w: Int, h: Int) = Box(Modifier.size(w.dp, h.dp).background(color, CircleShape))
