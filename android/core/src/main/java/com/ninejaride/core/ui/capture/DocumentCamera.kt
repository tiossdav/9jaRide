package com.ninejaride.core.ui.capture

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.theme.C
import com.ninejaride.core.ui.components.Txt
import java.io.File
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

/** What to photograph: where to save it, which guide to draw, and whether to use the front camera (the driver's own face). */
class CaptureRequest(val output: Uri, val frame: CaptureFrame, val front: Boolean = false, val title: String = "")

/**
 * Opens the document camera and says whether a picture was saved at `output`. Used in place of Android's own camera app (TakePicture), so every document is
 * taken on the same screen: a live view with a frame that fits the item, a light where the phone has one, then "Retake" or "Use photo".
 */
class CaptureDocument : ActivityResultContract<CaptureRequest, Boolean>() {
    override fun createIntent(context: Context, input: CaptureRequest): Intent =
        Intent(context, DocumentCameraActivity::class.java)
            .putExtra(DocumentCameraActivity.OUTPUT, input.output.toString())
            .putExtra(DocumentCameraActivity.FRAME, input.frame.name)
            .putExtra(DocumentCameraActivity.FRONT, input.front)
            .putExtra(DocumentCameraActivity.TITLE, input.title)

    override fun parseResult(resultCode: Int, intent: Intent?): Boolean = resultCode == Activity.RESULT_OK
}

class DocumentCameraActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val output = intent.getStringExtra(OUTPUT)?.let(Uri::parse)
        if (output == null) { setResult(Activity.RESULT_CANCELED); finish(); return }
        val frame = runCatching { CaptureFrame.valueOf(intent.getStringExtra(FRAME) ?: "") }.getOrDefault(CaptureFrame.Card)
        val front = intent.getBooleanExtra(FRONT, false)
        val title = intent.getStringExtra(TITLE).orEmpty()
        setContent {
            DocumentCameraScreen(
                frame = frame, front = front, title = title,
                onClose = { setResult(Activity.RESULT_CANCELED); finish() },
                onUse = { shot ->
                    // copy the kept picture to the place the caller asked for, then hand control back
                    val saved = runCatching { contentResolver.openOutputStream(output, "w")?.use { out -> shot.inputStream().use { it.copyTo(out) } } != null }.getOrDefault(false)
                    shot.delete()
                    setResult(if (saved) Activity.RESULT_OK else Activity.RESULT_CANCELED)
                    finish()
                },
            )
        }
    }

    companion object {
        const val OUTPUT = "output"
        const val FRAME = "frame"
        const val FRONT = "front"
        const val TITLE = "title"
    }
}

private suspend fun cameraProvider(ctx: Context): ProcessCameraProvider = suspendCoroutine { cont ->
    val future = ProcessCameraProvider.getInstance(ctx)
    future.addListener({ cont.resume(future.get()) }, ContextCompat.getMainExecutor(ctx))
}

/** The picture as the person saw it: shrunk so it opens fast, and turned the right way up from the photo's own note of how the phone was held. */
private fun previewOf(file: File): Bitmap? = runCatching {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    var sample = 1
    while (bounds.outWidth / sample > 1800 || bounds.outHeight / sample > 1800) sample *= 2
    val bmp = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return@runCatching null
    val turn = when (ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
    }
    if (turn == 0f) bmp else Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, Matrix().apply { postRotate(turn) }, true)
}.getOrNull()

@Composable
fun DocumentCameraScreen(frame: CaptureFrame, front: Boolean, title: String, onClose: () -> Unit, onUse: (File) -> Unit) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    var granted by remember { mutableStateOf(ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it }
    LaunchedEffect(Unit) { if (!granted) ask.launch(Manifest.permission.CAMERA) }

    var shot by remember { mutableStateOf<File?>(null) }
    var still by remember { mutableStateOf<Bitmap?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var camera by remember { mutableStateOf<Camera?>(null) }
    var light by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val imageCapture = remember { ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY).build() }
    val previewView = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }

    // a kept picture is thrown away if the person leaves without using it
    BackHandler { shot?.delete(); onClose() }

    LaunchedEffect(granted, front, still) {
        if (!granted || still != null) return@LaunchedEffect
        try {
            val provider = cameraProvider(ctx)
            val preview = Preview.Builder().build().also { it.surfaceProvider = previewView.surfaceProvider }
            val selector = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
            provider.unbindAll()
            camera = provider.bindToLifecycle(owner, selector, preview, imageCapture)
            light = false
            problem = null
        } catch (e: Exception) {
            problem = "The camera could not be opened. Close it and try again, or choose a photo from your gallery instead."
        }
    }

    fun snap() {
        if (busy) return
        busy = true
        val file = File(ctx.cacheDir, "doc_${System.currentTimeMillis()}.jpg")
        imageCapture.takePicture(ImageCapture.OutputFileOptions.Builder(file).build(), ContextCompat.getMainExecutor(ctx), object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                camera?.cameraControl?.enableTorch(false)
                shot = file; still = previewOf(file); busy = false
            }
            override fun onError(e: ImageCaptureException) { file.delete(); busy = false; problem = "The photo could not be taken. Try again." }
        })
    }

    fun retake() { shot?.delete(); shot = null; still = null }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        when {
            !granted -> NeedsPermission(
                onAllow = { ask.launch(Manifest.permission.CAMERA) },
                onSettings = { ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null))) },
                onClose = onClose,
            )
            still != null -> Review(still!!, onRetake = ::retake, onUse = { shot?.let(onUse) })
            else -> Live(
                previewView = previewView, frame = frame, title = title, problem = problem,
                hasLight = camera?.cameraInfo?.hasFlashUnit() == true, light = light, busy = busy,
                onLight = { light = !light; camera?.cameraControl?.enableTorch(light) },
                onSnap = ::snap, onClose = { onClose() },
            )
        }
    }
}

