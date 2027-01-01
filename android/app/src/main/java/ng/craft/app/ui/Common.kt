package ng.craft.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.util.Locale

fun naira(n: Double?): String = if (n == null) "—" else "₦" + NumberFormat.getIntegerInstance(Locale.UK).format(Math.round(n))
fun money(n: Double?, currency: String?): String = when {
    n == null -> "—"
    currency == null || currency == "NGN" -> naira(n)
    else -> "$currency " + String.format(Locale.UK, "%,.2f", n)
}

val FieldShape = RoundedCornerShape(10.dp)

/** A scrolling screen with a title, an optional back link and room for the keyboard. */
@Composable
fun Screen(title: String, onBack: (() -> Unit)? = null, lead: String? = null, kicker: String? = null, logo: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (onBack != null) TextButton(onClick = onBack, contentPadding = PaddingValues(0.dp)) { Text("← Back", color = CraftColors.Muted) }
        if (logo) Wordmark()
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (kicker != null) Text(kicker.uppercase(), style = MaterialTheme.typography.labelSmall, color = CraftColors.Muted)
            Text(title, style = MaterialTheme.typography.headlineSmall)
        }
        if (lead != null) Text(lead, style = MaterialTheme.typography.bodyLarge, color = CraftColors.Muted)
        content()
        Spacer(Modifier.height(24.dp))
    }
}

/** A bordered card. A highlighted one (the owner's choice) gets a dark border. */
@Composable
fun Panel(modifier: Modifier = Modifier, highlighted: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(if (highlighted) 2.dp else 1.dp, if (highlighted) CraftColors.Ink else CraftColors.Line),
        colors = CardDefaults.cardColors(containerColor = CraftColors.Card, contentColor = CraftColors.Ink),
    ) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content) }
}

/** The butter card: the one thing waiting for the owner. Its colours are the same in light and dark. */
@Composable
fun Featured(kicker: String, title: String, body: String, action: String, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(CraftColors.Butter, RoundedCornerShape(18.dp)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(kicker, style = MaterialTheme.typography.labelSmall, color = CraftColors.ButterInk)
        Text(title, style = MaterialTheme.typography.titleLarge, color = CraftColors.ButterInk)
        Text(body, style = MaterialTheme.typography.bodyMedium, color = CraftColors.ButterInk)
        Button(onClick, Modifier.height(44.dp), shape = RoundedCornerShape(12.dp), colors = ButtonDefaults.buttonColors(containerColor = CraftColors.ButterInk, contentColor = Color.White)) { Text(action) }
    }
}

@Composable
fun Tile(label: String, value: String, modifier: Modifier = Modifier, color: Color? = null) {
    Column(modifier.border(1.dp, CraftColors.Line, RoundedCornerShape(18.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = CraftColors.Muted)
        Text(value, style = MaterialTheme.typography.titleMedium, color = color ?: CraftColors.Ink)
    }
}

enum class Tone { Plain, Good, Butter, Bad }

@Composable
fun Pill(text: String, tone: Tone = Tone.Plain) {
    val (bg, fg) = when (tone) {
        Tone.Plain -> CraftColors.Paper to CraftColors.Muted
        Tone.Good -> CraftColors.GoodSoft to CraftColors.Good
        Tone.Butter -> CraftColors.Butter to CraftColors.ButterInk
        Tone.Bad -> CraftColors.BadSoft to CraftColors.Bad
    }
    Text(text, Modifier.background(bg, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 3.dp), style = MaterialTheme.typography.bodySmall, color = fg, fontWeight = FontWeight.Bold)
}

/** Offer, Angles, Hooks, Ads: 0 to 3, or 4 when everything is done. */
fun stepOf(stage: String) = when (stage) { "offers", "offer_approval" -> 0; "angles", "angle_approval" -> 1; "hooks", "critic", "selection" -> 2; "complete" -> 4; else -> 3 }

@Composable
fun Stepper(step: Int) {
    Row(Modifier.fillMaxWidth().background(CraftColors.Paper, RoundedCornerShape(12.dp)).border(1.dp, CraftColors.Line, RoundedCornerShape(12.dp)).padding(4.dp)) {
        listOf("Offer", "Angles", "Hooks", "Ads").forEachIndexed { i, label ->
            Text(
                if (i < step) "✓ $label" else "${i + 1}. $label",
                Modifier.weight(1f).background(if (i == step) CraftColors.Ink else Color.Transparent, RoundedCornerShape(9.dp)).padding(vertical = 7.dp),
                color = if (i == step) CraftColors.OnInk else if (i < step) CraftColors.Ink else CraftColors.Muted,
                style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, maxLines = 1,
            )
        }
    }
}

@Composable
fun Primary(label: String, onClick: () -> Unit, enabled: Boolean = true, busy: Boolean = false, modifier: Modifier = Modifier) {
    Button(onClick = onClick, enabled = enabled && !busy, modifier = modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(12.dp)) {
        if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else Text(label)
    }
}

@Composable
fun Secondary(label: String, onClick: () -> Unit, enabled: Boolean = true, modifier: Modifier = Modifier) {
    OutlinedButton(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(12.dp), border = BorderStroke(1.dp, CraftColors.Line)) { Text(label) }
}

@Composable
fun ErrorText(message: String?) {
    if (message != null) Text(message, color = CraftColors.Bad, style = MaterialTheme.typography.bodyMedium)
}

@Composable
fun Note(text: String) = Text(text, style = MaterialTheme.typography.bodyMedium, color = CraftColors.Muted)

@Composable
fun Loading(text: String = "Loading…") {
    Row(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
        Spacer(Modifier.padding(6.dp))
        Text(text, color = CraftColors.Muted)
    }
}

@Composable
fun Centered(content: @Composable () -> Unit) = Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { content() }
