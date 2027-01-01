package ng.craft.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import java.util.Calendar
import java.util.TimeZone
import ng.craft.app.data.Api
import ng.craft.app.data.CampaignSummary
import ng.craft.app.data.Margin
import ng.craft.app.data.Me
import ng.craft.app.data.Results

private fun greeting(): String = when (Calendar.getInstance(TimeZone.getTimeZone("Africa/Lagos")).get(Calendar.HOUR_OF_DAY)) { in 0..11 -> "Good morning"; in 12..16 -> "Good afternoon"; else -> "Good evening" }

@Composable
fun HomeScreen(api: Api, go: (Route) -> Unit, onWaiting: (Boolean) -> Unit) {
    var me by remember { mutableStateOf<Me?>(null) }
    var campaigns by remember { mutableStateOf<List<CampaignSummary>>(emptyList()) }
    var margin by remember { mutableStateOf<Margin?>(null) }
    var results by remember { mutableStateOf<Results?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LifecycleResumeEffect(Unit) { reload++; onPauseOrDispose { } }
    LaunchedEffect(reload) {
        try {
            val m = api.me(); campaigns = api.campaigns(); me = m; error = null
            onWaiting(campaigns.any { it.needsOwner })
            // Extras: Home is still useful without them.
            if (m.interview.missing_required.isEmpty()) runCatching { margin = api.margin() }
            runCatching { results = api.results() }
        } catch (e: Exception) { error = e.message }
    }

    val m = me
    Screen(title = if (m == null) "Craft" else greeting(), kicker = m?.business?.name, logo = true) {
        ErrorText(error)
        if (m == null) { if (error == null) Loading(); return@Screen }
        val left = m.interview.missing_required.size
        val active = campaigns.firstOrNull { it.stage != "complete" }
        val waiting = campaigns.firstOrNull { it.needsOwner }
        // Naira accounts only: spend in different currencies cannot be added together.
        val naira = results?.accounts?.filter { it.currency == "NGN" }?.map { it.platform }?.toSet().orEmpty()
        val spend = if (naira.isEmpty()) null else results!!.ads.filter { it.platform in naira }.sumOf { it.spend }

        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Tile("You keep per sale", naira(margin?.margin_ngn), Modifier.weight(1f), margin?.let { if (it.margin_ngn > 0) CraftColors.Good else CraftColors.Bad })
                Tile("Ad spend, 30 days", naira(spend), Modifier.weight(1f))
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Tile("Campaign step", active?.let { "${minOf(stepOf(it.stage) + 1, 4)} of 4" } ?: "—", Modifier.weight(1f))
                Tile("Margin", margin?.let { if (it.margin_ngn <= 0) "Loss" else if (it.warning != null) "Tight" else "Healthy" } ?: "—", Modifier.weight(1f))
            }
        }

        when {
            left > 0 -> Featured("START HERE", "Tell Craft about your business", "$left question${if (left == 1) "" else "s"} left before your first campaign.", "Continue the interview") { go(Route.Interview) }
            waiting != null -> Featured(if (waiting.failed) "NEEDS YOUR ATTENTION" else "NEEDS YOUR APPROVAL",
                when { waiting.failed -> "A step could not be finished"; waiting.stage == "offer_approval" -> "Pick one of three offers"; waiting.stage == "angle_approval" -> "Keep three of five angles"; else -> "Star the hooks you like" },
                "${waiting.name}. Craft drafts the options, but only you can approve one.", if (waiting.failed) "Open campaign" else "Choose now") { go(Route.Campaign(waiting.campaign_id)) }
            campaigns.isEmpty() -> Featured("YOU'RE READY", "Start your first campaign", "Craft writes three offers first. You choose at every step.", "Start") { go(Route.Campaigns) }
        }

        if (active != null) Panel {
            Text(active.name, style = MaterialTheme.typography.titleMedium)
            Stepper(stepOf(active.stage))
        }
        if (campaigns.isNotEmpty()) {
            Text("Your campaigns", style = MaterialTheme.typography.titleMedium)
            Column { campaigns.take(3).forEach { c -> CampaignRow(c) { go(Route.Campaign(c.campaign_id)) } } }
            if (campaigns.size > 3) Secondary("See all ${campaigns.size}", onClick = { go(Route.Campaigns) })
        }
        Note("Craft never moves your ad money. You pay Meta, TikTok and Google directly.")
    }
}
