package com.nikhils4.forkspace.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.*
import kotlinx.coroutines.delay

// The Markdown, TableBlock and CodeBlock parts of the iPhone's Theme.swift.

// MARK: - Markdown

/** Agent replies: headings, lists (with checkboxes), quotes, tables, code blocks and inline marks. */
object Markdown {
    sealed class Block {
        data class Para(val text: String) : Block()
        data class Heading(val text: String, val level: Int) : Block()
        data class Bullet(val mark: String, val text: String, val depth: Int) : Block()
        data class Check(val done: Boolean, val text: String, val depth: Int) : Block()
        data class Quote(val text: String) : Block()
        data class Code(val code: String, val lang: String) : Block()
        data class Table(val head: List<String>, val rows: List<List<String>>, val align: List<String>) : Block()
        data object Rule : Block()
    }

    private val ruleRe = Regex("^(-{3,}|\\*{3,}|_{3,})$")
    private val checkRe = Regex("^[-*+] \\[( |x|X)\\] ")
    private val numRe = Regex("^\\d+[.)]\\s")
    private val sepRe = Regex("^:?-{1,}:?$")

    fun blocks(text: String): List<Block> {
        val out = mutableListOf<Block>()
        var para = mutableListOf<String>()
        var quote = mutableListOf<String>()
        var code: MutableList<String>? = null
        var lang = ""
        var table = mutableListOf<String>()
        fun flush() {
            if (para.isNotEmpty()) out.add(Block.Para(para.joinToString("\n")))
            para = mutableListOf()
            if (quote.isNotEmpty()) out.add(Block.Quote(quote.joinToString("\n")))
            quote = mutableListOf()
            if (table.isNotEmpty()) {
                out.addAll(table(table))
                table = mutableListOf()
            }
        }
        var prevBlank = false
        for (raw in text.split("\n")) {
            val line = raw.trimWs()
            val wasBlank = prevBlank
            prevBlank = line.isEmpty()
            if (line.startsWith("```") || line.startsWith("~~~")) {
                val c = code
                if (c != null) {
                    out.add(Block.Code(c.joinToString("\n"), lang))
                    code = null
                } else {
                    flush()
                    code = mutableListOf()
                    lang = line.drop(3).trimWs()
                }
                continue
            }
            if (code != null) { code.add(raw); continue }
            if (line.startsWith("|")) {
                if (para.isNotEmpty() || quote.isNotEmpty()) { val t = table; table = mutableListOf(); flush(); table = t }
                table.add(line)
                continue
            }
            if (table.isNotEmpty()) flush()
            if (line.isEmpty()) { flush(); continue }
            val depth = minOf(3, raw.takeWhile { it == ' ' || it == '\t' }.length / 2)
            if (line.startsWith(">")) {
                if (para.isNotEmpty()) { val q = quote; quote = mutableListOf(); flush(); quote = q }
                quote.add(line.drop(1).trimWs())
                continue
            }
            if (quote.isNotEmpty()) flush()
            val check = checkRe.find(line)
            val num = numRe.find(line)
            if (line.startsWith("#")) {
                flush()
                val level = line.takeWhile { it == '#' }.length
                out.add(Block.Heading(line.drop(level).trimWs(), level))
            } else if (ruleRe.containsMatchIn(line)) {
                flush()
                out.add(Block.Rule)
            } else if (check != null) {
                flush()
                out.add(Block.Check(check.value.lowercase().contains("x"), line.substring(check.range.last + 1), depth))
            } else if (line.startsWith("- ") || line.startsWith("* ") || line.startsWith("+ ")) {
                flush()
                out.add(Block.Bullet(if (depth == 0) "•" else "◦", line.drop(2), depth))
            } else if (num != null) {
                flush()
                out.add(Block.Bullet(num.value.trimWs(), line.substring(num.range.last + 1), depth))
            } else {
                // A list item's next lines (indented, or straight after it) stay in that item.
                val last = out.lastOrNull()
                val indented = raw.takeWhile { it == ' ' || it == '\t' }.length >= 2
                if (para.isEmpty() && (indented || !wasBlank) && (last is Block.Bullet || last is Block.Check)) {
                    out[out.lastIndex] = when (last) {
                        is Block.Bullet -> last.copy(text = last.text + "\n" + line)
                        is Block.Check -> last.copy(text = last.text + "\n" + line)
                        else -> last
                    }
                } else para.add(line)
            }
        }
        code?.let { out.add(Block.Code(it.joinToString("\n"), lang)) }
        flush()
        return out
    }

