package com.nikhils4.forkspace.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.nikhils4.forkspace.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.Executors

@Composable
fun PairView(offer: PairOffer?, setOffer: (PairOffer?) -> Unit, locked: Boolean = false, cancel: (() -> Unit)? = null) {
    val link = LocalLink.current
    var scanning by remember { mutableStateOf(false) }
    var pasting by remember { mutableStateOf(false) }
    var pasted by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var job by remember { mutableStateOf<Job?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    /** A link from outside the app asked to pair: nothing happens until you agree. */
    var asking by remember { mutableStateOf<PairOffer?>(null) }
    val scope = rememberCoroutineScope()

    fun go(o: PairOffer) {
        if (busy) return
        busy = true
        error = null
        job = scope.launch {
            try {
                link.pair(o, link.phoneName)
                link.toast = "Paired with ${link.pairing?.shownName ?: o.macName}"
            } catch (_: CancellationException) {
            } catch (e: Exception) {
                if (isActive) error = e.message ?: "Pairing failed. Show a new code on your Mac."
            }
            busy = false
            job = null
        }
    }
    // A code you scanned or pasted here pairs at once. A forkspace:// link asks first, and never behind the lock.
    LaunchedEffect(offer?.secret, locked) {
        val o = offer ?: return@LaunchedEffect
        if (locked) return@LaunchedEffect
        setOffer(null)
        if (o.fromLink) asking = o else go(o)
    }

    // Pairing a second Mac from Settings: no demo, and a way back.
    if (cancel != null) androidx.activity.compose.BackHandler { job?.cancel(); cancel() }
    Column(Modifier.fillMaxSize().background(C.page).systemBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        if (cancel != null) Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
            TextButton(onClick = { job?.cancel(); cancel() }) { Text("Cancel", style = fs(Fs.body), color = C.accent) }
        }
        Spacer(Modifier.weight(1f))
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Icon(sym("point.3.connected.trianglepath.dotted"), null, Modifier.size(52.dp), tint = C.accent)
            Text("Forkspace", style = fs(Fs.largeTitle).copy(fontWeight = FontWeight.Bold), color = C.text)
            Text(
                "Run the agents on your Mac from here. Reply, start new ones, and allow or deny what they ask.",
                style = fs(Fs.body), color = C.secondary, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 24.dp),
            )
        }
        Spacer(Modifier.size(28.dp))
        Column(
            Modifier.padding(horizontal = 20.dp).fillMaxWidth().background(C.raised.copy(alpha = 0.7f), RoundedCornerShape(14.dp)).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Step(1, "On your Mac, open Forkspace.")
            Step(2, "Go to Settings, then Phone, and tap Pair a phone.")
            Step(3, "Scan the code it shows.")
        }
        Spacer(Modifier.weight(1f))
        Column(Modifier.padding(horizontal = 20.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (busy) {
                Column(Modifier.padding(top = 12.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    CircularProgressIndicator(Modifier.size(22.dp), color = C.dim, strokeWidth = 2.dp)
                    Text("Pairing…", style = fs(Fs.body), color = C.secondary)
                }
                TextButton(onClick = { job?.cancel() }) { Text("Cancel", style = fs(Fs.subheadline), color = C.accent) }
            } else {
                Button(
                    onClick = { scanning = true }, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = C.accent, contentColor = Color.White),
                ) {
                    Row(Modifier.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(sym("qrcode.viewfinder"), null, Modifier.size(20.dp))
                        Text("Scan the code", style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold))
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                    TextButton(onClick = { pasting = true }) { Text("Paste a link", style = fs(Fs.subheadline), color = C.accent) }
                    if (cancel == null) TextButton(onClick = { link.startDemo() }) { Text("Try a demo", style = fs(Fs.subheadline), color = C.accent) }
                }
            }
            error?.let { Text(it, style = fs(Fs.footnote), color = C.del, textAlign = TextAlign.Center) }
        }
        Spacer(Modifier.size(28.dp))
        Text(
            "Messages between this phone and your Mac are sealed end to end. The relay between them can't read any of it.",
            style = fs(Fs.caption), color = C.secondary, textAlign = TextAlign.Center,
            modifier = Modifier.padding(horizontal = 32.dp).padding(bottom = 8.dp),
        )
    }

    if (scanning) {
        ScannerSheet(onDismiss = { scanning = false }) { url ->
            scanning = false
            val o = PairOffer.parse(url)
            if (o != null) setOffer(o) else error = "That isn't a Forkspace pairing code."
        }
    }

    val ask = asking
    Confirm(
        show = ask != null && !locked && !busy,
        title = "Pair with ${ask?.macName ?: "Mac"}?",
        message = "A link asked to pair this phone through ${ask?.relayHost ?: ""}. Only pair if you just made this code yourself, in your own Forkspace.",
        buttons = listOf(DialogButton("Pair") { ask?.let { go(it) } }),
        onDismiss = { asking = null },
    )

    val typed = pasted
    Confirm(
        show = pasting,
        title = "Paste the pairing link",
        message = "On your Mac, tap Copy link under the code.",
        buttons = listOf(DialogButton("Pair") {
            val o = PairOffer.parse(typed.trim())
            if (o != null) setOffer(o) else error = "That isn't a Forkspace pairing link."
            pasted = ""
        }),
        onDismiss = { pasting = false; pasted = "" },
        extra = {
            OutlinedTextField(
                value = pasted, onValueChange = { pasted = it }, singleLine = true,
                placeholder = { Text("forkspace://pair?…", style = fs(Fs.body), color = C.dim) },
                textStyle = fs(Fs.body).copy(color = C.text), modifier = Modifier.fillMaxWidth(),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = C.accent, unfocusedBorderColor = C.line, cursorColor = C.accent),
            )
        },
    )
}

