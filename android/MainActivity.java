package local.tuxu.images;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract.Document;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WebView web;
    private Library files;
    private boolean busy;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        files = new Library(this, this::emit);
        web = new WebView(this);
        FrameLayout container = new FrameLayout(this);
        container.addView(web);
        if (Build.VERSION.SDK_INT >= 35) {
            container.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(container);
        if (Build.VERSION.SDK_INT >= 30) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
            container.post(() -> {
                WindowInsetsController controller = container.getWindowInsetsController();
                if (controller != null) controller.setSystemBarsAppearance(light, light);
            });
        }
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setJavaScriptEnabled(true);
        web.addJavascriptInterface(new Bridge(), "Tuxu");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (!HOST.equals(uri.getHost()) || !"https".equals(uri.getScheme())) return null;
                String path = uri.getPath();
                try {
                    if (path.startsWith("/thumb/")) {
                        byte[] bytes = files.preview(uri.getPathSegments());
                        return new WebResourceResponse("image/png", null, new ByteArrayInputStream(bytes));
                    }
                    String mime;
                    switch (path) {
                        case "/index.html": mime = "text/html"; break;
                        case "/app.js": mime = "text/javascript"; break;
                        case "/style.css": mime = "text/css"; break;
                        case "/logo.png": mime = "image/png"; break;
                        default: return null;
                    }
                    return new WebResourceResponse(mime, "UTF-8", getAssets().open(path.substring(1)));
                } catch (Exception e) {
                    return new WebResourceResponse("text/plain", "UTF-8", null);
                }
            }
        });
        web.loadUrl("https://" + HOST + "/index.html");
    }

    final class Bridge {
        @JavascriptInterface public void leave() { runOnUiThread(() -> moveTaskToBack(true)); }
        @JavascriptInterface public void send(String json) {
            runOnUiThread(() -> {
                if (busy || isDestroyed()) return;
                try {
                    JSONObject request = new JSONObject(json);
                    String action = request.getString("action");
                    if ("choose".equals(action)) {
                        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), 1);
                    } else if ("show".equals(action)) {
                        Uri uri = files.lookup(request.getJSONArray("paths").getString(0));
                        String type = getContentResolver().getType(uri);
                        startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, type == null ? Document.MIME_TYPE_DIR : type)
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } else {
                        runTask(() -> files.process(action, request), "done");
                    }
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "无法打开系统文件管理器", Toast.LENGTH_SHORT).show();
                    emit("chosen", new JSONArray());
                }
            });
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent intent) {
        super.onActivityResult(code, result, intent);
        if (result != RESULT_OK || intent == null || intent.getData() == null) {
            emit("chosen", new JSONArray());
            return;
        }
        runTask(() -> new JSONArray().put(files.register(intent.getData())), "chosen");
    }

    private interface Task { Object run() throws Exception; }
    private void runTask(Task task, String event) {
        busy = true;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        worker.execute(() -> {
            try {
                emit(event, task.run());
            } catch (Exception e) {
                String message = e.getMessage() == null ? "无法处理文件，请检查存储空间和文件夹权限。" : e.getMessage();
                if ("chosen".equals(event)) {
                    runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_LONG).show());
                    emit(event, new JSONArray());
                } else {
                    emit("error", message);
                }
            }
        });
    }

    private void emit(String event, Object value) {
        String data = value instanceof String ? JSONObject.quote((String)value) : value.toString();
        runOnUiThread(() -> {
            if (isDestroyed()) return;
            if (!"progress".equals(event)) {
                busy = false;
                getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            web.evaluateJavascript("receive('" + event + "'," + data + ")", null);
        });
    }

    @Override public void onBackPressed() {
        if (!busy) web.evaluateJavascript(
                "{const active = document.querySelector('dialog[open]'); if(active)active.close('cancel');else Tuxu.leave()}", null);
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        web.destroy();
        super.onDestroy();
    }
}
