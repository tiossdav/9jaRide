package com.ninejaride.core.ui.components

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import androidx.core.content.FileProvider
import androidx.core.content.res.ResourcesCompat
import com.ninejaride.core.R
import com.ninejaride.core.format.naira
import java.io.File
import java.io.FileOutputStream

/**
 * The receipt as a file the rider can send: a picture (PNG) or an A4 page (PDF), drawn from the same layout: Trip details, Journey, Fare details, Payment method. It shows
 * only what the rider needs and never the driver's name, number or plate. Everything is drawn in "units" of a 400-unit-wide receipt, scaled to the size asked for.
 */
object ReceiptFile {
    private const val W = 400f
    private val GREEN = Color.parseColor("#0F5A14")
    private val INK = Color.parseColor("#16231A")
    private val MUTED = Color.parseColor("#5C675F")
    private val RULE = Color.parseColor("#E6E3DA")
    private val TINT = Color.parseColor("#EEF4EC")

    /** Draws the receipt at [left],[top], [width] wide, and returns how tall it came out. A first call with a throwaway canvas measures it. */
    private fun draw(ctx: Context, canvas: Canvas, d: TripReceiptData, logo: Bitmap?, left: Float, top: Float, width: Float): Float {
        val k = width / W
        val base = ResourcesCompat.getFont(ctx, R.font.plus_jakarta_sans) ?: Typeface.SANS_SERIF
        // the font is variable: each piece of text asks for its own stroke weight (500 text, 700 labels, 800 prices)
        fun paint(size: Float, color: Int, weight: Int = 500, spacing: Float = 0f) = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = size * k; this.color = color; typeface = base; fontVariationSettings = "'wght' $weight"; letterSpacing = spacing }
        val right = left + width
        var y = top

        fun text(s: String, x: Float, baseline: Float, p: TextPaint, alignRight: Boolean = false, center: Boolean = false) {
            val w = p.measureText(s)
            canvas.drawText(s, if (alignRight) x - w else if (center) x - w / 2 else x, baseline, p)
        }
        /** A paragraph that wraps inside [maxWidth]; returns its height. */
        fun para(s: String, x: Float, yy: Float, maxWidth: Float, p: TextPaint, alignRight: Boolean = false): Float {
            val layout = StaticLayout.Builder.obtain(s, 0, s.length, p, maxWidth.toInt()).setAlignment(if (alignRight) Layout.Alignment.ALIGN_OPPOSITE else Layout.Alignment.ALIGN_NORMAL).build()
            canvas.save(); canvas.translate(x, yy); layout.draw(canvas); canvas.restore()
            return layout.height.toFloat()
        }
        fun rule() { y += 14 * k; canvas.drawRect(left, y, right, y + 1f.coerceAtLeast(k * 0.8f), Paint().apply { color = RULE }); y += 14 * k }
        fun heading(s: String) { text(s, left, y + 9 * k, paint(10.5f, GREEN, 700, 0.08f)); y += 24 * k }

        // header: what this is, and the trip number
        text("RIDE RECEIPT", left, y + 11 * k, paint(11f, INK, 700, 0.14f))
        text("Trip ${d.reference}", right, y + 11 * k, paint(11f, MUTED, 700), alignRight = true)
        y += 14 * k
        rule()

        // the amount, centred at the top, with the status and the day under it
        val mid0 = left + width / 2
        text("Total paid", mid0, y + 10 * k, paint(11f, MUTED), center = true)
        text(naira(d.totalKobo), mid0, y + 44 * k, paint(30f, GREEN, 800), center = true)
        text("COMPLETED", mid0, y + 64 * k, paint(11f, GREEN, 700, 0.06f), center = true)
        text(listOf(d.dateText, d.timeText).filter { it.isNotBlank() }.joinToString(" · "), mid0, y + 80 * k, paint(11f, MUTED), center = true)
        y += 84 * k
        rule()

        // trip details
        heading("TRIP DETAILS")
        val cell = (width - 20 * k) / 2
        fun detail(label: String, value: String, x: Float, yy: Float) { text(label, x, yy + 9 * k, paint(11f, MUTED)); text(value, x, yy + 25 * k, paint(12.5f, INK, 700)) }
        detail("Ride type", d.rideType ?: "Ride", left, y); detail("Distance", d.distance, left + cell + 20 * k, y); y += 38 * k
        detail("Duration", d.duration, left, y); detail("Trip No.", d.reference, left + cell + 20 * k, y); y += 34 * k
        rule()

