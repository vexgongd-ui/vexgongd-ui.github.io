package io.github.vexgongd.dih;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle state) {
    super.onCreate(state);
    getBridge().getWebView().addJavascriptInterface(this, "DIHAndroid");
    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    // Keep the message box above the keyboard while in full screen.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content), (v, in) -> {
      v.setPadding(0, 0, 0, in.getInsets(WindowInsetsCompat.Type.ime()).bottom);
      return WindowInsetsCompat.CONSUMED;
    });
  }

  @Override
  public void onWindowFocusChanged(boolean focus) {
    super.onWindowFocusChanged(focus);
    if (!focus) return;
    WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
    c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    c.hide(WindowInsetsCompat.Type.systemBars());
  }

  @JavascriptInterface
  public void speaker(boolean on) {
    AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
    am.setMode(AudioManager.MODE_IN_COMMUNICATION);
    if (Build.VERSION.SDK_INT >= 31) {
      int want = on ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE;
      for (AudioDeviceInfo d : am.getAvailableCommunicationDevices())
        if (d.getType() == want) { am.setCommunicationDevice(d); break; }
    } else am.setSpeakerphoneOn(on);
  }

  @JavascriptInterface
  public void callEnded() {
    AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
    if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
    else am.setSpeakerphoneOn(false);
    am.setMode(AudioManager.MODE_NORMAL);
  }
}
