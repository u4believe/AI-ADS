package ng.craft.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.fillMaxSize
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import ng.craft.app.data.Api

/** The screens, in the order an owner meets them. */
sealed interface Route {
    data object Home : Route
    data object Interview : Route
    data class Campaign(val id: String) : Route
    data class Package(val id: String) : Route
    data object Results : Route
}

/** Signed out: the sign-in screen. Signed in: a simple back stack of screens, starting at Home. */
@Composable
fun CraftRoot(api: Api, openCampaign: MutableStateFlow<String?>, campaignChanged: SharedFlow<String>, pushOn: Boolean, onSignedIn: () -> Unit) {
    val signedIn by api.signedIn.collectAsState()
    val stack = remember { mutableStateListOf<Route>(Route.Home) }
    val fromNotification by openCampaign.collectAsState()

    LaunchedEffect(fromNotification, signedIn) {
        val id = fromNotification
        if (signedIn && id != null) {
            stack.removeAll { it != Route.Home }
            stack.add(Route.Campaign(id))
            openCampaign.value = null
        }
    }
    LaunchedEffect(signedIn) { if (!signedIn) { stack.clear(); stack.add(Route.Home) } }
    // Which screen is open, for Craft's usage figures (a screen name only; never what the owner types).
    val current = stack.lastOrNull()
    LaunchedEffect(current, signedIn) {
        val name = when (current) { Route.Home -> "Home"; Route.Interview -> "Interview"; is Route.Campaign -> "Campaign"; is Route.Package -> "Package"; Route.Results -> "Results"; null -> null }
        if (signedIn && name != null) runCatching { api.screen(name) }
    }

    val go: (Route) -> Unit = { stack.add(it) }
    val back: () -> Unit = { if (stack.size > 1) stack.removeAt(stack.lastIndex) }
    BackHandler(enabled = signedIn && stack.size > 1) { back() }

    CraftTheme {
        Surface(Modifier.fillMaxSize()) {
            if (!signedIn) {
                SignInScreen(api, onSignedIn)
            } else when (val r = stack.last()) {
                Route.Home -> HomeScreen(api, go)
                Route.Interview -> InterviewScreen(api, onDone = back)
                is Route.Campaign -> CampaignScreen(api, r.id, campaignChanged, pushOn, onBack = back, openPackage = { go(Route.Package(r.id)) })
                is Route.Package -> PackageScreen(api, r.id, onBack = back)
                Route.Results -> ResultsScreen(api, onBack = back)
            }
        }
    }
}