    /** Pipe rows to a table. Without a separator row (|---|) they are only text. */
    private fun table(rows: List<String>): List<Block> {
        fun cells(l: String): List<String> {
            var t = l.trimWs()
            if (t.startsWith("|")) t = t.drop(1)
            if (t.endsWith("|") && !t.endsWith("\\|")) t = t.dropLast(1)
            val out = mutableListOf<String>()
            val cur = StringBuilder()
            var esc = false
            for (ch in t) {
                if (esc) { cur.append(ch); esc = false; continue }
                if (ch == '\\') { esc = true; continue }
                if (ch == '|') { out.add(cur.toString().trimWs()); cur.clear() } else cur.append(ch)
            }
            out.add(cur.toString().trimWs())
            return out
        }
        val isSep = { l: String -> cells(l).all { sepRe.containsMatchIn(it) } }
        if (rows.size < 2 || !isSep(rows[1])) return listOf(Block.Para(rows.joinToString("\n")))
        val head = cells(rows[0])
        val align = cells(rows[1]).map { if (it.endsWith(":")) (if (it.startsWith(":")) "c" else "r") else "l" }
        val body = rows.drop(2).map { r ->
            var c = cells(r)
            if (c.size < head.size) c = c + List(head.size - c.size) { "" }
            c.take(head.size)
        }
        return listOf(Block.Table(head, body, align))
    }

    /** Inline marks, with code in the code font on a soft panel and links in the accent. */
    @Composable
    fun inline(s: String, size: Fs = Fs.callout): AnnotatedString {
        val mono = fsMono(smaller(size))
        val code = SpanStyle(fontFamily = mono.fontFamily, fontSize = mono.fontSize, background = C.raised)
        val accent = C.accent
        return remember(s, code, accent) { InlineParser(code, accent).parse(s) }
    }

    fun smaller(s: Fs): Fs = s.smaller
}

/** Bold, italic, strikethrough, code, links and escapes: the inline marks the iPhone's AttributedString reads. */
private class InlineParser(val code: SpanStyle, val accent: Color) {
    fun parse(s: String): AnnotatedString = buildAnnotatedString { render(s) }

