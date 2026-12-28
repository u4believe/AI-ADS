package ng.craft.app.ui

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.util.Locale

fun naira(n: Double?): String = if (n == null) "—" else "₦" + NumberFormat.getIntegerInstance(Locale.UK).format(Math.round(n))
fun money(n: Double?, currency: String?): String = when {
    n == null -> "—"
    currency == null || currency == "NGN" -> naira(n)
    else -> "$currency " + String.format(Locale.UK, "%,.2f", n)
}

/** A scrolling screen with a title, an optional back link and room for the keyboard. */
@Composable
fun Screen(title: String, onBack: (() -> Unit)? = null, lead: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (onBack != null) TextButton(onClick = onBack, modifier = Modifier.padding(start = 0.dp)) { Text("← Back") }
        Text(title, style = MaterialTheme.typography.headlineSmall)
        if (lead != null) Text(lead, style = MaterialTheme.typography.bodyLarge, color = CraftColors.Muted)
        content()
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
fun Panel(modifier: Modifier = Modifier, highlighted: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = if (highlighted) CraftColors.Raised else CraftColors.Card),
    ) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content) }
}

@Composable
fun Primary(label: String, onClick: () -> Unit, enabled: Boolean = true, busy: Boolean = false, modifier: Modifier = Modifier) {
    Button(onClick = onClick, enabled = enabled && !busy, modifier = modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(26.dp)) {
        if (busy) CircularProgressIndicator(Modifier.height(20.dp), strokeWidth = 2.dp) else Text(label)
    }
}

@Composable
fun Secondary(label: String, onClick: () -> Unit, enabled: Boolean = true, modifier: Modifier = Modifier) {
    OutlinedButton(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth().height(48.dp), shape = RoundedCornerShape(24.dp)) { Text(label) }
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
        CircularProgressIndicator(Modifier.height(22.dp), strokeWidth = 2.dp)
        Spacer(Modifier.padding(6.dp))
        Text(text, color = CraftColors.Muted)
    }
}

@Composable
fun Centered(content: @Composable () -> Unit) = Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { content() }
