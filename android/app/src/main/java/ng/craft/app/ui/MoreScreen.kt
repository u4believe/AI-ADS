package ng.craft.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import ng.craft.app.BuildConfig
import ng.craft.app.data.Api
import ng.craft.app.data.Me

private val ON_THE_WEBSITE = listOf(
    "/campaigns" to "Pictures and videos", "/connections" to "Connected accounts", "/ad-account" to "Set up Meta ads",
    "/websites" to "Website ads", "/publish-guide" to "Publish guide", "/settings" to "Settings and plan",
)

/** The account, signing out, and the parts of Craft that are on the website for now. */
@Composable
fun MoreScreen(api: Api) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var me by remember { mutableStateOf<Me?>(null) }
    LaunchedEffect(Unit) { runCatching { me = api.me() } }
    Screen("Account and tools") {
        me?.let { m ->
            Panel {
                Text(m.business.name, style = MaterialTheme.typography.titleMedium)
                m.user.email?.let { Note(it) }
                if (!m.plan.plans_enabled) Pill("Free while testing", Tone.Butter) else m.plan.name?.let { Pill(it, Tone.Plain) }
            }
        }
        Text("ON THE WEBSITE", style = MaterialTheme.typography.labelSmall, color = CraftColors.Muted)
        Column {
            ON_THE_WEBSITE.forEach { (path, label) ->
                Row(Modifier.fillMaxWidth().clickable { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(webUrl(path)))) }.padding(vertical = 16.dp)) {
                    Text(label, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                    Text("↗", color = CraftColors.Muted)
                }
                HorizontalDivider(color = CraftColors.Line)
            }
        }
        Secondary("Sign out", onClick = { scope.launch { api.signOut() } })
    }
}

fun webUrl(path: String) = BuildConfig.WEB_BASE.trimEnd('/') + path
