package ng.craft.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.ui.platform.LocalDensity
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
    data object Campaigns : Route
    data object More : Route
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
        val name = when (current) { Route.Home -> "Home"; Route.Interview -> "Interview"; is Route.Campaign -> "Campaign"; is Route.Package -> "Package"; Route.Results -> "Results"; Route.Campaigns -> "Campaigns"; Route.More -> "More"; null -> null }
        if (signedIn && name != null) runCatching { api.screen(name) }
    }

    var waiting by remember { mutableStateOf(false) }
    // A tab starts again from Home, so Back always leads there; anything else opens on top.
    val tab: (Route) -> Unit = { r -> if (stack.last() != r) { stack.removeAll { it != Route.Home }; if (r != Route.Home) stack.add(r) } }
    val go: (Route) -> Unit = { r -> if (r is Route.Campaign || r is Route.Package) stack.add(r) else tab(r) }
    val back: () -> Unit = { if (stack.size > 1) stack.removeAt(stack.lastIndex) }
    BackHandler(enabled = signedIn && stack.size > 1) { back() }

    CraftTheme {
        Surface(Modifier.fillMaxSize()) {
            if (!signedIn) {
                SignInScreen(api, onSignedIn)
            } else {
                // The tabs make way for the keyboard, so a long answer has the whole screen.
                val typing = WindowInsets.ime.getBottom(LocalDensity.current) > 0
                Column(Modifier.fillMaxSize()) {
                    Box(if (typing) Modifier.weight(1f) else Modifier.weight(1f).consumeWindowInsets(WindowInsets.navigationBars)) {
                        when (val r = stack.last()) {
                            Route.Home -> HomeScreen(api, go, onWaiting = { waiting = it })
                            Route.Campaigns -> CampaignsScreen(api, go)
                            Route.Interview -> InterviewScreen(api, onDone = back)
                            is Route.Campaign -> CampaignScreen(api, r.id, campaignChanged, pushOn, onBack = back, openPackage = { go(Route.Package(r.id)) })
                            is Route.Package -> PackageScreen(api, r.id, onBack = back)
                            Route.Results -> ResultsScreen(api)
                            Route.More -> MoreScreen(api)
                        }
                    }
                    if (!typing) BottomTabs(stack.last(), waiting, tab)
                }
            }
        }
    }
}
