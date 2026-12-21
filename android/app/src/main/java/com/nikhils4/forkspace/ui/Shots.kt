package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.Machine
import android.content.ClipData
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import com.nikhils4.forkspace.Link
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.resume

// Screenshots an agent took (or images it read) while working, shown right after the call that
// made them. Same as the iPhone's Shots.swift: fetched once from the Mac, kept on disk and in memory.

object ShotStore {
    /** Decoded screenshots, up to about 48 MB of them. */
    private val mem = object : LruCache<String, Bitmap>(48 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }
    private val safe = Regex("^[A-Za-z0-9_-]{6,24}$")

    fun cached(id: String): Bitmap? = mem.get(id)
    fun file(link: Link, id: String): File? = if (safe.matches(id)) File(link.shotDir, id) else null

    /** A file to share. Android empties the cache when the phone is short on space, so it may need writing again. */
    suspend fun shareable(link: Link, id: String): File? = withContext(Dispatchers.IO) {
        val f = file(link, id) ?: return@withContext null
        if (f.exists()) return@withContext f
        val bmp = mem.get(id) ?: return@withContext null
        runCatching { f.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) } }.getOrNull()?.let { f }
    }

    /** Fetches under way, so a thumbnail and the viewer share one, and scrolling away doesn't waste it. */
    private val scope = MainScope()
    private val going = HashMap<String, Deferred<Pair<Bitmap?, String?>>>()

    /** The screenshot: from memory, then disk, then the Mac. Null and a reason if it can't be had. Call on the main thread. */
    suspend fun load(link: Link, agent: String, id: String): Pair<Bitmap?, String?> {
        mem.get(id)?.let { return it to null }
        return going.getOrPut(id) { scope.async { try { fetch(link, agent, id) } finally { going.remove(id) } } }.await()
    }

    private suspend fun fetch(link: Link, agent: String, id: String): Pair<Bitmap?, String?> {
        val no = "Open it on ${Machine.your}."
        val f = file(link, id) ?: return null to no
        val onDisk = withContext(Dispatchers.IO) { if (f.exists()) BitmapFactory.decodeFile(f.path) else null }
        if (onDisk != null) { mem.put(id, onDisk); return onDisk to null }
        val (bytes, err) = suspendCancellableCoroutine { c -> link.shot(agent, id) { b, e -> if (c.isActive) c.resume(b to e) } }
        if (bytes == null) return null to (err ?: no)
        val bmp = withContext(Dispatchers.IO) {
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.also { _ -> runCatching { f.writeBytes(bytes) }.isSuccess }
        } ?: return null to no
        mem.put(id, bmp)
        return bmp to null
    }
}

private sealed class ShotState {
    data object Loading : ShotState()
    data class Ready(val image: ImageBitmap) : ShotState()
    data class Failed(val why: String) : ShotState()
}

@Composable
private fun rememberShot(link: Link, agent: String, id: String): ShotState {
    val state by produceState<ShotState>(ShotStore.cached(id)?.let { ShotState.Ready(it.asImageBitmap()) } ?: ShotState.Loading, id) {
        if (value is ShotState.Ready) return@produceState
        val (bmp, err) = ShotStore.load(link, agent, id)
        value = if (bmp != null) ShotState.Ready(bmp.asImageBitmap()) else ShotState.Failed(err ?: "Open it on ${Machine.your}.")
    }
    return state
}

/** Screenshots in a row under the call that took them. Tap one to see it full size. */
@Composable
fun ShotStrip(agent: String, ids: List<String>) {
    val link = LocalLink.current
    var open by remember { mutableStateOf<String?>(null) }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (id in ids) {
            val shape = RoundedCornerShape(10.dp)
            Box(
                Modifier.height(150.dp).widthIn(max = 300.dp).clip(shape).background(C.panel).border(1.dp, C.line, shape).clickable { open = id },
                contentAlignment = Alignment.Center,
            ) {
                when (val s = rememberShot(link, agent, id)) {
                    is ShotState.Ready -> Image(s.image, "Screenshot", Modifier.height(150.dp), contentScale = ContentScale.Fit)
                    is ShotState.Loading -> Row(Modifier.padding(24.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(sym("photo"), null, Modifier.size(14.dp), tint = C.tertiary)
                        Text("Screenshot", style = fs(Fs.caption), color = C.tertiary)
                    }
                    is ShotState.Failed -> Text(s.why, style = fs(Fs.caption), color = C.dim, modifier = Modifier.padding(16.dp))
                }
            }
        }
    }
    open?.let { id -> ShotViewer(agent, id) { open = null } }
}

/** One screenshot, full screen: pinch to zoom, drag to look around, double-tap to fit, share. */
@Composable
fun ShotViewer(agent: String, id: String, onClose: () -> Unit) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        var scale by remember { mutableFloatStateOf(1f) }
        var pan by remember { mutableStateOf(Offset.Zero) }
        val zoom = rememberTransformableState { z, p, _ ->
            scale = (scale * z).coerceIn(1f, 6f)
            pan = if (scale == 1f) Offset.Zero else pan + p
        }
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            when (val s = rememberShot(link, agent, id)) {
                is ShotState.Ready -> Image(
                    s.image, "Screenshot",
                    Modifier.fillMaxSize()
                        .pointerInput(Unit) { detectTapGestures(onDoubleTap = { scale = if (scale > 1f) 1f else 2.5f; pan = Offset.Zero }) }
                        .transformable(zoom)
                        .graphicsLayer(scaleX = scale, scaleY = scale, translationX = pan.x, translationY = pan.y),
                    contentScale = ContentScale.Fit,
                )
                is ShotState.Loading -> Spinner(20.dp, Color.White.copy(alpha = 0.7f), Modifier.align(Alignment.Center))
                is ShotState.Failed -> Text(s.why, style = fs(Fs.callout), color = Color.White.copy(alpha = 0.7f), modifier = Modifier.align(Alignment.Center))
            }
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                RoundButton("xmark", "Close", onClose)
                RoundButton("square.and.arrow.up", "Share") {
                    scope.launch {
                        val f = ShotStore.shareable(link, id) ?: return@launch
                        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.shots", f, "screenshot.jpg")
                        val send = Intent(Intent.ACTION_SEND).setType("image/jpeg").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        send.clipData = ClipData.newRawUri("Screenshot", uri)
                        ctx.startActivity(Intent.createChooser(send, "Share screenshot"))
                    }
                }
            }
        }
    }
}

@Composable
private fun RoundButton(icon: String, label: String, onClick: () -> Unit) {
    Box(
        Modifier.size(40.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(sym(icon), label, Modifier.size(18.dp), tint = Color.White) }
}
