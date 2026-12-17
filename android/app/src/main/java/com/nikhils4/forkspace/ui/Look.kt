package com.nikhils4.forkspace.ui

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.R

// How the app looks, the same as the iPhone's Look.swift: the desktop's themes, its fonts (Geist for
// text, JetBrains Mono for code), a text size and an accent. Kept on this phone. Every colour and
// font in the app comes from here, so changing a setting changes every screen at once.

data class Theme(
    val id: String,
    val label: String,
    val note: String,
    val dark: Boolean,
    /** core, dev or mood, like the desktop's theme studio. */
    val group: String,
    /** Page, panel, raised, border, text, dim text, accent, added, removed, then code: keyword,
     *  string, function, comment. The desktop's palette, value for value. */
    val palette: List<String>,
) {
    companion object {
        val all = listOf(
            Theme("light", "Light", "Clean and bright", false, "core", listOf("#fbfbfa", "#fff", "#f1f1ef", "#e8e8e5", "#17181b", "#62656c", "#3d6fe0", "#17915a", "#e5484d", "#8b3fd9", "#18794e", "#2f5fd0", "#8a8fa3")),
            Theme("dark", "Dark", "Quiet graphite", true, "core", listOf("#0a0a0c", "#17181b", "#202125", "#26282d", "#f3f3f4", "#8a8e96", "#6e9bff", "#3fb67f", "#ff6b6b", "#c792ea", "#a5d6a7", "#82aaff", "#676e95")),
            Theme("frost", "Frost", "Arctic slate, frosted blue", true, "dev", listOf("#242933", "#2e3440", "#3b4252", "rgba(216,222,233, 0.12)", "#eceff4", "#a7b1c2", "#88c0d0", "#a3be8c", "#bf616a", "#81a1c1", "#a3be8c", "#88c0d0", "#616e88")),
            Theme("mocha", "Mocha", "Soft pastels on deep plum", true, "dev", listOf("#181825", "#1e1e2e", "#262637", "rgba(205,214,244, 0.12)", "#cdd6f4", "#a6adc8", "#cba6f7", "#a6e3a1", "#f38ba8", "#cba6f7", "#a6e3a1", "#89b4fa", "#6c7086")),
            Theme("harbor", "Harbor", "Night city blues", true, "dev", listOf("#16161e", "#1a1b26", "#222436", "rgba(169,177,214, 0.12)", "#c0caf5", "#9aa5ce", "#7aa2f7", "#9ece6a", "#f7768e", "#bb9af7", "#9ece6a", "#7aa2f7", "#565f89")),
            Theme("vamp", "Vamp", "Purple and pink, after dark", true, "dev", listOf("#1e1f29", "#282a36", "#313442", "rgba(248,248,242, 0.12)", "#f8f8f2", "#b6b9cc", "#bd93f9", "#50fa7b", "#ff5555", "#ff79c6", "#f1fa8c", "#50fa7b", "#6272a4")),
            Theme("retro", "Retro", "Warm, groovy, easy on the eyes", true, "dev", listOf("#1d2021", "#282828", "#32302f", "rgba(235,219,178, 0.12)", "#ebdbb2", "#bdae93", "#fabd2f", "#b8bb26", "#fb4934", "#fb4934", "#b8bb26", "#fabd2f", "#7c6f64")),
            Theme("ink", "Ink", "True black, high contrast", true, "dev", listOf("#000000", "#0b0b0b", "#161616", "rgba(255,255,255, 0.18)", "#ffffff", "#c8c8c8", "#4da3ff", "#3ddc84", "#ff5c5c", "#ff7ab6", "#7ee787", "#79c0ff", "#8b949e")),
            Theme("solar", "Solar", "Warm beige, calm accents", false, "dev", listOf("#fdf6e3", "#fffbef", "#eee8d5", "rgba(88,110,117, 0.18)", "#073642", "#586e75", "#268bd2", "#859900", "#dc322f", "#859900", "#2aa198", "#268bd2", "#93a1a1")),
            Theme("dawn", "Dawn", "Rosy morning light", false, "dev", listOf("#faf4ed", "#fffaf3", "#f2e9e1", "rgba(87,82,121, 0.16)", "#575279", "#797593", "#d7827e", "#56949f", "#b4637a", "#286983", "#ea9d34", "#d7827e", "#9893a5")),
            Theme("midnight", "Midnight", "Deep blue, aurora glow", true, "mood", listOf("#050916", "#0c1530", "#111c3b", "rgba(120, 160, 255, 0.12)", "#e6edff", "#94a3c7", "#5ee6ff", "#3ee0a1", "#ff6b8b", "#c3a6ff", "#7ee8c4", "#5ee6ff", "#52618a")),
            Theme("neon", "Neon", "Synthwave pink and cyan", true, "mood", listOf("#0d0518", "#1a0b2e", "#22103a", "rgba(255, 79, 216, 0.15)", "#f6e9ff", "#b9a0d6", "#ff4fd8", "#29e7ff", "#ff5470", "#ff4fd8", "#29e7ff", "#c49bff", "#6c5590")),
            Theme("dune", "Dune", "Warm dark, amber light", true, "mood", listOf("#17110a", "#231a10", "#2c2115", "rgba(255, 200, 140, 0.08)", "#f3e6d4", "#b8a48c", "#ffb347", "#9ccf6a", "#f0715a", "#f0822a", "#b5cf6a", "#f3c58a", "#6f5f4c")),
            Theme("paper", "Paper", "Cream paper, red ink", false, "mood", listOf("#f3eee4", "#fbf8f1", "#f1ebdf", "rgba(60, 45, 25, 0.1)", "#1f1b16", "#5f564a", "#d9482b", "#3d8a4f", "#c2302a", "#a3344d", "#3d7a3a", "#2d5fa8", "#a2967f")),
            Theme("glacier", "Glacier", "Cool blue and ice", false, "mood", listOf("#e3edf8", "#f6faff", "#edf3f9", "rgba(20, 50, 90, 0.09)", "#0f1b2b", "#4b5d75", "#1f7ae0", "#0f9d78", "#d6334a", "#7a3fd0", "#0f7a5c", "#1f6ad6", "#8a9ab0")),
            Theme("terminal", "Terminal", "Green on black, all mono", true, "mood", listOf("#010401", "#030a03", "#061206", "rgba(57, 255, 122, 0.22)", "#9dfba6", "#5fd36a", "#39ff7a", "#39ff7a", "#ff5f56", "#39ff7a", "#ffd479", "#b9f7b0", "#3f8a3d")),
        )
        fun of(id: String) = all.firstOrNull { it.id == id } ?: all[0]
    }
}

