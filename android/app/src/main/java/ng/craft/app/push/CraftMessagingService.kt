package ng.craft.app.push

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import ng.craft.app.CraftApp
import ng.craft.app.MainActivity
import ng.craft.app.R

/**
 * Receives Craft's notifications. When the app is closed, Android shows them itself and a tap opens the app with
 * their data; while the app is open they arrive here and are shown the same way.
 */
class CraftMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        (application as CraftApp).registerForPush(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Tell an open campaign screen to reload now, instead of waiting for its next check.
        message.data["campaign_id"]?.let { (application as CraftApp).campaignChanged.tryEmit(it) }
        val n = message.notification ?: return
        val open = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            message.data.forEach { (k, v) -> putExtra(k, v) }
        }
        val tap = PendingIntent.getActivity(this, message.data["campaign_id"].hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val shown = NotificationCompat.Builder(this, CraftApp.CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(n.title)
            .setContentText(n.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(n.body))
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build()
        getSystemService(NotificationManager::class.java).notify(message.messageId.hashCode(), shown)
    }
}
