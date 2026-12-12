package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of Changes.swift (owner: settings). STUB: replace the bodies, keep the signatures.

data class DiffLine(val kind: Char, val text: String, val old: Int? = null, val new: Int? = null)
data class DiffFile(val path: String, val oldPath: String? = null, val status: String = "modified", val binary: Boolean = false, val lines: List<DiffLine> = emptyList(), val add: Int = 0, val del: Int = 0)
data class DiffSet(val files: List<DiffFile>, val agent: String = "", val step: String? = null) {
    companion object { fun parse(text: String): List<DiffFile> = emptyList() }
}

@Composable fun ChangesPage(agent: String, step: String?) { Text("Changes") }
@Composable fun FileDiffPage(diff: DiffSet, index: Int) { Text("File") }
