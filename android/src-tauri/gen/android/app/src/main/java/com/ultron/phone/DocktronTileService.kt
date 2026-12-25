package com.docknd.docktron

import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/** Quick Settings tile (Phase 1): tap toggles the Docktron bubble. */
class DocktronTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            label = "Docktron"
            state = if (BubbleService.running) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        if (BubbleService.running) {
            stopService(Intent(this, BubbleService::class.java))
        } else if (Settings.canDrawOverlays(this)) {
            try {
                startService(Intent(this, BubbleService::class.java))
            } catch (_: Exception) {
                // Background-start restriction: fall through to opening the app.
                val open = Intent(this, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                @Suppress("DEPRECATION") startActivityAndCollapse(open)
            }
        } else {
            val open = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val pending = android.app.PendingIntent.getActivity(
                    this, 0, open,
                    android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT,
                )
                startActivityAndCollapse(pending)
            } else {
                @Suppress("DEPRECATION") startActivityAndCollapse(open)
            }
        }
        onStartListening()
    }
}
