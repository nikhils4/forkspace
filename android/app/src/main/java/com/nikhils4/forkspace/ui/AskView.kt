package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of AskView.swift (owner: chat). STUB: replace the bodies, keep the signatures.

data class AskTarget(val step: String, val quote: String, val root: String? = null, val id: String = java.util.UUID.randomUUID().toString())

@Composable fun AskSheet(target: AskTarget, onDismiss: () -> Unit) {}