@Composable
private fun Live(previewView: PreviewView, frame: CaptureFrame, title: String, problem: String?, hasLight: Boolean, light: Boolean, busy: Boolean, onLight: () -> Unit, onSnap: () -> Unit, onClose: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Txt("Cancel", 15f, 600, Color.White, Modifier.clickable(onClick = onClose).padding(vertical = 8.dp, horizontal = 4.dp))
            Txt(title, 15f, 700, Color.White, Modifier.weight(1f), align = TextAlign.Center, maxLines = 2)
            if (hasLight) Txt(if (light) "Light on" else "Light off", 14f, 600, if (light) C.GreenAccent else Color.White,
                Modifier.clickable(onClick = onLight).semantics { contentDescription = if (light) "Turn the light off" else "Turn the light on" }.padding(vertical = 8.dp, horizontal = 4.dp))
            else Box(Modifier.size(1.dp))
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            AndroidView(factory = { previewView }, modifier = Modifier.fillMaxSize())
            FrameGuide(frame)
            if (problem != null) Txt(problem, 14f, 500, Color(0xFFFFB0B0), Modifier.align(Alignment.Center).padding(24.dp), align = TextAlign.Center)
        }
        Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(vertical = 22.dp), contentAlignment = Alignment.Center) {
            Box(
                Modifier.size(76.dp).clip(CircleShape).border(4.dp, Color.White, CircleShape).padding(6.dp).clip(CircleShape).background(if (busy) Color(0xFF9AA79E) else Color.White)
                    .clickable(enabled = !busy && problem == null, onClick = onSnap).semantics { contentDescription = "Take photo" },
            )
        }
    }
}

/** The dimmed surround with the frame cut out of it, and the frame's outline. It takes no taps, so the live picture behind stays usable. */
@Composable
private fun FrameGuide(frame: CaptureFrame) {
    Box(Modifier.fillMaxSize()) {
        Canvas(Modifier.fillMaxSize().graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }) {
            val b = frameBox(frame, size.width, size.height)
            val topLeft = Offset(b.left, b.top)
            val box = Size(b.width, b.height)
            val radius = if (frame.oval) CornerRadius(b.width / 2f, b.height / 2f) else CornerRadius(24f, 24f)
            drawRect(Color.Black.copy(alpha = 0.5f))
            drawRoundRect(Color.Black, topLeft, box, radius, blendMode = BlendMode.Clear)
            drawRoundRect(Color(0xFF01FF07), topLeft, box, radius, style = Stroke(width = 4f))
        }
        Txt(frame.caption, 13f, 600, Color.White, Modifier.align(Alignment.BottomCenter).padding(bottom = 14.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)).padding(horizontal = 14.dp, vertical = 6.dp))
    }
}

@Composable
private fun Review(picture: Bitmap, onRetake: () -> Unit, onUse: () -> Unit) {
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Image(picture.asImageBitmap(), "The photo you took", Modifier.weight(1f).fillMaxWidth(), contentScale = ContentScale.Fit)
        Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 20.dp, vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Btn("Retake", onRetake, Modifier.weight(1f), kind = BtnKind.Dark)
            Btn("Use photo", onUse, Modifier.weight(1f))
        }
    }
}

@Composable
private fun NeedsPermission(onAllow: () -> Unit, onSettings: () -> Unit, onClose: () -> Unit) {
    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Txt("Allow the camera", 20f, 700, Color.White, align = TextAlign.Center)
        Txt("9jaRide needs the camera to photograph your documents. If you chose \"Don't allow\" before, open the settings and allow the camera there.", 14f, 500, Color(0xFFC9D4CC), Modifier.padding(top = 10.dp, bottom = 24.dp), align = TextAlign.Center)
        Btn("Allow the camera", onAllow, Modifier.fillMaxWidth())
        Btn("Open settings", onSettings, Modifier.fillMaxWidth().padding(top = 10.dp), kind = BtnKind.Dark)
        Btn("Cancel", onClose, Modifier.fillMaxWidth().padding(top = 10.dp), kind = BtnKind.Dark)
    }
}
