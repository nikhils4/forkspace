package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of the Markdown, TableBlock and CodeBlock parts of Theme.swift (owner: chat). STUB: replace, keep the signatures.

@Composable fun Markdown(text: String, size: Fs = Fs.callout, modifier: Modifier = Modifier) { Text(text, style = fs(size)) }
@Composable fun CodeBlock(code: String, lang: String = "", maxHeight: androidx.compose.ui.unit.Dp? = androidx.compose.ui.unit.Dp(360f)) { Text(code, style = fsMono(Fs.footnote)) }
