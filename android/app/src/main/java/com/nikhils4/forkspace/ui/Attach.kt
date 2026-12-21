package com.nikhils4.forkspace.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.util.UUID

/**
 * Photos and files waiting to go with a message. Each one goes up to the Mac as soon as you pick
 * it, so Send only has to name them.
 */
class Tray {
    data class Item(
        val id: String = UUID.randomUUID().toString(),
        val name: String,
        val thumb: ImageBitmap? = null,
        val sent: Attachment? = null,
        val error: String? = null,
    )
    val items = mutableStateListOf<Item>()
    val uploading: Boolean get() = items.any { it.sent == null && it.error == null }
    val ready: List<Attachment> get() = items.mapNotNull { it.sent }
    val isEmpty: Boolean get() = items.isEmpty()
    fun clear() { items.clear() }
    fun remove(id: String) { items.removeAll { it.id == id } }
    /** Put back files that already went up (a send the Mac turned down). */
    fun restore(files: List<Attachment>) { items.addAll(files.map { Item(name = it.name, sent = it) }) }

    companion object {
        /** The relay takes 2 MB a message. The file is base64 inside a sealed message that is base64 again
         *  (about 1.78 times the size), so each file stays under 1 MB. */
        const val limit = 1_000_000
    }

    fun add(data: ByteArray, name: String, thumb: ImageBitmap?, link: Link) {
        val item = Item(name = name, thumb = thumb)
        if (data.size > limit) {
            items.add(item.copy(error = "Too big for the phone. Send it from ${Machine.your}."))
            return
        }
        items.add(item)
        val id = item.id
        link.attach(data, name) { att, err ->
            val i = items.indexOfFirst { it.id == id }
            if (i < 0) return@attach
            items[i] = if (att != null) items[i].copy(sent = att) else items[i].copy(error = err ?: "Didn't upload.")
        }
    }

    /** A file too big to even read here. */
    internal fun tooBig(name: String) { items.add(Item(name = name, error = "Too big for the phone. Send it from ${Machine.your}.")) }

    /** A photo, made small enough to send: at most 2000 px on its long side, JPEG, under the limit. */
    fun addPhoto(image: Bitmap, link: Link) {
        val (small, data) = shrink(image)
        val n = items.size + 1
        add(data, "photo-$n.jpg", small.asImageBitmap(), link)
    }
}

/** Smaller sides until it fits: most screenshots fit at 2000 px. */
private fun shrink(image: Bitmap): Pair<Bitmap, ByteArray> {
    var small = image
    var data = ByteArray(0)
    for (edge in listOf(2000.0, 1500.0, 1100.0)) {
        val side = maxOf(image.width, image.height).toDouble()
        val k = minOf(1.0, edge / maxOf(side, 1.0))
        small = if (k < 1) Bitmap.createScaledBitmap(image, maxOf(1, (image.width * k).toInt()), maxOf(1, (image.height * k).toInt()), true) else image
        var q = 80
        data = jpeg(small, q)
        while (data.size > Tray.limit && q > 40) {
            q -= 15
            data = jpeg(small, q)
        }
        if (data.size <= Tray.limit) break
    }
    return small to data
}

private fun jpeg(b: Bitmap, q: Int): ByteArray = ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, q, it) }.toByteArray()

/** An image, read at about `edge` px on its long side so a big photo doesn't fill the memory. */
private fun decode(data: ByteArray, edge: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= edge) sample *= 2
    return BitmapFactory.decodeByteArray(data, 0, data.size, BitmapFactory.Options().apply { inSampleSize = sample })
}

private fun nameOf(ctx: Context, uri: Uri): Pair<String, Long?> {
    var name: String? = null
    var size: Long? = null
    runCatching {
        ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { name = c.getString(it) }
                c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 && !c.isNull(it) }?.let { size = c.getLong(it) }
            }
        }
    }
    return (name ?: uri.lastPathSegment ?: "file") to size
}

private fun read(ctx: Context, uri: Uri): ByteArray? = runCatching { ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()

/** The paperclip: photos or a file. */
@Composable
fun AttachButton(tray: Tray) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(5)) { list ->
        for (u in list) scope.launch {
            val img = withContext(Dispatchers.IO) { read(ctx, u)?.let { decode(it, 2000) } }
            if (img != null) {
                val (small, data) = withContext(Dispatchers.Default) { shrink(img) }
                tray.add(data, "photo-${tray.items.size + 1}.jpg", small.asImageBitmap(), link)
            }
        }
    }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { urls ->
        for (u in urls) scope.launch {
            val (name, size) = nameOf(ctx, u)
            val type = ctx.contentResolver.getType(u) ?: ""
            // Anything other than a photo that's far over the limit isn't worth reading.
            if (size != null && size > Tray.limit * 4L && !type.startsWith("image/")) { tray.tooBig(name); return@launch }
            val d = withContext(Dispatchers.IO) { read(ctx, u) } ?: return@launch
            if (d.size > Tray.limit) {
                val img = withContext(Dispatchers.Default) { decode(d, 2000) }
                if (img != null) {
                    val (small, data) = withContext(Dispatchers.Default) { shrink(img) }
                    tray.add(data, "photo-${tray.items.size + 1}.jpg", small.asImageBitmap(), link)
                    return@launch
                }
            }
            val thumb = withContext(Dispatchers.Default) { decode(d, 120) }
            tray.add(d, name, thumb?.asImageBitmap(), link)
        }
    }

    Menu(
        listOf(
            MenuItem("Photos", "photo.on.rectangle") { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            MenuItem("Files", "folder") { files.launch(arrayOf("*/*")) },
        ),
    ) { open ->
        Box(
            Modifier.size(44.dp).clip(CircleShape).clickable(onClick = open).semantics { contentDescription = "Attach" },
            contentAlignment = Alignment.Center,
        ) { Icon(sym("paperclip"), null, Modifier.size(20.dp), tint = C.dim) }
    }
}

/** What's attached, above the box: a thumbnail or the file name, with a cross to take it off. */
@Composable
fun TrayRow(tray: Tray) {
    if (tray.isEmpty) return
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 2.dp, vertical = 1.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (it in tray.items) {
            val shape = RoundedCornerShape(12.dp)
            Row(
                Modifier.background(C.panel, shape).border(1.dp, if (it.error != null) C.del.copy(alpha = 0.5f) else C.line, shape)
                    .padding(start = 6.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val t = it.thumb
                if (t != null) {
                    Image(t, null, Modifier.size(28.dp).clip(RoundedCornerShape(6.dp)), contentScale = ContentScale.Crop)
                } else {
                    Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) { Icon(sym("doc"), null, Modifier.size(18.dp), tint = C.dim) }
                }
                Column(Modifier.widthIn(max = 140.dp)) {
                    Text(it.name, style = fs(Fs.caption), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val e = it.error
                    if (e != null) Text(e, style = fs(Fs.caption2), color = C.del, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    else if (it.sent == null) Text("Sending…", style = fs(Fs.caption2), color = C.dim)
                }
                val id = it.id
                Box(
                    Modifier.size(22.dp).clickable { tray.remove(id) }.semantics { contentDescription = "Remove ${it.name}" },
                    contentAlignment = Alignment.Center,
                ) { Icon(sym("xmark.circle.fill"), null, Modifier.size(18.dp), tint = C.dim) }
            }
        }
    }
}
