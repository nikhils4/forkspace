package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of Explain.swift (owner: settings). STUB: replace the bodies, keep the signatures.

data class ExplainTarget(val scope: String, val file: String? = null, val step: String? = null) { val id: String get() = "$scope|${file ?: ""}|${step ?: ""}" }

@Composable fun ExplainSheet(agent: String, target: ExplainTarget, onDismiss: () -> Unit) {}
