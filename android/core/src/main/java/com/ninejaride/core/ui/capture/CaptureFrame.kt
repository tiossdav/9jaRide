package com.ninejaride.core.ui.capture

/** The guide drawn over the live camera: a card (licence, LASDRI), a sheet of paper (insurance), a face, or the whole car. Only a guide: the photo is the whole picture. */
enum class CaptureFrame(val aspect: Float, val maxWidth: Float, val maxHeight: Float, val caption: String, val oval: Boolean = false) {
    Card(1.586f, 0.86f, 0.80f, "Fit the card inside the frame"),
    Page(0.72f, 0.80f, 0.86f, "Fit the page inside the frame"),
    Face(0.75f, 0.74f, 0.74f, "Keep your face inside the oval", oval = true),
    Car(16f / 9f, 0.92f, 0.70f, "Fit the car and its plate in the frame"),
}

/** Where a frame sits in the picture area, in pixels from its top-left corner. */
data class FrameBox(val left: Float, val top: Float, val width: Float, val height: Float)

/** The biggest box of the frame's shape that fits its share of an area, centred. */
fun frameBox(frame: CaptureFrame, areaWidth: Float, areaHeight: Float): FrameBox {
    var w = areaWidth * frame.maxWidth
    var h = w / frame.aspect
    if (h > areaHeight * frame.maxHeight) {
        h = areaHeight * frame.maxHeight
        w = h * frame.aspect
    }
    return FrameBox((areaWidth - w) / 2f, (areaHeight - h) / 2f, w, h)
}