/** One theme's colours, ready to draw with. */
data class Pal(
    val page: Color, val panel: Color, val raised: Color, val line: Color, val text: Color, val dim: Color,
    val accent: Color, val add: Color, val del: Color, val kw: Color, val str: Color, val fn: Color, val cm: Color,
    val dark: Boolean,
) {
    companion object {
        fun of(t: Theme, accent: String?): Pal {
            val c = t.palette.map(::css)
            return Pal(c[0], c[1], c[2], c[3], c[4], c[5], accent?.let(::css) ?: c[6], c[7], c[8], c[9], c[10], c[11], c[12], t.dark)
        }
    }
}

/** "#rgb", "#rrggbb" or "rgba(r, g, b, a)", as the desktop writes them. */
fun css(s: String): Color {
    val t = s.trim()
    if (t.startsWith("rgba(")) {
        val n = t.removePrefix("rgba(").removeSuffix(")").split(",").mapNotNull { it.trim().toDoubleOrNull() }
        if (n.size != 4) return Color.Gray
        return Color((n[0] / 255).toFloat(), (n[1] / 255).toFloat(), (n[2] / 255).toFloat(), n[3].toFloat())
    }
    var h = t.removePrefix("#")
    if (h.length == 3) h = h.map { "$it$it" }.joinToString("")
    val v = h.toLongOrNull(16) ?: return Color.Gray
    if (h.length != 6) return Color.Gray
    return Color(0xFF000000 or v)
}

enum class TextFont(val label: String) { geist("Geist"), system("Roboto"), mono("Mono everywhere") }
enum class CodeFont(val label: String) { jetbrains("JetBrains Mono"), system("System mono") }

/** The iPhone's text styles, in the same points (as sp here). */
enum class Fs(val pt: Float) {
    largeTitle(34f), title(28f), title2(22f), title3(20f), headline(17f), body(17f), callout(16f),
    subheadline(15f), footnote(13f), caption(12f), caption2(11f);

    /** One step smaller, as Markdown uses for code and table cells. */
    val smaller: Fs get() = when (this) { body -> callout; callout -> subheadline; subheadline -> footnote; footnote -> caption; else -> caption2 }
}

object Look {
    private var prefs: SharedPreferences? = null

