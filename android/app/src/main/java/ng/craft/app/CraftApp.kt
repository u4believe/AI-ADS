package ng.craft.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import ng.craft.app.data.Api
import ng.craft.app.data.TokenStore

/** One API client for the whole app, and push notifications when Firebase is configured (gradle.properties). */
class CraftApp : Application() {
    lateinit var api: Api
        private set
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    /** Campaigns a push notification just said have changed: an open campaign screen reloads at once. */
    val campaignChanged = MutableSharedFlow<String>(extraBufferCapacity = 16)

    val pushConfigured get() = BuildConfig.FIREBASE_APP_ID.isNotBlank() && BuildConfig.FIREBASE_PROJECT_ID.isNotBlank()

    override fun onCreate() {
        super.onCreate()
        api = Api(BuildConfig.API_BASE, TokenStore(this), clientTag = "android/${BuildConfig.VERSION_NAME}")
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.channel_campaigns), NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = getString(R.string.channel_campaigns_about)
            },
        )
        if (pushConfigured && FirebaseApp.getApps(this).isEmpty()) {
            FirebaseApp.initializeApp(
                this,
                FirebaseOptions.Builder()
                    .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                    .setApiKey(BuildConfig.FIREBASE_API_KEY)
                    .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                    .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                    .build(),
            )
        }
    }

    /** Tells Craft where to send this phone's notifications. Called after sign-in and when Firebase issues a new token. */
    fun registerForPush(token: String? = null) {
        if (!pushConfigured || !api.signedIn.value) return
        scope.launch {
            runCatching { api.registerPush(token ?: FirebaseMessaging.getInstance().token.await()) }
        }
    }

    companion object { const val CHANNEL = "campaigns" }
}
