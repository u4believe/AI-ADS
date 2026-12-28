package ng.craft.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** The web app's colours (src/app/globals.css), so both feel like one product. */
object CraftColors {
    val Ink = Color(0xFFF4F4F5)
    val Muted = Color(0xFFA1A1AA)
    val Line = Color(0xFF27272A)
    val Paper = Color(0xFF131315)
    val Card = Color(0xFF18181B)
    val Raised = Color(0xFF27272A)
    val Brand = Color(0xFFEC4899)
    val Sun = Color(0xFFFB923C)
    val Good = Color(0xFF34D399)
    val Warn = Color(0xFFFBBF24)
    val Bad = Color(0xFFF87171)
}

@Composable
fun CraftTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = CraftColors.Brand, onPrimary = Color.White,
            secondary = CraftColors.Sun, onSecondary = Color.Black,
            background = CraftColors.Paper, onBackground = CraftColors.Ink,
            surface = CraftColors.Card, onSurface = CraftColors.Ink,
            surfaceVariant = CraftColors.Raised, onSurfaceVariant = CraftColors.Muted,
            outline = CraftColors.Line, error = CraftColors.Bad,
        ),
        typography = Typography(
            headlineSmall = TextStyle(fontSize = 24.sp, fontWeight = FontWeight.Bold, lineHeight = 30.sp),
            titleMedium = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.SemiBold, lineHeight = 23.sp),
            bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 23.sp),
            bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp),
        ),
        content = content,
    )
}
