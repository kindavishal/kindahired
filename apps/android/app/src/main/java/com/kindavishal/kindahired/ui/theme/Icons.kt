package com.kindavishal.kindahired.ui.theme

import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/**
 * The dashboard's own icons (the PATHS in src/web/ui.ts): a 24 grid, 1.75 stroke, round ends.
 * No emoji, no icon font. Tinted by whatever draws them.
 */
object KhIcons {
    private fun rect(x: Float, y: Float, w: Float, h: Float, r: Float) =
        "M${x + r} ${y}h${w - 2 * r}a$r $r 0 0 1 $r ${r}v${h - 2 * r}a$r $r 0 0 1 -$r ${r}h-${w - 2 * r}a$r $r 0 0 1 -$r -${r}v-${h - 2 * r}a$r $r 0 0 1 $r -${r}z"
    private fun circle(cx: Float, cy: Float, r: Float) = "M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 -${2 * r} 0"
    private fun icon(name: String, vararg d: String, stroke: Float = 1.75f): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
            d.forEach {
                addPath(
                    PathParser().parsePathString(it).toNodes(), fill = null, stroke = SolidColor(Color.Black),
                    strokeLineWidth = stroke, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round,
                )
            }
        }.build()

    val home = icon("home", "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z")
    val briefcase = icon("briefcase", rect(2f, 7f, 20f, 14f, 2f), "M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16")
    val users = icon("users", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", circle(9f, 7f, 4f), "M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75")
    val menu = icon("menu", "M4 6h16M4 12h16M4 18h16")
    val search = icon("search", circle(11f, 11f, 6.5f), "M16 16l4 4")
    val plus = icon("plus", "M12 5v14M5 12h14")
    val back = icon("back", "M19 12H5M11 5l-7 7 7 7")
    val chevron = icon("chevron", "m9 18 6-6-6-6")
    val down = icon("down", "m6 9 6 6 6-6")
    val check = icon("check", "M5 12.5l4.5 4.5L19 7.5")
    val x = icon("x", "M18 6 6 18M6 6l12 12")
    val copy = icon("copy", rect(8f, 8f, 12f, 12f, 2f), "M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3")
    val external = icon("external", "M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5")
    val clock = icon("clock", circle(12f, 12f, 8f), "M12 8v4.5l3 1.5")
    val calendar = icon("calendar", rect(3f, 4f, 18f, 18f, 2f), "M16 2v4M8 2v4M3 10h18")
    val chat = icon("chat", "M21 12a8 8 0 0 1-11.8 7L3 20l1.1-5A8 8 0 1 1 21 12z")
    val send = icon("send", "M22 2 11 13", "M22 2 15 22l-4-9-9-4z")
    val mail = icon("mail", rect(3f, 5f, 18f, 14f, 2f), "m3 7 9 6 9-6")
    val linkedin = icon("linkedin", rect(3f, 3f, 18f, 18f, 3f), "M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7")
    val more = icon("more", circle(5f, 12f, 1f), circle(12f, 12f, 1f), circle(19f, 12f, 1f), stroke = 2.25f)
    val building = icon("building", "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z", "M10 6h4M10 10h4M10 14h4M10 18h4")
    val chart = icon("chart", "M3 3v18h18", "M7 15v2M12 10v7M17 6v11")
    val eye = icon("eye", "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z", circle(12f, 12f, 3f))
    val refresh = icon("refresh", "M20 11a8 8 0 0 0-14.3-4.9L4 8", "M4 4v4h4", "M4 13a8 8 0 0 0 14.3 4.9L20 16", "M20 20v-4h-4")
    val trash = icon("trash", "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6")
    val download = icon("download", "M12 4v11", "M7 10.5l5 5 5-5", "M5 20h14")
    val globe = icon("globe", circle(12f, 12f, 9f), "M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18")
    val bell = icon("bell", "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0")
    val sliders = icon("sliders", "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12", circle(16f, 6f, 2f), circle(10f, 12f, 2f), circle(18f, 18f, 2f))
    val share = icon("share", circle(18f, 5f, 3f), circle(6f, 12f, 3f), circle(18f, 19f, 3f), "m8.6 13.5 6.8 4M15.4 6.5l-6.8 4")
    val file = icon("file", "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z", "M14 3v4h4", "M9 13h6M9 17h4")
    val video = icon("video", rect(2f, 6f, 14f, 12f, 2f), "m16 10 6-3v10l-6-3")
    val pause = icon("pause", "M9 5v14M15 5v14")
    val undo = icon("undo", "M9 14 4 9l5-5", "M4 9h11a5 5 0 0 1 0 10h-3")
    val laptop = icon("laptop", rect(4f, 5f, 16f, 11f, 1f), "M2 19h20")
    val lock = icon("lock", rect(5f, 11f, 14f, 10f, 2f), "M8 11V7a4 4 0 0 1 8 0v4")
    val form = icon("form", rect(4f, 3f, 16f, 18f, 2f), "M8 8h8M8 12h8M8 16h5")
    val timer = icon("timer", "M10 2h4M12 14l3-3", circle(12f, 14f, 8f))

    /** The brand mark (site/brand): a ring and a tick. Drawn with BrandMark for its two colours. */
    const val MARK_RING = "M20.5 9.5A9 9 0 1 1 15 3.5"
    const val MARK_TICK = "M7.5 12.5l3.5 3.5L19.5 6"

    /** The icon for a task, by what it asks of you. */
    fun forTask(kind: String) = when (kind) {
        "reply" -> mail
        "send_note", "send_dm" -> linkedin
        "follow_up" -> chat
        "apply", "deadline" -> external
        "interview" -> calendar
        "decide" -> briefcase
        else -> clock
    }
}
