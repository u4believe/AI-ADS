package ng.craft.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import ng.craft.app.BuildConfig
import ng.craft.app.data.Api
import ng.craft.app.data.Results

/** Each ad's results over the last 30 days, from the owner's connected Meta, TikTok and Google Ads accounts. */
@Composable
fun ResultsScreen(api: Api, onBack: () -> Unit) {
    val context = LocalContext.current
    var r by remember { mutableStateOf<Results?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { try { r = api.results() } catch (e: Exception) { error = e.message } }

    Screen("Ad results", onBack = onBack, lead = "Last 30 days, updated daily. Craft never changes the ads you already have, and any ad it creates for you starts paused.") {
        ErrorText(error)
        val res = r ?: run { if (error == null) Loading(); return@Screen }
        if (res.accounts.isEmpty()) Note("No ad accounts connected yet.")
        res.accounts.forEach { a ->
            Panel {
                Text(a.label, style = MaterialTheme.typography.titleMedium)
                Note(listOfNotNull(a.account_name, if (a.status == "connected") "connected" else a.status.replace('_', ' '), a.last_synced_at?.let { "updated ${it.take(10)}" }).joinToString(" · "))
                if (a.ends_soon) Text("Access ends soon: connect again on the website.", color = CraftColors.Warn)
            }
        }
        Secondary("Connect accounts on the website", onClick = {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.API_BASE.trimEnd('/') + "/connections")))
        })
        if (res.ads.isNotEmpty()) Text("Your ads", style = MaterialTheme.typography.titleMedium)
        res.ads.forEach { ad ->
            val currency = res.accounts.firstOrNull { it.platform == ad.platform }?.currency
            Panel {
                Text(ad.ad_name ?: ad.ad_id, style = MaterialTheme.typography.bodyLarge)
                Note("Spent ${money(ad.spend, currency)} · ${ad.results.toLong()} results · ${money(ad.cost_per_result, currency)} each")
                Note("${ad.impressions} views · ${ad.clicks} clicks")
            }
        }
    }
}
