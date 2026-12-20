package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

// The iPhone's system pieces, drawn once so every screen matches: the navigation bar, sheets,
// grouped lists, confirmation dialogs and menus. Use these instead of raw Material components.

/**
 * A page's top bar, like a NavigationStack bar. `large` draws the tab's big title (Agents, History…);
 * otherwise a centred inline title. `onBack` null hides the back chevron; the default goes back a page.
 */
@Composable
fun PageBar(
    title: String,
    large: Boolean = false,
    onBack: (() -> Unit)? = LocalRouter.current.let { r -> { r.back(); Unit } },
    actions: @Composable RowScope.() -> Unit = {},
    titleContent: (@Composable () -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
) {
    Column(Modifier.fillMaxWidth().background(C.page).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                if (onBack != null && !large) RoundIcon("chevron.left", "Back", onBack) else leading?.invoke()
            }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                if (!large) titleContent?.invoke() ?: Text(title, style = fs(Fs.headline), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
            }
            Row(Modifier.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp), content = actions)
        }
        if (large) Text(title, style = fs(Fs.largeTitle).copy(fontWeight = FontWeight.Bold), color = C.text, modifier = Modifier.padding(start = 20.dp, bottom = 8.dp).semantics { heading() })
    }
}

/** A round icon button on the raised colour, like the iPhone's bar buttons. */
@Composable
fun RoundIcon(icon: String, label: String, onClick: () -> Unit, tint: Color = C.text, enabled: Boolean = true) {
    IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(40.dp).background(C.raised, RoundedCornerShape(50))) {
        Icon(sym(icon), contentDescription = label, tint = if (enabled) tint else C.dim, modifier = Modifier.size(20.dp))
    }
}

/** A pill text button on the raised colour (Cancel, Done, Start). `strong` is the main action. */
@Composable
fun BarButton(text: String, onClick: () -> Unit, enabled: Boolean = true, strong: Boolean = false, color: Color = C.text) {
    TextButton(onClick = onClick, enabled = enabled, modifier = Modifier.background(C.raised, RoundedCornerShape(50))) {
        Text(text, style = fs(Fs.body).copy(fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Normal), color = if (enabled) color else C.dim)
    }
}

/**
 * A sheet, like .sheet with a NavigationStack inside: a bar with an optional leading and trailing
 * button and a title, then the content. Full height unless `half`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(
    onDismiss: () -> Unit,
    title: String = "",
    half: Boolean = false,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = !half)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state, containerColor = C.page, contentColor = C.text, dragHandle = {
        Box(Modifier.padding(top = 8.dp).size(36.dp, 5.dp).background(C.dim.copy(alpha = 0.4f), RoundedCornerShape(50)))
    }) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) { leading?.invoke() }
            Text(title, style = fs(Fs.headline), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) { trailing?.invoke() }
        }
        Column(Modifier.fillMaxWidth(), content = content)
    }
}

/** An inset grouped list section: a small header, rows on the panel colour with hairlines, a footer. */
@Composable
fun ListSection(header: String? = null, footer: String? = null, modifier: Modifier = Modifier, headerContent: (@Composable () -> Unit)? = null, rows: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        if (headerContent != null) Box(Modifier.padding(start = 16.dp, bottom = 6.dp)) { headerContent() }
        else if (header != null) Text(header, style = fs(Fs.footnote), color = C.dim, modifier = Modifier.padding(start = 16.dp, bottom = 6.dp))
        Column(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(12.dp)), content = rows)
        if (footer != null) Text(footer, style = fs(Fs.footnote), color = C.dim, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 6.dp))
    }
}

/** One row in a ListSection, with a hairline under it unless it's the last. */
@Composable
fun ListRow(onClick: (() -> Unit)? = null, last: Boolean = false, modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    Column {
        Row(
            (if (onClick != null) modifier.clickable(onClick = onClick) else modifier).fillMaxWidth().heightIn(min = 46.dp).padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), content = content,
        )
        if (!last) HorizontalDivider(Modifier.padding(start = 16.dp), thickness = 0.5.dp, color = C.line)
    }
}

/** A button in a confirm dialog. */
data class DialogButton(val text: String, val destructive: Boolean = false, val action: () -> Unit)

/**
 * The iPhone's confirmationDialog and alert: a title, a message, buttons, and Cancel.
 * Show it while `show` is true; any button (or Cancel, or tapping outside) calls onDismiss.
 */
@Composable
fun Confirm(show: Boolean, title: String, message: String? = null, buttons: List<DialogButton>, onDismiss: () -> Unit, cancel: String = "Cancel", extra: (@Composable () -> Unit)? = null) {
    if (!show) return
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = C.panel,
        title = { Text(title, style = fs(Fs.headline), color = C.text) },
        text = if (message != null || extra != null) ({
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (message != null) Text(message, style = fs(Fs.subheadline), color = C.secondary)
                extra?.invoke()
            }
        }) else null,
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                for (b in buttons) TextButton(onClick = { onDismiss(); b.action() }) {
                    Text(b.text, style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold), color = if (b.destructive) C.del else C.accent)
                }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(cancel, style = fs(Fs.body), color = C.text) } },
    )
}

/** An item in a Menu: a label with an icon, or a divider (text = ""). Items with children open a submenu. */
/** `stay`: the menu stays open after it's tapped, for lists where you pick several. */
data class MenuItem(val text: String, val icon: String? = null, val destructive: Boolean = false, val enabled: Boolean = true, val children: List<MenuItem>? = null, val stay: Boolean = false, val action: () -> Unit = {})

/** The iPhone's Menu: a button that opens a list of actions. `anchor` draws the button; call `open()` from it. */
@Composable
fun Menu(items: List<MenuItem>, anchor: @Composable (open: () -> Unit) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    var sub by remember { mutableStateOf<MenuItem?>(null) }
    Box {
        anchor { expanded = true }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false; sub = null }, containerColor = C.raised) {
            val list = sub?.children ?: items
            if (sub != null) DropdownMenuItem(text = { Text(sub!!.text, style = fs(Fs.footnote), color = C.dim) }, leadingIcon = { Icon(sym("chevron.left"), null, tint = C.dim) }, onClick = { sub = null })
            for (m in list) {
                if (m.text.isEmpty()) { HorizontalDivider(color = C.line); continue }
                DropdownMenuItem(
                    enabled = m.enabled,
                    text = { Text(m.text, style = fs(Fs.body), color = if (m.destructive) C.del else C.text) },
                    leadingIcon = m.icon?.let { i -> { Icon(sym(i), null, tint = if (m.destructive) C.del else C.text) } },
                    trailingIcon = if (m.children != null) ({ Icon(sym("chevron.right"), null, tint = C.dim) }) else null,
                    onClick = { if (m.children != null) sub = m else if (m.stay) m.action() else { expanded = false; sub = null; m.action() } },
                )
            }
        }
    }
}

@Composable
fun VSpace(h: Int) = Spacer(Modifier.height(h.dp))