    private fun AnnotatedString.Builder.render(s: String) {
        var i = 0
        val n = s.length
        while (i < n) {
            val c = s[i]
            // An escaped mark is only text.
            if (c == '\\' && i + 1 < n && s[i + 1] in PUNCT) { append(s[i + 1]); i += 2; continue }
            if (c == '`') {
                val run = s.drop(i).takeWhile { it == '`' }.length
                val close = closingTicks(s, i + run, run)
                if (close >= 0) {
                    var inner = s.substring(i + run, close)
                    if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && inner.isNotBlank()) inner = inner.substring(1, inner.length - 1)
                    withStyle(code) { append(inner) }
                    i = close + run
                } else { append(s.substring(i, i + run)); i += run }
                continue
            }
            if (c == 'h' && (i == 0 || !s[i - 1].isLetterOrDigit())) {
                val m = BARE.matchAt(s, i)
                if (m != null) {
                    withLink(LinkAnnotation.Url(m.value, TextLinkStyles(SpanStyle(color = accent)))) { append(m.value) }
                    i = m.range.last + 1
                    continue
                }
            }
            if ((s.startsWith("**", i) || s.startsWith("__", i) || s.startsWith("~~", i)) && i + 2 < n && !s[i + 2].isWhitespace()) {
                val d = s.substring(i, i + 2)
                val close = s.indexOf(d, i + 3)
                if (close > i + 2 && !s[close - 1].isWhitespace()) {
                    val style = if (d == "~~") SpanStyle(textDecoration = TextDecoration.LineThrough) else SpanStyle(fontWeight = FontWeight.Bold)
                    withStyle(style) { render(s.substring(i + 2, close)) }
                    i = close + 2
                    continue
                }
            }
            if ((c == '*' || c == '_') && i + 1 < n && !s[i + 1].isWhitespace() && s[i + 1] != c && !(c == '_' && i > 0 && s[i - 1].isLetterOrDigit())) {
                val close = closingSingle(s, i + 1, c)
                if (close > 0) {
                    withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { render(s.substring(i + 1, close)) }
                    i = close + 1
                    continue
                }
            }
            if (c == '[') {
                val link = link(s, i)
                if (link != null) {
                    withLink(LinkAnnotation.Url(link.second, TextLinkStyles(SpanStyle(color = accent)))) { render(link.first) }
                    i = link.third
                    continue
                }
            }
            if (c == '<') {
                val m = AUTO.matchAt(s, i)
                if (m != null) {
                    val url = m.groupValues[1]
                    withLink(LinkAnnotation.Url(url, TextLinkStyles(SpanStyle(color = accent)))) { append(url) }
                    i = m.range.last + 1
                    continue
                }
            }
            append(c)
            i++
        }
    }

    private fun closingTicks(s: String, from: Int, run: Int): Int {
        var j = from
        while (j < s.length) {
            if (s[j] == '`') {
                val r = s.drop(j).takeWhile { it == '`' }.length
                if (r == run) return j
                j += r
            } else j++
        }
        return -1
    }

    private fun closingSingle(s: String, from: Int, c: Char): Int {
        var j = from + 1
        while (j < s.length) {
            if (s[j] == c) {
                val double = (j + 1 < s.length && s[j + 1] == c) || s[j - 1] == c
                if (double) { j += 2; continue }
                if (!s[j - 1].isWhitespace() && !(c == '_' && j + 1 < s.length && s[j + 1].isLetterOrDigit())) return j
            }
            j++
        }
        return -1
    }

    /** [text](url): the text, the url and where it ends. */
    private fun link(s: String, at: Int): Triple<String, String, Int>? {
        var depth = 0
        var j = at
        while (j < s.length) {
            when (s[j]) { '[' -> depth++; ']' -> { depth--; if (depth == 0) break } }
            j++
        }
        if (j >= s.length || j + 1 >= s.length || s[j + 1] != '(') return null
        val text = s.substring(at + 1, j)
        var k = j + 2
        var paren = 1
        while (k < s.length) {
            when (s[k]) { '(' -> paren++; ')' -> { paren--; if (paren == 0) break } }
            k++
        }
        if (k >= s.length) return null
        val url = s.substring(j + 2, k).trim().substringBefore(" \"").trim().removePrefix("<").removeSuffix(">")
        if (url.isEmpty()) return null
        return Triple(text, url, k + 1)
    }

    companion object {
        const val PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"
        val AUTO = Regex("<((?:https?|mailto):[^>\\s]+)>")
        /** A bare web address, like the iPhone and the Mac link: trailing punctuation stays outside. */
        val BARE = Regex("https?://[^\\s<>()\\[\\]`]*[^\\s<>()\\[\\]`.,;:!?'\"*_]")
    }
}

/** Swift's trimmingCharacters(in: .whitespaces): spaces and tabs, not newlines. */
private fun String.trimWs(): String = trim { it == ' ' || it == '\t' || (it.isWhitespace() && it != '\n') }

