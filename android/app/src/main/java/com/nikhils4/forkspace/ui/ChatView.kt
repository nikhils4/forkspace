package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of ChatView.swift (owner: chat). STUB: replace the bodies, keep the signatures.

/** What a step's ⋯ menu can do beyond copying: branch from it, or turn a reply into to-dos. */
data class StepActions(val branch: (Step, Boolean) -> Unit, val todos: (List<String>) -> Unit)
val LocalStepActions = androidx.compose.runtime.compositionLocalOf<StepActions?> { null }

@Composable fun ChatList(id: String, detail: Detail?, onAsk: ((AskTarget) -> Unit)?, onQuote: ((String) -> Unit)?, modifier: Modifier = Modifier) { Text("Chat") }
@Composable fun EditView(edit: Edit) { Text(edit.new) }
@Composable fun PlanView(items: List<PlanItem>) {}
@Composable fun YouBubble(text: String) { Text(text) }
