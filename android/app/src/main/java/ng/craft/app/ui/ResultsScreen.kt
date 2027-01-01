package ng.craft.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import ng.craft.app.data.Api
import ng.craft.app.data.Results

/** Each ad's results over the last 30 days, from the owner's connected Meta, TikTok and Google Ads accounts. */
@Composable
fun ResultsScreen(api: Api) {
    val context = LocalContext.current
    var r by remember { mutableStateOf<Results?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { try { r = api.results() } catch (e: Exception) { error = e.message } }

    Screen("Results", lead = "Last 30 days, updated daily. Craft never changes the ads you already have, and any ad it creates for you starts paused.") {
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
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(webUrl("/connections"))))
        })
        // Each account on its own: currencies differ, and so does what counts as a result.
        res.accounts.forEach { a ->
            val ads = res.ads.filter { it.platform == a.platform }
            if (ads.isEmpty()) return@forEach
            val spend = ads.sumOf { it.spend }
            val got = ads.sumOf { it.results }
            Text("${a.label} ads", style = MaterialTheme.typography.titleLarge)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Tile("Spent", money(spend, a.currency), Modifier.weight(1f))
                Tile("Cost per result", money(if (got >= 1) spend / got else null, a.currency), Modifier.weight(1f))
            }
            ads.forEach { ad ->
                Panel {
                    Text(ad.ad_name ?: "Ad ${ad.ad_id}", style = MaterialTheme.typography.titleMedium)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Spent" to money(ad.spend, a.currency), "Results" to "${ad.results.toLong()}", "Per result" to money(ad.cost_per_result, a.currency)).forEach { (k, v) ->
                            Column(Modifier.weight(1f)) { Text(k, style = MaterialTheme.typography.bodySmall, color = CraftColors.Muted); Text(v, style = MaterialTheme.typography.labelLarge) }
                        }
                    }
                    Note("${ad.impressions} views · ${ad.clicks} clicks")
                }
            }
        }
    }
}