/** A text style with the iPhone's .lineSpacing(n) added. */
private fun TextStyle.spaced(n: Float): TextStyle = copy(lineHeight = (fontSize.value * 1.2f + n).sp)

/** Agent replies. The reading size: replies read at callout; side notes go smaller. */
@Composable
fun Markdown(text: String, size: Fs = Fs.callout, modifier: Modifier = Modifier) {
    val selecting = LocalSelectionActions.current
    val blocks = remember(text) { Markdown.blocks(text) }

    /** One block of text. Where Ask is on, the selection menu offers Ask (see Modifier.selectionActions). */
    @Composable
    fun words(s: String, style: Fs? = null, bold: Boolean = false, dim: Boolean = false, mod: Modifier = Modifier) {
        val st = style ?: size
        Text(
            Markdown.inline(s, st),
            style = fs(st).copy(fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal).spaced(3f),
            color = if (dim) C.dim else C.text,
            modifier = mod,
        )
    }

    Box(modifier.selectionActions(selecting)) {
        SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (b in blocks) {
                    when (b) {
                        is Markdown.Block.Para -> words(b.text)
                        is Markdown.Block.Heading ->
                            words(b.text, style = if (b.level <= 1) Fs.title3 else if (b.level == 2) Fs.headline else Fs.subheadline, bold = true, mod = Modifier.padding(top = 6.dp))
                        is Markdown.Block.Bullet -> Row(Modifier.padding(start = (b.depth * 18).dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                b.mark, style = fs(size).copy(fontFeatureSettings = "tnum").spaced(3f), color = C.dim,
                                modifier = Modifier.alignByBaseline().widthIn(min = if (b.mark.length > 1) 20.dp else 10.dp),
                            )
                            words(b.text, mod = Modifier.alignByBaseline())
                        }
                        is Markdown.Block.Check -> Row(Modifier.padding(start = (b.depth * 18).dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            val px = fs(size).fontSize.value
                            Icon(
                                sym(if (b.done) "checkmark.square.fill" else "square"), null,
                                Modifier.padding(top = (px * 0.15f).dp).size((px * 1.05f).dp), tint = if (b.done) C.add else C.dim,
                            )
                            words(b.text, dim = b.done)
                        }
                        is Markdown.Block.Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
                            Box(Modifier.width(3.dp).fillMaxHeight().background(C.line, CircleShape))
                            Spacer(Modifier.width(9.dp))
                            words(b.text, dim = true)
                        }
                        is Markdown.Block.Code -> CodeBlock(b.code, b.lang)
                        is Markdown.Block.Table -> TableBlock(b.head, b.rows, b.align, size)
                        Markdown.Block.Rule -> Box(Modifier.padding(vertical = 4.dp).fillMaxWidth().height(1.dp).background(C.line))
                    }
                }
            }
        }
    }
}

