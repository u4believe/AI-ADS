package ng.craft.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import ng.craft.app.ui.CraftRoot

class MainActivity : ComponentActivity() {
    /** A campaign to open, from a tapped notification. */
    val openCampaign = MutableStateFlow<String?>(null)

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) (application as CraftApp).registerForPush()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        readIntent(intent)
        val app = application as CraftApp
        setContent { CraftRoot(app.api, openCampaign, app.campaignChanged, app.pushConfigured, onSignedIn = ::afterSignIn) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readIntent(intent)
    }

    private fun readIntent(intent: Intent?) {
        intent?.getStringExtra("campaign_id")?.takeIf { it.isNotBlank() }?.let { openCampaign.value = it }
    }

    /** After signing in: ask once to send notifications (Android 13+), then register this phone. */
    private fun afterSignIn() {
        val app = application as CraftApp
        if (!app.pushConfigured) return
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            app.registerForPush()
        }
    }
}