    private val st = mutableStateOf(0) // bumps on every change, so screens redraw
    private fun <T> put(k: String, v: T) {
        prefs?.edit()?.apply { when (v) { null -> remove(k); is String -> putString(k, v); is Float -> putFloat(k, v) } }?.apply()
        st.value++
    }

    /** "system" follows the phone between lightTheme and darkTheme. Anything else is one theme. */
    private var _theme by mutableStateOf("system")
    var theme: String get() = _theme; set(v) { _theme = v; put("theme", v) }
    private var _light by mutableStateOf("light")
    var lightTheme: String get() = _light; set(v) { _light = v; put("light", v) }
    private var _dark by mutableStateOf("dark")
    var darkTheme: String get() = _dark; set(v) { _dark = v; put("dark", v) }
    private var _text by mutableStateOf(TextFont.geist)
    var text: TextFont get() = _text; set(v) { _text = v; put("font", v.name) }
    private var _code by mutableStateOf(CodeFont.jetbrains)
    var code: CodeFont get() = _code; set(v) { _code = v; put("code", v.name) }
    /** 0.9, 1, 1.1 or 1.2, like the desktop's size setting. */
    private var _scale by mutableStateOf(1.0)
    var scale: Double get() = _scale; set(v) { _scale = v; put("scale", v.toFloat()) }
    private var _accent by mutableStateOf<String?>(null)
    var accent: String? get() = _accent; set(v) { _accent = v; put("accent", v) }

    val accents: List<Pair<String?, String>> = listOf(null to "Theme", "#3d6fe0" to "Blue", "#e8912a" to "Amber", "#3fb67f" to "Green", "#c26ad8" to "Violet", "#e0605a" to "Coral", "#3aa9c9" to "Teal", "#a1a1aa" to "Graphite")
    val scales: List<Pair<Double, String>> = listOf(0.9 to "Small", 1.0 to "Default", 1.1 to "Large", 1.2 to "Larger")

    fun init(ctx: Context) {
        val p = ctx.getSharedPreferences("look", Context.MODE_PRIVATE)
        prefs = p
        _theme = p.getString("theme", null) ?: "system"
        _light = p.getString("light", null) ?: "light"
        _dark = p.getString("dark", null) ?: "dark"
        _text = runCatching { TextFont.valueOf(p.getString("font", "geist")!!) }.getOrDefault(TextFont.geist)
        _code = runCatching { CodeFont.valueOf(p.getString("code", "jetbrains")!!) }.getOrDefault(CodeFont.jetbrains)
        _scale = p.getFloat("scale", 1f).toDouble()
        _accent = p.getString("accent", null)
    }


    fun pal(systemDark: Boolean): Pal {
        val id = if (theme == "system") (if (systemDark) darkTheme else lightTheme) else theme
        return Pal.of(Theme.of(id), accent)
    }
    fun isTerminal(systemDark: Boolean) = theme == "terminal" || (theme == "system" && systemDark && darkTheme == "terminal")

    private fun family(res: Int) = FontFamily(
        listOf(300, 400, 500, 600, 700).map { w -> Font(res, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w))) },
    )
    val geist by lazy { family(R.font.geist) }
    val jetbrains by lazy { family(R.font.jetbrains_mono) }

    fun style(s: Fs, mono: Boolean, terminal: Boolean): TextStyle {
        val size = s.pt * scale.toFloat()
        val useMono = mono || text == TextFont.mono || terminal
        val weight = if (s == Fs.headline) FontWeight.SemiBold else FontWeight.Normal
        return if (useMono) {
            // Mono as the reading font runs a step smaller than mono in code: its letters are wider.
            val k = if (mono) 0.94f else 0.88f
            TextStyle(fontFamily = if (code == CodeFont.jetbrains) jetbrains else FontFamily.Monospace, fontSize = (size * k).sp, fontWeight = weight)
        } else {
            TextStyle(fontFamily = if (text == TextFont.geist) geist else FontFamily.Default, fontSize = size.sp, fontWeight = weight)
        }
    }
}

val LocalPal = staticCompositionLocalOf { Pal.of(Theme.of("dark"), null) }
val LocalTerminal = staticCompositionLocalOf { false }

