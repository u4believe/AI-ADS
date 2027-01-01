package ng.craft.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import ng.craft.app.data.Api
import ng.craft.app.data.Interview
import ng.craft.app.data.Question

/**
 * The business interview, one question per screen, as on the website: Save and continue, or Skip. Once the
 * required questions are answered, Craft's own follow-up questions for this business, then back home.
 */
@Composable
fun InterviewScreen(api: Api, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<Interview?>(null) }
    var index by remember { mutableIntStateOf(-1) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        try {
            val d = api.interview()
            data = d
            if (index < 0) index = d.questions.indexOfFirst { it.required && !it.answered }.let { if (it < 0) d.questions.size else it }
            error = null
        } catch (e: Exception) { error = e.message }
    }
    val d = data ?: return Screen("Your business", onBack = onDone) { ErrorText(error); if (error == null) Loading() }

    // The standard questions.
    if (index in d.questions.indices) {
        val q = d.questions[index]
        val last = index == d.questions.lastIndex
        QuestionPage(
            q = q, position = index + 1, total = d.questions.size, last = last, busy = busy, error = error, onBack = onDone,
            onSave = { answer ->
                scope.launch {
                    busy = true; error = null
                    try {
                        val saved = api.saveAnswer(q.key, answer)
                        // The list can change once the business type is known: go on from this question's place in it.
                        val at = saved.questions.indexOfFirst { it.key == q.key }
                        data = d.copy(questions = saved.questions)
                        index = if (at >= 0) at + 1 else index + 1
                        if (index > saved.questions.lastIndex) reload++
                    } catch (e: Exception) { error = e.message } finally { busy = false }
                }
            },
            onSkip = { error = null; index += 1; if (index > d.questions.lastIndex) reload++ },
        )
        return
    }

    // Past the last question: required ones still missing go first.
    val missing = d.questions.indexOfFirst { it.required && !it.answered }
    if (missing >= 0) {
        Screen("A few answers are still needed", onBack = onDone, lead = "Craft needs these before it can write your campaign.") {
            Primary("Answer them now", onClick = { index = missing })
        }
        return
    }

    // Craft's follow-up questions for this business.
    val f = d.followups
    when (f.status) {
        "preparing" -> {
            LaunchedEffect(f) { if (!f.stuck) { delay(3000); reload++ } }
            Screen("A few questions about your business", onBack = onDone, lead = "Craft is reading your answers and preparing a few questions just for your business.") {
                if (f.stuck) Note("This is taking longer than it should. You can carry on now and answer them later.") else Loading("Preparing your questions…")
                Secondary("Skip and continue", onClick = { scope.launch { runCatching { api.skipFollowups() }; onDone() } })
            }
        }
        "ask" -> {
            val next = f.next!!
            var answer by remember(next.id) { mutableStateOf("") }
            Screen("A question about your business", onBack = onDone, lead = "Question ${(f.done ?: 0) + 1} of ${f.total ?: 1}") {
                Text(next.question, style = MaterialTheme.typography.titleMedium)
                next.why?.let { Note(it) }
                OutlinedTextField(answer, { answer = it.take(2000) }, shape = FieldShape, modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp), label = { Text("Your answer") })
                ErrorText(error)
                Primary("Save and continue", busy = busy, enabled = answer.isNotBlank(), onClick = {
                    scope.launch { busy = true; try { api.answerFollowup(next.id, answer.trim()); reload++ } catch (e: Exception) { error = e.message } finally { busy = false } }
                })
                Secondary("Skip", enabled = !busy, onClick = { scope.launch { runCatching { api.answerFollowup(next.id, null) }; reload++ } })
                Secondary("Skip the rest and continue", enabled = !busy, onClick = { scope.launch { runCatching { api.skipFollowups() }; onDone() } })
            }
        }
        else -> Screen("Your business", onBack = onDone, lead = "Your answers are saved. Craft uses them for every campaign.") {
            d.questions.forEachIndexed { i, q ->
                Panel(Modifier.clickable { index = i }) {
                    Note(q.ask)
                    Text(q.label ?: "Not answered", style = MaterialTheme.typography.bodyLarge)
                }
            }
            Primary("Done", onClick = onDone)
        }
    }
}

@Composable
private fun QuestionPage(
    q: Question, position: Int, total: Int, last: Boolean, busy: Boolean, error: String?,
    onBack: () -> Unit, onSave: (JsonElement) -> Unit, onSkip: () -> Unit,
) {
    var text by remember(q.key) { mutableStateOf(q.text()) }
    var picked by remember(q.key) { mutableStateOf(q.values().toSet()) }

    Screen(q.ask, onBack = onBack, kicker = "Question $position of $total" + if (q.required) "" else " · optional") {
        LinearProgressIndicator(progress = { position / total.toFloat() }, modifier = Modifier.fillMaxWidth(), color = CraftColors.Ink, trackColor = CraftColors.Line)
        q.hint?.let { Note(it) }
        when (q.kind) {
            "choice" -> q.choices.forEach { c ->
                ChoiceRow(text == c.value, { text = c.value }) {
                    RadioButton(selected = text == c.value, onClick = { text = c.value })
                    Text(c.label)
                }
            }
            "multi_choice" -> {
                Note("Choose all that apply")
                q.choices.forEach { c ->
                    val on = c.value in picked
                    ChoiceRow(on, { picked = if (on) picked - c.value else picked + c.value }) {
                        Checkbox(checked = on, onCheckedChange = { picked = if (it) picked + c.value else picked - c.value })
                        Text(c.label)
                    }
                }
            }
            "naira" -> OutlinedTextField(
                text, { v -> text = v.filter(Char::isDigit).take(12) }, prefix = { Text("₦") }, singleLine = true, label = { Text("Amount in naira") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), shape = FieldShape, modifier = Modifier.fillMaxWidth(),
            )
            "long_text" -> OutlinedTextField(text, { text = it.take(4000) }, shape = FieldShape, modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp), label = { Text("Your answer") })
            else -> OutlinedTextField(text, { text = it.take(500) }, singleLine = true, shape = FieldShape, modifier = Modifier.fillMaxWidth(), label = { Text("Your answer") })
        }
        ErrorText(error)
        val answer: JsonElement = if (q.kind == "multi_choice") JsonArray(q.choices.filter { it.value in picked }.map { JsonPrimitive(it.value) }) else JsonPrimitive(text.trim())
        val ready = if (q.kind == "multi_choice") picked.isNotEmpty() else text.isNotBlank()
        Primary(if (last) "Save and finish" else "Save and continue", busy = busy, enabled = ready, onClick = { onSave(answer) })
        if (!last) Secondary("Skip", enabled = !busy, onClick = onSkip)
    }
}

/** One answer to choose, as a bordered row; the chosen one gets a dark border. */
@Composable
private fun ChoiceRow(on: Boolean, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).border(if (on) 2.dp else 1.dp, if (on) CraftColors.Ink else CraftColors.Line, RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(end = 12.dp),
    verticalAlignment = Alignment.CenterVertically, content = content,
)