/** A markdown table: a real grid that scrolls sideways when it's wider than the screen. */
@Composable
fun TableBlock(head: List<String>, rows: List<List<String>>, align: List<String>, size: Fs = Fs.callout) {
    val st = fs(Markdown.smaller(size)).spaced(2f)
    val line = C.line
    val shape = RoundedCornerShape(10.dp)

    @Composable
    fun cell(s: String, i: Int, header: Boolean) {
        val a = align.getOrNull(i)
        Box(Modifier.background(if (header) C.raised else Color.Transparent).padding(horizontal = 10.dp, vertical = 8.dp)) {
            Text(
                Markdown.inline(s, Markdown.smaller(size)),
                style = st.copy(fontWeight = if (header) FontWeight.SemiBold else FontWeight.Normal),
                color = C.text,
                textAlign = if (a == "r") TextAlign.End else if (a == "c") TextAlign.Center else TextAlign.Start,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }

    // On one screen width when it fits; else it scrolls sideways, long cells wrapping.
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val avail = constraints.maxWidth - with(LocalDensity.current) { 1.dp.roundToPx() } * 2 // the padding around the grid
        val all = listOf(head) + rows
        Box(Modifier.horizontalScroll(rememberScrollState())) {
            Layout(
                modifier = Modifier.padding(1.dp).clip(shape).border(1.dp, line, shape),
                content = {
                    all.forEachIndexed { r, row -> row.forEachIndexed { i, c -> cell(c, i, header = r == 0) } }
                    repeat(rows.size) { Box(Modifier.background(line)) }
                },
            ) { measurables, _ ->
                val cols = head.size
                val cellsM = measurables.take(all.size * cols)
                val rules = measurables.drop(all.size * cols)
                val wrapW = 240.dp.roundToPx() // 220 wide plus the cell's padding
                fun natural(wrap: Boolean): IntArray = IntArray(cols) { c ->
                    all.indices.maxOf { r ->
                        val s = all[r][c]
                        if (wrap && s.length > 28) wrapW else cellsM[r * cols + c].maxIntrinsicWidth(Constraints.Infinity)
                    }
                }
                val plain = natural(false)
                val widths = if (plain.sum() <= avail) {
                    // Fits: the columns share out the rest of the width.
                    val extra = (avail - plain.sum()) / maxOf(cols, 1)
                    IntArray(cols) { plain[it] + extra }
                } else natural(true)
                val total = widths.sum()
                val hairline = 1.dp.roundToPx()
                val heights = IntArray(all.size) { r -> (0 until cols).maxOf { c -> cellsM[r * cols + c].minIntrinsicHeight(widths[c]) } }
                val placed = cellsM.mapIndexed { k, m -> m.measure(Constraints.fixed(widths[k % cols], heights[k / cols])) }
                val rulesP = rules.map { it.measure(Constraints.fixed(total, hairline)) }
                val height = heights.sum() + rulesP.size * hairline
                layout(total, height) {
                    var y = 0
                    for (r in all.indices) {
                        if (r > 0) { rulesP[r - 1].place(0, y); y += hairline }
                        var x = 0
                        for (c in 0 until cols) { placed[r * cols + c].place(x, y); x += widths[c] }
                        y += heights[r]
                    }
                }
            }
        }
    }
}

@Composable
fun CodeBlock(code: String, lang: String = "", maxHeight: Dp? = Dp(360f)) {
    val ctx = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    val runCommand = LocalRunCommand.current
    LaunchedEffect(copied) { if (copied) { delay(1400); copied = false } }
    val shape = RoundedCornerShape(12.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(C.raised.copy(alpha = 0.6f)).border(1.dp, C.line, shape)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Text(lang.ifEmpty { "code" }, style = fsMono(Fs.caption2), color = C.dim)
            Spacer(Modifier.weight(1f))
            if (runCommand != null && Shell.runnable(code, lang)) {
                RunButton(Shell.clean(code))
            }
            AnimatedContent(
                copied,
                transitionSpec = { (fadeIn(tween(180)) + scaleIn(tween(180), 0.7f)) togetherWith fadeOut(tween(120)) },
                label = "copy",
                modifier = Modifier
                    .clickable(remember { MutableInteractionSource() }, null) {
                        copyText(ctx, code)
                        Haptics.success(ctx)
                        copied = true
                    }
                    .semantics { contentDescription = "Copy" },
            ) { done ->
                val px = fs(Fs.caption).fontSize.value
                Icon(sym(if (done) "checkmark" else "doc.on.doc"), null, Modifier.size((px * 1.15f).dp), tint = if (done) C.add else C.dim)
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
        Box((if (maxHeight != null) Modifier.heightIn(max = maxHeight) else Modifier).verticalScroll(rememberScrollState())) {
            HScroll {
                SelectionContainer {
                    Text(code, style = fsMono(Fs.footnote).spaced(3f), color = C.text, modifier = Modifier.padding(12.dp))
                }
            }
        }
    }
}

private fun copyText(ctx: Context, s: String) {
    ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("", s))
}
