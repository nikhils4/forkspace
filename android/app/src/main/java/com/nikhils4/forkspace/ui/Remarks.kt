package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of Remarks.swift (owner: agent page). STUB: replace the bodies, keep the signatures.

/** Your comment on a line of an agent's change, or on a whole file. Kept on this phone until you send them. */
@kotlinx.serialization.Serializable
data class Remark(val id: String = java.util.UUID.randomUUID().toString(), val file: String, val line: Int?, val removed: Boolean = false, val code: String?, val text: String)

/** Comments waiting to go, per agent. They survive closing the app. */
object Remarks {
    fun init(ctx: android.content.Context) {}
    fun list(agent: String): List<Remark> = emptyList()
    fun add(agent: String, r: Remark) {}
    fun remove(agent: String, id: String) {}
    fun clear(agent: String) {}
    fun message(agent: String): String = ""
}

@Composable fun RemarkCard(remark: Remark, remove: () -> Unit) {}
@Composable fun RemarksBar(agent: String) {}
