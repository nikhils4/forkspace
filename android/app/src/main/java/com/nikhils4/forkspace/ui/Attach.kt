package com.nikhils4.forkspace.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.nikhils4.forkspace.*

// Port of Attach.swift (owner: chat). STUB: replace the bodies, keep the signatures.

/** Photos and files waiting to go with the next message. */
class Tray {
    val ready: List<Attachment> get() = emptyList()
    val uploading: Boolean get() = false
    val isEmpty: Boolean get() = true
    fun clear() {}
    fun restore(files: List<Attachment>) {}
}

@Composable fun AttachButton(tray: Tray) {}
@Composable fun TrayRow(tray: Tray) {}
