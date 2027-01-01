package ng.craft.app.ui

import android.os.Build
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.launch
import ng.craft.app.data.Api

/** Sign in with a 6-digit code sent by email: no password. The same account as the website. */
@Composable
fun SignInScreen(api: Api, onSignedIn: () -> Unit) {
    val scope = rememberCoroutineScope()
    var email by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var codeSent by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun run(block: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        try { block() } catch (e: Exception) { error = e.message } finally { busy = false }
    }

    Screen(
        title = if (codeSent) "Check your email" else "Sign in without a password",
        lead = if (codeSent) "We sent a 6-digit code to $email. It works for 10 minutes." else "We email you a 6-digit code. New here? This creates your account.",
        logo = true,
    ) {
        if (!codeSent) {
            OutlinedTextField(
                value = email, onValueChange = { email = it.trim() }, label = { Text("Email") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Done),
                shape = FieldShape, modifier = Modifier.fillMaxWidth(),
            )
            ErrorText(error)
            Primary("Send my code", busy = busy, enabled = email.contains('@'), onClick = { run { api.requestCode(email); codeSent = true } })
        } else {
            OutlinedTextField(
                value = code, onValueChange = { v -> code = v.filter(Char::isDigit).take(6) }, label = { Text("6-digit code") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                shape = FieldShape, modifier = Modifier.fillMaxWidth(),
            )
            ErrorText(error)
            Primary("Sign in", busy = busy, enabled = code.length == 6, onClick = {
                run { api.signIn(email, code, "${Build.MANUFACTURER} ${Build.MODEL}"); onSignedIn() }
            })
            Secondary("Send a new code", enabled = !busy, onClick = { run { api.requestCode(email); code = "" } })
            Secondary("Use a different email", enabled = !busy, onClick = { codeSent = false; code = ""; error = null })
        }
    }
}
