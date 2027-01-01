package ng.craft.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The same drawings as the website (src/web/components/nav-items.tsx). */
private val ICONS = mapOf(
    "Home" to "m3 9.5 9-7 9 7V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
    "Campaigns" to "m3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6",
    "Interview" to "M7 4h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4h6v3H9zM9 12h6M9 16h4",
    "Results" to "M3 3v18h18M8 18v-6M13 18V8M18 18V5",
    "More" to "M5 12h.01M12 12h.01M19 12h.01",
)
private const val WORDMARK = "M27 12C17 7 8 15 10 26C12 35 23 36 30 28C33 24 35 18 39 17C42 16 43 20 40 27C39 29 43 29 47 23C50 18 56 16 58 21C59 25 54 31 49 29C46 28 49 19 55 18C60 17 61 25 65 26C69 27 76 19 80 12C82 8 79 4 75 9C71 15 69 30 70 36C71 39 75 36 77 30C79 23 86 12 91 9C87 18 85 27 89 29C93 31 100 26 106 20M77 20H98"

@Composable
private fun Drawing(path: String, boxWidth: Float, width: Dp, height: Dp, stroke: Float, color: Color, modifier: Modifier = Modifier) {
    val shape = remember(path) { PathParser().parsePathString(path).toPath() }
    Canvas(modifier.size(width, height)) {
        scale(size.width / boxWidth, pivot = Offset.Zero) { drawPath(shape, color, style = Stroke(stroke, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
    }
}

@Composable
fun Wordmark() = Drawing(WORDMARK, 118f, 73.dp, 26.dp, 2.7f, CraftColors.Ink, Modifier.semantics { contentDescription = "Craft" })

/** The five tabs. The open one has a coral bar above it; Campaigns has a dot when a choice is waiting. */
@Composable
fun BottomTabs(current: Route, waiting: Boolean, open: (Route) -> Unit) {
    val tabs = listOf("Home" to Route.Home, "Campaigns" to Route.Campaigns, "Interview" to Route.Interview, "Results" to Route.Results, "More" to Route.More)
    val active = if (current is Route.Campaign || current is Route.Package) Route.Campaigns else current
    Column(Modifier.background(CraftColors.Paper)) {
        HorizontalDivider(color = CraftColors.Line)
        Row(Modifier.fillMaxWidth().navigationBarsPadding().height(64.dp)) {
            tabs.forEach { (label, route) ->
                val on = route == active
                val dot = waiting && route == Route.Campaigns
                Box(
                    Modifier.weight(1f).fillMaxHeight().selectable(selected = on, role = Role.Tab, onClick = { open(route) })
                        .semantics { if (dot) contentDescription = "waiting for you" },
                    contentAlignment = Alignment.Center,
                ) {
                    if (on) Box(Modifier.align(Alignment.TopCenter).size(28.dp, 2.5.dp).background(CraftColors.Brand, RoundedCornerShape(bottomStart = 4.dp, bottomEnd = 4.dp)))
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Box {
                            Drawing(ICONS.getValue(label), 24f, 21.dp, 21.dp, if (label == "More") 3f else 1.7f, if (on) CraftColors.Ink else CraftColors.Muted)
                            if (dot) Box(Modifier.align(Alignment.TopEnd).size(8.dp).background(CraftColors.Brand, RoundedCornerShape(4.dp)))
                        }
                        Text(label, maxLines = 1, style = MaterialTheme.typography.bodySmall, color = if (on) CraftColors.Ink else CraftColors.Muted, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium)
                    }
                }
            }
        }
    }
}
