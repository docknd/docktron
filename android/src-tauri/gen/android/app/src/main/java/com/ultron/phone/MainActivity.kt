package com.docknd.docktron

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var volumeDownAt = 0L
  override fun onKeyDown(keyCode: Int, event: android.view.KeyEvent?): Boolean {
    if (keyCode == android.view.KeyEvent.KEYCODE_VOLUME_DOWN && event?.repeatCount == 0) {
      val now = System.currentTimeMillis()
      if (now - volumeDownAt < 700) {
        VoiceEngine.stop(this)
        PilotService.on?.halt("You pressed Volume Down twice, so I stopped.")
      }
      volumeDownAt = now
    }
    return super.onKeyDown(keyCode, event)
  }
  override fun onCreate(savedInstanceState: Bundle?) {
    // P1: true edge-to-edge on #04070F. Transparent bars, light icons,
    // no contrast scrim (the white/grey bars on tablet), insets handled
    // in CSS via env(safe-area-inset-*) plus IME padding below.
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
    if (Build.VERSION.SDK_INT >= 29) {
      window.isStatusBarContrastEnforced = false
      window.isNavigationBarContrastEnforced = false
    }
    window.decorView.setBackgroundColor(Color.parseColor("#04070F"))
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.isAppearanceLightStatusBars = false
    controller.isAppearanceLightNavigationBars = false
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      view.setPadding(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
      insets
    }
  }
}
