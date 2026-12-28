package ng.craft.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Checkbox
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import ng.craft.app.data.Api
import ng.craft.app.data.Campaign

/**
 * One campaign, step by step. While Craft writes, the screen checks now and then; with notifications set up it checks
 * rarely (every 20 seconds) and reloads the moment the "ready" notification arrives, which saves the phone's data and
 * Craft's servers. When it is the owner's turn, it shows the choice to make.
 */
@Composable
fun CampaignScreen(api: Api, id: String, campaignChanged: SharedFlow<String>, pushOn: Boolean, onBack: () -> Unit, openPackage: () -> Unit) {
    val scope = rememberCoroutineScope()
    var c by remember { mutableStateOf<Campaign?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        try { c = api.campaign(id); error = null } catch (e: Exception) { error = e.message }
    }
    LaunchedEffect(c?.owner_action, reload) { if (c?.owner_action == "wait") { delay(if (pushOn) 20_000 else 8_000); reload++ } }
    LaunchedEffect(id) { campaignChanged.collect { changed -> if (changed == id) reload++ } }

    fun act(block: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        try { block(); reload++ } catch (e: Exception) { error = e.message } finally { busy = false }
    }

    val cur = c ?: return Screen("Campaign", onBack = onBack) { ErrorText(error); if (error == null) Loading() }
    Screen(cur.step_label, onBack = onBack, lead = cur.goal?.takeIf { it.isNotBlank() }) {
        ErrorText(error)
        when (cur.owner_action) {
            "wait" -> Panel {
                Loading("Craft is working on this…")
                Note("This usually takes under a minute. You can leave this screen: you'll get a notification when it's ready.")
            }
            "retry" -> Panel {
                Text("This step could not be finished", style = MaterialTheme.typography.titleMedium)
                Note(cur.job?.message ?: "Something went wrong. You can try again.")
                Primary("Try again", busy = busy, onClick = { act { api.retry(id, cur.job!!.stage) } })
            }
            "done" -> {
                Note("Your offer, angles, starred hooks, ads and tracking plan are ready to copy into your ad accounts.")
                Primary("Open your package", onClick = openPackage)
            }
            else -> when (cur.stage) {
                "offer_approval" -> {
                    Note(cur.next_step)
                    cur.offers.forEach { o ->
                        Panel {
                            Text(o.title, style = MaterialTheme.typography.titleMedium)
                            Text(o.what_customer_gets)
                            Note("Customer pays ${naira(o.price_ngn)} · you keep ${naira(o.margin_ngn)} per sale · most to pay for one customer: ${naira(o.max_cost_per_customer_ngn)}")
                            o.warning?.let { Text(it, color = CraftColors.Warn, style = MaterialTheme.typography.bodyMedium) }
                            Primary("Choose this offer", busy = busy, onClick = { act { api.chooseOffer(id, o.id) } })
                        }
                    }
                }
                "angle_approval" -> {
                    var kept by remember(cur.campaign_id) { mutableStateOf(setOf<String>()) }
                    Note("Keep the three angles you like best. ${kept.size} of 3 chosen.")
                    cur.angles.forEach { a ->
                        val on = a.id in kept
                        Panel(Modifier.clickable { kept = if (on) kept - a.id else if (kept.size < 3) kept + a.id else kept }, highlighted = on) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(checked = on, onCheckedChange = { kept = if (on) kept - a.id else if (kept.size < 3) kept + a.id else kept })
                                Text(a.title, style = MaterialTheme.typography.titleMedium)
                            }
                            Text(a.description)
                            a.who_it_is_for?.let { Note("For: $it") }
                            a.objection_answered?.let { Note("Answers: $it") }
                        }
                    }
                    Primary("Keep these three", busy = busy, enabled = kept.size == 3, onClick = { act { api.keepAngles(id, kept.toList()) } })
                }
                "selection" -> {
                    var starred by remember(cur.campaign_id) { mutableStateOf(cur.hooks.filter { it.selected }.map { it.id }.toSet()) }
                    Note("Star the opening lines you'd like in your ads. ${starred.size} starred.")
                    cur.hooks.forEach { h ->
                        val on = h.id in starred
                        Panel(highlighted = on) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(h.text, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                                IconToggleButton(checked = on, onCheckedChange = { now ->
                                    starred = if (now) starred + h.id else starred - h.id
                                    scope.launch { try { api.starHook(id, h.id, now) } catch (e: Exception) { error = e.message; starred = if (now) starred - h.id else starred + h.id } }
                                }) { Text(if (on) "★" else "☆", color = if (on) CraftColors.Sun else CraftColors.Muted, style = MaterialTheme.typography.headlineSmall) }
                            }
                            Note(listOfNotNull(h.platform, h.language_style, h.score?.let { "score ${it.toInt()}" }).joinToString(" · "))
                        }
                    }
                    Primary("Write my ads", busy = busy, enabled = starred.isNotEmpty(), onClick = { act { api.writeAds(id) } })
                }
                else -> Note(cur.next_step)
            }
        }
    }
}
