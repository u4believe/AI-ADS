package ng.craft.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.launch
import ng.craft.app.data.Api
import ng.craft.app.data.CampaignSummary

private val STAGE_LABEL = mapOf(
    "offers" to "Writing offers", "offer_approval" to "Choose an offer", "angles" to "Writing angles", "angle_approval" to "Keep three angles",
    "hooks" to "Writing hooks", "critic" to "Scoring hooks", "selection" to "Star your hooks", "copy_and_briefs" to "Writing ads",
    "tracking_plan" to "Writing tracking plan", "complete" to "Package ready",
)
private val OWNER_TURN = setOf("offer_approval", "angle_approval", "selection")
val CampaignSummary.failed get() = job_status == "failed" && stage != "complete"
val CampaignSummary.needsOwner get() = failed || stage in OWNER_TURN
val CampaignSummary.name get() = goal?.takeIf { it.isNotBlank() } ?: "Campaign"

@Composable
fun CampaignRow(c: CampaignSummary, open: () -> Unit) {
    Column(Modifier.clickable(onClick = open)) {
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(c.name, style = MaterialTheme.typography.titleMedium, maxLines = 2)
                c.created_at?.let { Text("Started ${it.take(10)}", style = MaterialTheme.typography.bodySmall, color = CraftColors.Muted) }
            }
            Pill(if (c.failed) "Needs attention" else STAGE_LABEL[c.stage] ?: c.stage, if (c.failed) Tone.Bad else if (c.stage == "complete") Tone.Good else if (c.needsOwner) Tone.Butter else Tone.Plain)
        }
        HorizontalDivider(color = CraftColors.Line)
    }
}

/** Every campaign, and the place to start a new one once the interview is done. */
@Composable
fun CampaignsScreen(api: Api, go: (Route) -> Unit) {
    val scope = rememberCoroutineScope()
    var campaigns by remember { mutableStateOf<List<CampaignSummary>?>(null) }
    var ready by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var goal by remember { mutableStateOf("") }
    var starting by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }
    LifecycleResumeEffect(Unit) { reload++; onPauseOrDispose { } }
    LaunchedEffect(reload) {
        try { ready = api.me().interview.missing_required.isEmpty(); campaigns = api.campaigns(); error = null } catch (e: Exception) { error = e.message }
    }

    Screen("Campaigns", lead = "Offer, angles, hooks, then ads. You choose at every step.") {
        ErrorText(error)
        val list = campaigns ?: run { if (error == null) Loading(); return@Screen }
        Column { list.forEach { c -> CampaignRow(c) { go(Route.Campaign(c.campaign_id)) } } }
        Panel {
            Text(if (list.isEmpty()) "Start your first campaign" else "Start a new campaign", style = MaterialTheme.typography.titleLarge)
            if (ready) {
                Note("Craft writes three offers first.")
                OutlinedTextField(goal, { goal = it.take(300) }, label = { Text("What should it achieve? (optional)") }, modifier = Modifier.fillMaxWidth(), shape = FieldShape)
                Primary("Write my offers", busy = starting, onClick = {
                    scope.launch {
                        starting = true
                        try { val id = api.startCampaign(goal); goal = ""; go(Route.Campaign(id)) } catch (e: Exception) { error = e.message } finally { starting = false }
                    }
                })
            } else {
                Note("Finish the interview first, so Craft knows what you sell and what you can afford.")
                Primary("Continue the interview", onClick = { go(Route.Interview) })
            }
        }
    }
}
