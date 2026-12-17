package com.nikhils4.forkspace.ui

import android.util.Log
import android.view.inputmethod.InputConnection
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.BuildConfig
import kotlinx.coroutines.delay

/**
 * The words in a message box. Sending puts a brand new text field in the box: voice typing or a
 * spelling fix that finishes late writes to the old one, which is gone. Each field may only write
 * while it is the one on screen, so nothing can reach the new one until you tap it.
 */
@Stable
class ComposerState(first: String = "") {
    internal var value by mutableStateOf(TextFieldValue(first, TextRange(first.length)))
    /** Counts the fields this box has had. */
    internal var turn by mutableIntStateOf(0)
    internal var asked by mutableIntStateOf(0)
    var focused by mutableStateOf(false)
        internal set
    val text: String get() = value.text

    /** New words from outside: a saved draft, a quote, a message to edit. */
    fun put(t: String) { value = TextFieldValue(t, TextRange(t.length)) }
    /** Sent: a new, empty field, and the keyboard goes. */
    fun clear() {
        turn++
        value = TextFieldValue("")
    }
    fun focus() { asked++ }
    internal fun typed(from: Int, v: TextFieldValue) { if (from == turn) value = v }
}

/** A message box, with its placeholder shown while it's empty. `pad` is inside the part you can tap. */
@Composable
fun ComposerField(
    state: ComposerState,
    placeholder: String,
    modifier: Modifier = Modifier,
    style: Fs = Fs.body,
    minLines: Int = 1,
    maxLines: Int = 6,
    pad: PaddingValues = PaddingValues(0.dp),
) {
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(state.turn) {
        if (state.turn > 0) { focusManager.clearFocus(); keyboard?.hide() }
    }
    LaunchedEffect(state.asked) {
        if (state.asked == 0) return@LaunchedEffect
        withFrameNanos {}
        runCatching { focus.requestFocus() }
    }
    ComposerTest.Wrap(state) {
        val turn = state.turn
        key(turn) {
            BasicTextField(
                value = state.value,
                onValueChange = { state.typed(turn, it) },
                textStyle = fs(style).copy(color = C.text),
                cursorBrush = SolidColor(C.accent),
                minLines = minLines, maxLines = maxLines,
                modifier = modifier
                    .focusRequester(focus)
                    .onFocusChanged { if (turn == state.turn) state.focused = it.isFocused }
                    .semantics { contentDescription = placeholder },
                decorationBox = { inner ->
                    Box(Modifier.padding(pad)) {
                        if (state.text.isEmpty()) Text(placeholder, style = fs(style), color = C.dim, maxLines = 1, modifier = Modifier.clearAndSetSemantics {})
                        inner()
                    }
                },
            )
        }
    }
}

/**
 * Debug: `-typesend some_words` types into the box through the keyboard's own line, sends, then writes
 * the words again on that old line the way voice typing does when it finishes late. The box must stay
 * empty. Results are in the log under FSTEST. `-typehold` stops before sending.
 */
object ComposerTest {
    /** What the send button of the box on screen does. */
    var send: (() -> Unit)? = null
    private var ran = false

    @OptIn(ExperimentalComposeUiApi::class)
    @Composable
    internal fun Wrap(state: ComposerState, content: @Composable () -> Unit) {
        if (!BuildConfig.DEBUG || !DebugArgs.has("-typesend")) { content(); return }
        val line = remember { arrayOfNulls<InputConnection>(1) }
        InterceptPlatformTextInput({ request, next ->
            next.startInputMethod(PlatformTextInputMethodRequest { out -> request.createInputConnection(out).also { line[0] = it } })
        }, content)
        LaunchedEffect(Unit) {
            if (ran) return@LaunchedEffect
            ran = true
            val words = DebugArgs.arg("-typesend")?.replace('_', ' ') ?: return@LaunchedEffect
            fun say(what: String) { Log.i("FSTEST", "$what=[${state.text}]") }
            delay(1500)
            state.focus()
            delay(1200)
            val old = line[0]
            old?.setComposingText(words, 1)
            delay(200)
            say("typed")
            if (DebugArgs.has("-typehold")) return@LaunchedEffect
            send?.invoke()
            say("sent")
            for (wait in listOf(0L, 50, 250, 700, 2000, 5000)) {
                delay(wait)
                old?.setComposingText(words, 1)
                old?.commitText(words, 1)
                old?.finishComposingText()
                delay(30)
                say("late$wait focused=${state.focused} new=${line[0] !== old} text")
            }
            state.focus()
            delay(1200)
            line[0]?.commitText(words, 1)
            delay(200)
            say("again")
        }
    }

    /** The box on screen says how it sends. */
    @Composable
    fun Sends(f: () -> Unit) { if (BuildConfig.DEBUG) SideEffect { send = f } }
}
