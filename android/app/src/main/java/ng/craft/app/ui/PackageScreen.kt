package ng.craft.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import ng.craft.app.data.Api
import ng.craft.app.data.Package

/** The finished package: every piece with its own Copy button, ready to paste into Ads Manager. */
@Composable
fun PackageScreen(api: Api, id: String, onBack: () -> Unit) {
    val context = LocalContext.current
    var pkg by remember { mutableStateOf<Package?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(id) { try { pkg = api.campaignPackage(id) } catch (e: Exception) { error = e.message } }

    Screen("Your campaign package", onBack = onBack, lead = "Copy each piece into your ad account. The full PDF is on the website.") {
        ErrorText(error)
        val p = pkg ?: run { if (error == null) Loading(); return@Screen }
        p.sections.forEach { s ->
            Text(s.title, style = MaterialTheme.typography.titleMedium)
            s.items.forEach { item ->
                Panel {
                    Note(item.label)
                    Text(item.text, style = MaterialTheme.typography.bodyLarge)
                    TextButton(onClick = { copy(context, item.label, item.text) }) { Text("Copy") }
                }
            }
        }
    }
}

private fun copy(context: Context, label: String, text: String) {
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(label, text))
    Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show()
}
