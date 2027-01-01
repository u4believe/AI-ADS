package ng.craft.app.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import ng.craft.app.R

/** The web app's colours (src/app/globals.css), light or dark with the phone's own setting, so both feel like one product. */
object CraftColors {
    @Composable @ReadOnlyComposable
    private fun pick(light: Long, dark: Long) = Color(if (isSystemInDarkTheme()) dark else light)

    val Page @Composable @ReadOnlyComposable get() = pick(0xFFFFFFFF, 0xFF111111)
    val Paper @Composable @ReadOnlyComposable get() = pick(0xFFF8F8F7, 0xFF181818)
    val Card @Composable @ReadOnlyComposable get() = pick(0xFFFFFFFF, 0xFF1C1C1C)
    val Ink @Composable @ReadOnlyComposable get() = pick(0xFF0A0A0A, 0xFFF5F5F4)
    val OnInk @Composable @ReadOnlyComposable get() = pick(0xFFFFFFFF, 0xFF111111)
    val Muted @Composable @ReadOnlyComposable get() = pick(0xFF646B78, 0xFFA3A8B2)
    val Line @Composable @ReadOnlyComposable get() = pick(0xFFE8E8E6, 0xFF2C2C2C)
    val LineStrong @Composable @ReadOnlyComposable get() = pick(0xFFCFCFCB, 0xFF454545)
    val Good @Composable @ReadOnlyComposable get() = pick(0xFF1F7355, 0xFF6BC9A2)
    val GoodSoft @Composable @ReadOnlyComposable get() = pick(0xFFEAF5F0, 0xFF16291F)
    val Warn @Composable @ReadOnlyComposable get() = pick(0xFF7A5600, 0xFFFFE380)
    val Bad @Composable @ReadOnlyComposable get() = pick(0xFFB83A2D, 0xFFF0968B)
    val BadSoft @Composable @ReadOnlyComposable get() = pick(0xFFFBECEA, 0xFF331B18)
    val Brand = Color(0xFFF47A6D)
    val Butter = Color(0xFFFFE380)
    val ButterInk = Color(0xFF2A2100)
}

@OptIn(ExperimentalTextApi::class)
private fun variable(res: Int, vararg weights: Int) = FontFamily(weights.map { Font(res, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it))) })
val Serif = variable(R.font.newsreader, 500)
private val Sans = variable(R.font.plus_jakarta_sans, 400, 500, 600, 700)

@Composable
fun CraftTheme(content: @Composable () -> Unit) {
    val base = TextStyle(fontFamily = Sans)
    MaterialTheme(
        colorScheme = lightColorScheme(
            primary = CraftColors.Ink, onPrimary = CraftColors.OnInk,
            secondary = CraftColors.Brand, onSecondary = CraftColors.ButterInk,
            background = CraftColors.Page, onBackground = CraftColors.Ink,
            surface = CraftColors.Page, onSurface = CraftColors.Ink,
            surfaceVariant = CraftColors.Paper, onSurfaceVariant = CraftColors.Muted,
            outline = CraftColors.LineStrong, outlineVariant = CraftColors.Line, error = CraftColors.Bad,
        ),
        typography = Typography(
            headlineLarge = TextStyle(fontFamily = Serif, fontSize = 38.sp, fontWeight = FontWeight.Medium, lineHeight = 42.sp, letterSpacing = (-0.02).em),
            headlineSmall = TextStyle(fontFamily = Serif, fontSize = 28.sp, fontWeight = FontWeight.Medium, lineHeight = 32.sp, letterSpacing = (-0.02).em),
            titleLarge = TextStyle(fontFamily = Serif, fontSize = 22.sp, fontWeight = FontWeight.Medium, lineHeight = 27.sp, letterSpacing = (-0.01).em),
            titleMedium = base.copy(fontSize = 16.sp, fontWeight = FontWeight.Bold, lineHeight = 22.sp),
            bodyLarge = base.copy(fontSize = 16.sp, lineHeight = 23.sp),
            bodyMedium = base.copy(fontSize = 14.sp, lineHeight = 20.sp),
            bodySmall = base.copy(fontSize = 12.sp, lineHeight = 16.sp),
            labelLarge = base.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
            labelSmall = base.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.08.em),
        ),
        content = content,
    )
}