@Composable
private fun Step(n: Int, text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(22.dp).background(C.accent.copy(alpha = 0.15f), CircleShape).alignByBaseline(), contentAlignment = Alignment.Center) {
            Text("$n", style = fs(Fs.footnote).copy(fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"), color = C.text)
        }
        Text(text, style = fs(Fs.callout), color = C.text, modifier = Modifier.alignByBaseline())
    }
}

@Composable
private fun ScannerSheet(onDismiss: () -> Unit, found: (String) -> Unit) {
    val ctx = LocalContext.current
    var denied by remember { mutableStateOf<Boolean?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> denied = !ok }
    LaunchedEffect(Unit) {
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) denied = false
        else ask.launch(Manifest.permission.CAMERA)
    }

    Sheet(onDismiss = onDismiss, title = "Scan the code", leading = { BarButton("Cancel", onDismiss) }) {
        Box(Modifier.fillMaxSize().background(if (denied == true) C.page else Color.Black), contentAlignment = Alignment.Center) {
            when (denied) {
                true -> EmptyNote("camera", "No camera access", "Allow the camera in Settings, or use Paste a link instead.", Modifier.wrapContentSize())
                false -> {
                    QRScanner(found, Modifier.fillMaxSize())
                    Box(Modifier.size(240.dp).border(3.dp, Color.White.copy(alpha = 0.9f), RoundedCornerShape(24.dp)))
                }
                null -> {}
            }
        }
    }
}

/** The camera, reading QR codes with ML Kit. Calls `found` once, with the code's text. */
@androidx.annotation.OptIn(ExperimentalGetImage::class)
@Composable
private fun QRScanner(found: (String) -> Unit, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val onFound by rememberUpdatedState(found)
    val view = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }

    DisposableEffect(owner) {
        val scanner = BarcodeScanning.getClient(BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build())
        val work = Executors.newSingleThreadExecutor()
        val main = ContextCompat.getMainExecutor(ctx)
        // Read from the camera thread too. `gone`: the sheet closed, so nothing may start or call back.
        val done = java.util.concurrent.atomic.AtomicBoolean(false)
        val gone = java.util.concurrent.atomic.AtomicBoolean(false)
        var provider: ProcessCameraProvider? = null
        var analysisRef: ImageAnalysis? = null
        val future = ProcessCameraProvider.getInstance(ctx)
        future.addListener({
            if (gone.get()) return@addListener
            val p = runCatching { future.get() }.getOrNull() ?: return@addListener
            provider = p
            val preview = Preview.Builder().build().also { it.surfaceProvider = view.surfaceProvider }
            val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
            analysisRef = analysis
            analysis.setAnalyzer(work) { proxy ->
                val img = proxy.image
                if (img == null || done.get() || gone.get()) { proxy.close(); return@setAnalyzer }
                try {
                    scanner.process(InputImage.fromMediaImage(img, proxy.imageInfo.rotationDegrees))
                        .addOnSuccessListener(main) { codes ->
                            val s = codes.firstNotNullOfOrNull { it.rawValue } ?: return@addOnSuccessListener
                            if (gone.get() || !done.compareAndSet(false, true)) return@addOnSuccessListener
                            Haptics.success(ctx)
                            onFound(s)
                        }
                        .addOnCompleteListener(main) { proxy.close() }
                } catch (_: Exception) {
                    proxy.close() // the scanner closed under us: drop the frame
                }
            }
            runCatching {
                p.unbindAll()
                p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
            }
            // Debug: -fakescan <link> acts as if the camera read that code 3 s after it starts.
            if (com.nikhils4.forkspace.BuildConfig.DEBUG) DebugArgs.arg("-fakescan")?.let { fake ->
                android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ if (!gone.get() && done.compareAndSet(false, true)) { Haptics.success(ctx); onFound(fake) } }, 3000)
            }
        }, main)
        onDispose {
            gone.set(true)
            analysisRef?.clearAnalyzer()
            runCatching { provider?.unbindAll() }
            scanner.close()
            work.shutdown()
        }
    }
    AndroidView({ view }, modifier)
}
