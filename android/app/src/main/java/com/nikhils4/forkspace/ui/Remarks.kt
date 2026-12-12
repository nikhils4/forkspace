package com.nikhils4.forkspace.ui

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Wire
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer

// Port of Remarks.swift.

/** Your comment on a line of an agent's change, or on a whole file. Kept on this phone until you send them. */
@kotlinx.serialization.Serializable
data class Remark(
    val id: String = java.util.UUID.randomUUID().toString(),
    val file: String,
    /** The line in the new file, or in the old one when the line was removed. Null: the whole file. */
    val line: Int?,
    val removed: Boolean = false,
    /** The line itself, so the agent knows exactly which one even after the file moves on. */
    val code: String?,
    val text: String,
)

/** Comments waiting to go, per agent. They survive closing the app. */
object Remarks {
    private var prefs: SharedPreferences? = null
    private val ser = MapSerializer(String.serializer(), ListSerializer(Remark.serializer()))

    /** Compose state, so every bar and card redraws when a comment comes or goes. */
    var byAgent: Map<String, List<Remark>> by mutableStateOf(emptyMap())
        private set

    fun init(ctx: Context) {
        val p = ctx.getSharedPreferences("remarks", Context.MODE_PRIVATE)
        prefs = p
        byAgent = p.getString("remarks", null)?.let { runCatching { Wire.decodeFromString(ser, it) }.getOrNull() } ?: emptyMap()
    }
    private fun save() { prefs?.edit()?.putString("remarks", Wire.encodeToString(ser, byAgent))?.apply() }

    fun list(agent: String): List<Remark> = byAgent[agent] ?: emptyList()
    fun add(agent: String, r: Remark) { byAgent = byAgent + (agent to (list(agent) + r)); save() }
    fun remove(agent: String, id: String) {
        val l = byAgent[agent] ?: return
        byAgent = byAgent + (agent to l.filter { it.id != id }); save()
    }
    fun clear(agent: String) { byAgent = byAgent - agent; save() }

    /** The comments under one diff line. */
    fun on(agent: String, file: String, line: Int?, removed: Boolean, kind: Char): List<Remark> {
        if (kind == '@' || line == null) return emptyList()
        return list(agent).filter { it.file == file && it.line == line && it.removed == removed }
    }

    /** One message with every comment, file by file, with the line it's about. */
    fun message(agent: String): String {
        val all = list(agent)
        val out = mutableListOf("I left comments on your changes. Deal with each one, then tell me what you did for each.")
        for (file in all.map { it.file }.distinct()) {
            out.add("")
            out.add("`$file`")
            for (r in all.filter { it.file == file }.sortedBy { it.line ?: 0 }) {
                val l = r.line
                if (l != null) {
                    val code = (r.code ?: "").trim(' ', '\t')
                    out.add("- Line $l${if (r.removed) " (removed)" else ""}${if (code.isEmpty()) "" else ", `${code.take(120)}`"}: ${r.text}")
                } else {
                    out.add("- The whole file: ${r.text}")
                }
            }
        }
        return out.joinToString("\n")
    }
}

@Composable
fun RemarkCard(remark: Remark, remove: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .background(C.accent.copy(alpha = 0.1f), RoundedCornerShape(10.dp))
            .border(1.dp, C.accent.copy(alpha = 0.3f), RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(sym("text.bubble.fill"), null, Modifier.padding(top = 2.dp).size(12.dp), tint = C.accent)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (remark.line == null) Text("Whole file", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
            Text(remark.text, style = fs(Fs.footnote), color = C.text)
        }
        Spacer(Modifier.width(4.dp))
        Box(
            Modifier.size(24.dp).clickable(onClick = remove).semantics { contentDescription = "Delete comment" },
            contentAlignment = Alignment.Center,
        ) { Icon(sym("xmark"), null, Modifier.size(10.dp), tint = C.dim) }
    }
}

/** Shown while you have comments waiting: send them all as one message, or drop them. */
@Composable
fun RemarksBar(agent: String) {
    val link = LocalLink.current
    var confirmClear by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    val n = Remarks.list(agent).size
    if (n > 0) {
        Row(
            Modifier.fillMaxWidth()
                .shadow(8.dp)
                .background(C.page)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                Modifier.background(C.accent.copy(alpha = 0.15f), RoundedCornerShape(50))
                    .clickable { confirmClear = true }
                    .padding(horizontal = 14.dp, vertical = 8.dp),
            ) { Text("Clear", style = fs(Fs.subheadline), color = C.accent) }
            Box(
                Modifier.weight(1f)
                    .background(if (sending) C.raised else C.accent, RoundedCornerShape(50))
                    .clickable(enabled = !sending) {
                        // Cleared once the Mac has them: a refusal keeps every comment.
                        sending = true
                        link.reply(agent, Remarks.message(agent), failed = { sending = false }, sent = { sending = false; Remarks.clear(agent) })
                    }
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "Send $n comment${if (n == 1) "" else "s"} to the agent",
                    style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold),
                    color = if (sending) C.dim else androidx.compose.material3.MaterialTheme.colorScheme.onPrimary,
                )
            }
        }
        Confirm(
            show = confirmClear,
            title = "Drop $n comment${if (n == 1) "" else "s"}?",
            buttons = listOf(DialogButton("Drop them", destructive = true) { Remarks.clear(agent) }),
            onDismiss = { confirmClear = false },
        )
    }
}