/** Colours of the theme in use, like Color.fsPage etc. on the iPhone. */
object C {
    val page: Color @Composable @ReadOnlyComposable get() = LocalPal.current.page
    val panel: Color @Composable @ReadOnlyComposable get() = LocalPal.current.panel
    val raised: Color @Composable @ReadOnlyComposable get() = LocalPal.current.raised
    val line: Color @Composable @ReadOnlyComposable get() = LocalPal.current.line
    val text: Color @Composable @ReadOnlyComposable get() = LocalPal.current.text
    val dim: Color @Composable @ReadOnlyComposable get() = LocalPal.current.dim
    val accent: Color @Composable @ReadOnlyComposable get() = LocalPal.current.accent
    val add: Color @Composable @ReadOnlyComposable get() = LocalPal.current.add
    val del: Color @Composable @ReadOnlyComposable get() = LocalPal.current.del
    /** iOS .secondary: the text colour, softened. */
    val secondary: Color @Composable @ReadOnlyComposable get() = LocalPal.current.text.copy(alpha = 0.6f)
    val tertiary: Color @Composable @ReadOnlyComposable get() = LocalPal.current.text.copy(alpha = 0.35f)
    val amber = Color(0.93f, 0.6f, 0.2f)
    /** A merged pull request, GitHub's purple. */
    val merged = Color(0xFFAF52DE)
    /** A live note's colour, by kind (the same hues as the desktop). */
    @Composable @ReadOnlyComposable
    fun note(kind: String?): Color = when (kind) {
        "concept" -> css("#0e9f8e")
        "decision" -> css("#c27a0e")
        "look" -> css("#c2417f")
        else -> accent
    }
}

/** Text in the app's font and size: fs(Fs.body), like .font(.fs(.body)). */
@Composable @ReadOnlyComposable
fun fs(s: Fs): TextStyle = Look.style(s, mono = false, terminal = LocalTerminal.current)

/** Code in the app's code font, like .font(.fsMono(.footnote)). */
@Composable @ReadOnlyComposable
fun fsMono(s: Fs): TextStyle = Look.style(s, mono = true, terminal = LocalTerminal.current)

/** The look for the whole app: colours, fonts, light or dark. */
@Composable
fun FsLook(content: @Composable () -> Unit) {
    val sys = isSystemInDarkTheme()
    val pal = Look.pal(sys)
    // The clock and the gesture bar follow the app's theme, which can differ from the phone's.
    val view = androidx.compose.ui.platform.LocalView.current
    androidx.compose.runtime.LaunchedEffect(pal.dark) {
        val w = (view.context as? android.app.Activity)?.window ?: return@LaunchedEffect
        androidx.core.view.WindowCompat.getInsetsController(w, view).run { isAppearanceLightStatusBars = !pal.dark; isAppearanceLightNavigationBars = !pal.dark }
    }
    val scheme: ColorScheme = if (pal.dark) darkColorScheme(
        primary = pal.accent, onPrimary = Color.White, background = pal.page, onBackground = pal.text, surface = pal.panel, onSurface = pal.text,
        surfaceVariant = pal.raised, onSurfaceVariant = pal.dim, outline = pal.line, error = pal.del, surfaceContainer = pal.panel,
        surfaceContainerHigh = pal.raised, surfaceContainerHighest = pal.raised, surfaceContainerLow = pal.panel, secondaryContainer = pal.accent.copy(alpha = 0.18f),
        onSecondaryContainer = pal.accent,
    ) else lightColorScheme(
        primary = pal.accent, onPrimary = Color.White, background = pal.page, onBackground = pal.text, surface = pal.panel, onSurface = pal.text,
        surfaceVariant = pal.raised, onSurfaceVariant = pal.dim, outline = pal.line, error = pal.del, surfaceContainer = pal.panel,
        surfaceContainerHigh = pal.raised, surfaceContainerHighest = pal.raised, surfaceContainerLow = pal.panel, secondaryContainer = pal.accent.copy(alpha = 0.18f),
        onSecondaryContainer = pal.accent,
    )
    CompositionLocalProvider(LocalPal provides pal, LocalTerminal provides Look.isTerminal(sys)) {
        MaterialTheme(colorScheme = scheme, typography = MaterialTheme.typography.copy(
            bodyLarge = fs(Fs.body), bodyMedium = fs(Fs.subheadline), bodySmall = fs(Fs.footnote),
            titleLarge = fs(Fs.title3), titleMedium = fs(Fs.headline), titleSmall = fs(Fs.subheadline),
            labelLarge = fs(Fs.subheadline), labelMedium = fs(Fs.footnote), labelSmall = fs(Fs.caption),
        ), content = content)
    }
}
