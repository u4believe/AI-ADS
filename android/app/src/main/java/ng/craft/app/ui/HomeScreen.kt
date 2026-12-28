package ng.craft.app.ui

import androidx.compose.foundation.clickable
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
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.launch
import ng.craft.app.data.Api
import ng.craft.app.data.CampaignSummary
import ng.craft.app.data.Me

private val STAGE_LABEL = mapOf(
    "offers" to "Writing offers", "offer_approval" to "Choose an offer", "angles" to "Writing angles", "angle_approval" to "Keep three angles",
    "hooks" to "Writing hooks", "critic" to "Scoring hooks", "selection" to "Star your hooks", "copy_and_briefs" to "Writing ads",
    "tracking_plan" to "Writing tracking plan", "complete" to "Package ready",
)

@Composable
fun HomeScreen(api: Api, go: (Route) -> Unit) {
    val scope = rememberCoroutineScope()
    var me by remember { mutableStateOf<Me?>(null) }
    var campaigns by remember { mutableStateOf<List<CampaignSummary>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var goal by remember { mutableStateOf("") }
    var starting by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }

    LifecycleResumeEffect(Unit) { reload++; onPauseOrDispose { } }
    LaunchedEffect(reload) {
        try { me = api.me(); campaigns = api.campaigns(); error = null } catch (e: Exception) { error = e.message }
    }

    val m = me
    Screen(title = if (m == null) "Craft" else m.business.name) {
        ErrorText(error)
        if (m == null) { if (error == null) Loading(); return@Screen }

        val left = m.interview.missing_required.size
        Panel(highlighted = left > 0) {
            Text("Your business", style = MaterialTheme.typography.titleMedium)
            Note(if (left > 0) "$left question${if (left == 1) "" else "s"} left before Craft can write your campaign." else "Your answers are in. You can change them any time.")
            if (left > 0) Primary("Answer the questions", onClick = { go(Route.Interview) }) else Secondary("See or change your answers", onClick = { go(Route.Interview) })
        }

        if (left == 0) Panel {
            Text("Start a campaign", style = MaterialTheme.typography.titleMedium)
            Note("Craft writes three offers first. You choose at every step.")
            OutlinedTextField(goal, { goal = it.take(300) }, label = { Text("What should it achieve? (optional)") }, modifier = Modifier.fillMaxWidth())
            Primary("Start", busy = starting, onClick = {
                scope.launch {
                    starting = true
                    try { val id = api.startCampaign(goal); goal = ""; go(Route.Campaign(id)) } catch (e: Exception) { error = e.message } finally { starting = false }
                }
            })
        }

        if (campaigns.isNotEmpty()) {
            Text("Your campaigns", style = MaterialTheme.typography.titleMedium)
            campaigns.forEach { c ->
                Panel(Modifier.clickable { go(Route.Campaign(c.campaign_id)) }) {
                    Text(c.goal?.takeIf { it.isNotBlank() } ?: "Campaign ${c.campaign_id.takeLast(6)}", style = MaterialTheme.typography.bodyLarge)
                    Note((if (c.job_status == "failed" && c.stage != "complete") "Needs you: a step failed" else STAGE_LABEL[c.stage] ?: c.stage) + (c.created_at?.let { " · ${it.take(10)}" } ?: ""))
                }
            }
        }

        Secondary("Ad results", onClick = { go(Route.Results) })
        Secondary("Sign out", onClick = { scope.launch { api.signOut() } })
    }
}
