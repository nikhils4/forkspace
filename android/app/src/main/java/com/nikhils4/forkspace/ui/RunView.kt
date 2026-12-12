package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of RunView.swift (owner: chat). STUB: replace the bodies, keep the signatures.

data class RunTarget(val cmd: String, val id: String = java.util.UUID.randomUUID().toString())
/** Run this command on the Mac (null: Run is off). */
val LocalRunCommand = androidx.compose.runtime.compositionLocalOf<((String) -> Unit)?> { null }
/** Every run the Mac knows for the open agent. */
val LocalRunLog = androidx.compose.runtime.compositionLocalOf<List<RunLog>> { emptyList() }
/** When the step these buttons sit in started: earlier runs were for an earlier ask. */
val LocalRunSince = androidx.compose.runtime.compositionLocalOf { 0.0 }

object Shell {
    fun runnable(code: String, lang: String): Boolean = false
    fun clean(code: String): String = code
}

@Composable fun RunButton(cmd: String) {}
@Composable fun RunSheet(agent: String, target: RunTarget, onDismiss: () -> Unit) {}
