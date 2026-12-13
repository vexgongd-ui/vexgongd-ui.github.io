package io.github.vexgongd.dih;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.core.app.NotificationCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;

import java.util.ArrayList;
import java.util.List;

/** DIH as a normal Android app: the web app is bundled in the APK and runs in this app's own WebView (not in Chrome). */
public class MainActivity extends Activity {
  private static final String HOST = "appassets.androidplatform.net";
  private static final String HOME = "https://" + HOST + "/index.html";
  private static final String CHANNEL = "messages";
  private static final int REQ_MEDIA = 1, REQ_FILE = 2, REQ_NOTIF = 3;

  private WebView web;
  private PermissionRequest pendingMedia;
  private ValueCallback<Uri[]> fileCallback;
  private int notifId = 1;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);

    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(getColor(R.color.bg));
    web = new WebView(this);
    root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(root);

    // Keep the app clear of the status bar, the navigation bar and the keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
      Insets i = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
      v.setPadding(i.left, i.top, i.right, i.bottom);
      return WindowInsetsCompat.CONSUMED;
    });

    makeChannel();
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIF);
    }

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setSupportZoom(false);
    s.setBuiltInZoomControls(false);
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    web.addJavascriptInterface(new Bridge(), "DIHNative");

    // The app's files are served from inside the APK over a private https address.
    final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
        .setDomain(HOST)
        .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
        .build();

    web.setWebViewClient(new WebViewClient() {
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        return loader.shouldInterceptRequest(r.getUrl());
      }

      @Override
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl();
        if (HOST.equals(u.getHost())) return false;
        String sc = u.getScheme();
        if ("https".equals(sc) || "http".equals(sc) || "mailto".equals(sc) || "tel".equals(sc)) {
          try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { /* no app can open it */ }
        }
        return true;
      }
    });

    web.setWebChromeClient(new WebChromeClient() {
      // Camera and microphone for video calls, voice calls and voice messages.
      @Override
      public void onPermissionRequest(final PermissionRequest req) {
        runOnUiThread(() -> {
          if (!HOST.equals(req.getOrigin().getHost())) { req.deny(); return; }
          List<String> missing = new ArrayList<>();
          for (String r : req.getResources()) {
            String p = PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) ? Manifest.permission.CAMERA
                : PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) ? Manifest.permission.RECORD_AUDIO : null;
            if (p != null && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED && !missing.contains(p)) missing.add(p);
          }
          if (missing.isEmpty()) { req.grant(req.getResources()); return; }
          if (pendingMedia != null) pendingMedia.deny();
          pendingMedia = req;
          requestPermissions(missing.toArray(new String[0]), REQ_MEDIA);
        });
      }

      // Picking photos, videos and profile pictures.
      @Override
      public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = cb;
        try {
          startActivityForResult(p.createIntent(), REQ_FILE);
        } catch (Exception e) {
          fileCallback = null;
          return false;
        }
        return true;
      }
    });

    if (state != null) web.restoreState(state);
    else web.loadUrl(HOME);
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  @Override
  public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
    super.onRequestPermissionsResult(code, perms, results);
    if (code != REQ_MEDIA || pendingMedia == null) return;
    boolean ok = results.length > 0;
    for (int r : results) if (r != PackageManager.PERMISSION_GRANTED) ok = false;
    if (ok) pendingMedia.grant(pendingMedia.getResources()); else pendingMedia.deny();
    pendingMedia = null;
  }

  @Override
  protected void onActivityResult(int req, int res, Intent data) {
    super.onActivityResult(req, res, data);
    if (req != REQ_FILE || fileCallback == null) return;
    fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
    fileCallback = null;
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
  }

  @Override
  protected void onDestroy() {
    if (web != null) { ((ViewGroup) web.getParent()).removeView(web); web.destroy(); }
    super.onDestroy();
  }

  private void makeChannel() {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationChannel c = new NotificationChannel(CHANNEL, "Messages and calls", NotificationManager.IMPORTANCE_HIGH);
    c.setDescription("New messages, friend requests and calls");
    getSystemService(NotificationManager.class).createNotificationChannel(c);
  }

  private void notifyUser(String title, String body) {
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
    Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.ic_stat)
        .setContentTitle(title)
        .setContentText(body)
        .setAutoCancel(true)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setDefaults(NotificationCompat.DEFAULT_ALL)
        .setContentIntent(pi);
    getSystemService(NotificationManager.class).notify(notifId++ % 50, b.build());
  }

  /** What the web app can ask the phone to do. */
  private class Bridge {
    @JavascriptInterface
    public void notify(String title, String body) {
      final String t = title == null ? "DIH" : title, m = body == null ? "" : body;
      runOnUiThread(() -> notifyUser(t, m));
    }
  }
}