        // journey: where it began and where it ended
        heading("JOURNEY")
        val dotX = left + 6 * k
        val textX = left + 26 * k
        val textW = width - 26 * k - 60 * k
        val startY = y
        val h1 = para(d.pickup, textX, y, textW, paint(12.5f, INK, 700))
        val l1 = y + h1 + 2 * k
        text("Pickup point", textX, l1 + 10 * k, paint(11f, MUTED))
        y = l1 + 34 * k
        val endY = y
        val h2 = para(d.dropoff, textX, y, textW, paint(12.5f, INK, 700))
        text(d.timeText, right, y + 11 * k, paint(11f, MUTED), alignRight = true)
        text("Drop-off point", textX, y + h2 + 12 * k, paint(11f, MUTED))
        canvas.drawCircle(dotX, startY + 8 * k, 5.5f * k, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2f * k; color = GREEN })
        canvas.drawRect(dotX - 5 * k, endY + 3 * k, dotX + 5 * k, endY + 13 * k, Paint().apply { color = INK })
        canvas.drawLine(dotX, startY + 18 * k, dotX, endY, Paint().apply { color = Color.parseColor("#BDB7A4"); strokeWidth = 1.5f * k; pathEffect = DashPathEffect(floatArrayOf(3 * k, 3 * k), 0f) })
        y = endY + h2 + 26 * k
        rule()

        // fare, line by line as charged
        heading("FARE DETAILS")
        for (l in d.lines) {
            val label = para(l.label, left, y, width - 90 * k, paint(12f, if (l.negative) GREEN else MUTED))
            text((if (l.negative) "−" else "") + naira(l.amountKobo), right, y + 11 * k, paint(12.5f, if (l.negative) GREEN else INK, 800), alignRight = true)
            y += label + 7 * k
        }
        y += 2 * k
        canvas.drawRect(left, y, right, y + 1f.coerceAtLeast(k * 0.8f), Paint().apply { color = RULE })
        y += 14 * k
        text("Total paid", left, y + 10 * k, paint(13.5f, INK, 700))
        text(naira(d.totalKobo), right, y + 10 * k, paint(15f, INK, 800), alignRight = true)
        y += 30 * k

        // how it was paid
        val boxH = 50 * k
        canvas.drawRoundRect(RectF(left, y, right, y + boxH), 14 * k, 14 * k, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = TINT })
        text("PAYMENT METHOD", left + 14 * k, y + 19 * k, paint(10f, MUTED, 700, 0.08f))
        text(d.paymentMethod, left + 14 * k, y + 38 * k, paint(12.5f, INK, 700))
        text(if (d.paid) "Paid in full" else d.paymentStatus, right - 14 * k, y + 30 * k, paint(11f, if (d.paid) GREEN else MUTED, 700), alignRight = true)
        y += boxH + 22 * k

        // the logo, then thanks and where to get help
        canvas.drawRect(left, y, right, y + 1f.coerceAtLeast(k * 0.8f), Paint().apply { color = RULE })
        y += 18 * k
        val mid = left + width / 2
        val logoH = 26 * k
        if (logo != null) {
            val lw = logoH * logo.width / logo.height
            canvas.drawBitmap(logo, null, RectF(mid - lw / 2, y, mid + lw / 2, y + logoH), Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
        } else text("9jaRide Pro", mid, y + 18 * k, paint(15f, GREEN, 700), center = true)
        y += logoH + 16 * k
        text("Thank you for riding with 9jaRide Pro.", mid, y + 10 * k, paint(10.5f, MUTED), center = true)
        text("For help with this trip, contact support in the app.", mid, y + 25 * k, paint(10.5f, MUTED), center = true)
        if (d.supportEmail.isNotBlank()) text(d.supportEmail, mid, y + 40 * k, paint(10.5f, MUTED), center = true)
        y += 50 * k
        return y - top
    }

    private fun heightFor(ctx: Context, d: TripReceiptData, logo: Bitmap?, width: Float): Float {
        val scratch = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
        return draw(ctx, Canvas(scratch), d, logo, 0f, 0f, width)
    }

    private fun dir(ctx: Context) = File(ctx.cacheDir, "receipts").apply { mkdirs() }
    private fun safe(ref: String) = ref.filter { it.isLetterOrDigit() || it == '-' }.ifBlank { "trip" }

    /** A picture, 1080 px wide, on white. */
    fun picture(ctx: Context, d: TripReceiptData, logo: Bitmap?): File {
        val pad = 60f
        val width = 1080f - 2 * pad
        val h = heightFor(ctx, d, logo, width)
        val bmp = Bitmap.createBitmap(1080, (h + 2 * pad).toInt(), Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp); c.drawColor(Color.WHITE)
        draw(ctx, c, d, logo, pad, pad, width)
        val f = File(dir(ctx), "9jaRide-receipt-${safe(d.reference)}.png")
        FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        return f
    }

    /** An A4 page (595 x 842 points). */
    fun pdf(ctx: Context, d: TripReceiptData, logo: Bitmap?): File {
        // A4 wide, and at least A4 tall: the receipt is 400 wide, centred, and a long one makes the page taller instead of being cut off
        val width = 400f
        val h = heightFor(ctx, d, logo, width)
        val doc = PdfDocument()
        val page = doc.startPage(PdfDocument.PageInfo.Builder(595, maxOf(842, (h + 56f + 40f).toInt()), 1).create())
        page.canvas.drawColor(Color.WHITE)
        draw(ctx, page.canvas, d, logo, (595f - width) / 2, 56f, width)
        doc.finishPage(page)
        val f = File(dir(ctx), "9jaRide-receipt-${safe(d.reference)}.pdf")
        FileOutputStream(f).use { doc.writeTo(it) }
        doc.close()
        return f
    }

    /** Opens the phone's own share sheet with the file. The file is served by this app's FileProvider (authority: the app id plus ".files"). */
    fun share(ctx: Context, file: File, mime: String, subject: String) {
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_SUBJECT, subject).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        runCatching { ctx.startActivity(Intent.createChooser(send, "Share receipt").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
    }
}
