package local.tuxu.images;

import android.app.Activity;
import android.content.ClipData;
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
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK_FOLDER = 1;
    private static final int PICK_DOCS = 2;
    private final Set<String> extensions = new LinkedHashSet<>();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WebView web;
    private Library files;
    private Future<?> current;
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
                        case "/app.js":
                        case "/tools.js":
                        case "/engine/bundle.js": mime = "text/javascript"; break;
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

    private void pickDocs(JSONObject request) throws Exception {
        JSONArray requested = request.getJSONArray("extensions");
        extensions.clear();
        Set<String> types = new LinkedHashSet<>();
        for (int i=0; i<requested.length(); i++) {
            String extension = requested.getString(i).toLowerCase(Locale.ROOT);
            extensions.add(extension);
            types.add(MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension));
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE,request.optBoolean("multi"));
        if (!types.isEmpty() && !types.contains(null)) {
            intent.putExtra(Intent.EXTRA_MIME_TYPES,types.toArray(new String[0]));
        }
        startActivityForResult(intent,PICK_DOCS);
    }

    private void openCloud(String provider) {
        String url;
        switch (provider) {
            case "feishu": url = "https://www.feishu.cn/drive/home/"; break;
            case "baidu": url = "https://pan.baidu.com/"; break;
            case "quark": url = "https://pan.quark.cn/"; break;
            default: throw new IllegalArgumentException("不支持的网盘");
        }
        startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
        emit("done","");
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
                        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), PICK_FOLDER);
                    } else if ("pickDocs".equals(action)) {
                        pickDocs(request);
                    } else if ("cloud".equals(action)) {
                        openCloud(request.getString("provider"));
                    } else if ("show".equals(action)) {
                        Uri uri = files.lookup(request.getJSONArray("paths").getString(0));
                        String type = getContentResolver().getType(uri);
                        startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, type == null ? Document.MIME_TYPE_DIR : type)
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } else {
                        runTask(() -> files.process(action, request), "done");
                    }
                } catch (Exception e) {
                    String message = "无法打开系统应用，请检查浏览器或文件管理器";
                    Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
                    emit("error", message);
                }
            });
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent intent) {
        super.onActivityResult(code, result, intent);
        if (code == PICK_DOCS) {
            Set<Uri> uris = new LinkedHashSet<>();
            if (result == RESULT_OK && intent != null) {
                ClipData clip = intent.getClipData();
                if (clip != null) {
                    for (int i=0; i<clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
                } else if (intent.getData() != null) {
                    uris.add(intent.getData());
                }
            }
            runTask(() -> files.pickDocs(uris,extensions),"done");
            return;
        }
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
        current = worker.submit(() -> {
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
                "if (!pending && !converting) {const active = document.querySelector('dialog[open]'); " +
                "if(active)active.close('cancel');else Tuxu.leave()}", null);
    }

    @Override protected void onDestroy() {
        if (current != null) current.cancel(true);
        worker.execute(files::close);
        worker.shutdown();
        web.destroy();
        super.onDestroy();
    }
}
