package com.mayanktechnologies.imbris;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.content.ContextCompat;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends AppCompatActivity {

    private static final String DEEP_LINK_SCHEME = "imbris";
    private static final String DEEP_LINK_HOST = "auth-callback";
    private static final String CALLBACK_REDIRECT_URI = DEEP_LINK_SCHEME + "://" + DEEP_LINK_HOST;
    private static final String PREFS_NAME = "imbris_native_prefs";
    private static final String KEY_CACHE_EPOCH = "cache_epoch";
    private static final int APP_CACHE_EPOCH = 2;

    private WebView webView;
    private SwipeRefreshLayout swipeRefresh;
    private ProgressBar loadingProgress;
    private LinearLayout offlineContainer;
    private boolean hasMainFrameError = false;
    private boolean webPageLoaded = false;
    private boolean awaitingAuthResult = false;
    private String pendingAuthCallbackUri = null;

    private ValueCallback<Uri[]> fileChooserCallback;
    private PermissionRequest pendingWebPermissionRequest;

    private final ActivityResultLauncher<Intent> fileChooserLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (fileChooserCallback == null) {
                    return;
                }
                Uri[] results = null;
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                    results = WebChromeClient.FileChooserParams.parseResult(
                            result.getResultCode(),
                            result.getData()
                    );
                }
                fileChooserCallback.onReceiveValue(results);
                fileChooserCallback = null;
            });

    private final ActivityResultLauncher<String[]> runtimePermissionLauncher =
            registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), grantMap -> {
                if (pendingWebPermissionRequest == null) {
                    return;
                }
                List<String> grantedResources = new ArrayList<>();
                for (String resource : pendingWebPermissionRequest.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                            && Boolean.TRUE.equals(grantMap.get(Manifest.permission.RECORD_AUDIO))) {
                        grantedResources.add(resource);
                    } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)
                            && Boolean.TRUE.equals(grantMap.get(Manifest.permission.CAMERA))) {
                        grantedResources.add(resource);
                    }
                }
                if (grantedResources.isEmpty()) {
                    pendingWebPermissionRequest.deny();
                } else {
                    pendingWebPermissionRequest.grant(grantedResources.toArray(new String[0]));
                }
                pendingWebPermissionRequest = null;
            });

    private class ImbrisAndroidBridge {
        @JavascriptInterface
        public boolean isAndroidApp() {
            return true;
        }

        @JavascriptInterface
        public void openAuthTab(String url) {
            runOnUiThread(() -> launchCustomAuthTab(url));
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.imbris_webview);
        swipeRefresh = findViewById(R.id.swipe_refresh);
        loadingProgress = findViewById(R.id.loading_progress);
        offlineContainer = findViewById(R.id.offline_container);
        Button retryButton = findViewById(R.id.retry_button);

        extractAuthCallbackFromIntent(getIntent());
        configureWebView();

        swipeRefresh.setColorSchemeResources(R.color.imbris_accent);
        swipeRefresh.setOnChildScrollUpCallback((parent, child) -> webView.getScrollY() > 0);
        swipeRefresh.setOnRefreshListener(() -> {
            hasMainFrameError = false;
            webView.reload();
        });

        retryButton.setOnClickListener(v -> {
            hasMainFrameError = false;
            offlineContainer.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            if (webView.getUrl() != null) {
                webView.reload();
            } else {
                webView.loadUrl(getString(R.string.imbris_url));
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(getString(R.string.imbris_url));
        }
    }

    @Override
    protected void onNewIntent(@NonNull Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        extractAuthCallbackFromIntent(intent);
        flushPendingAuthCallback();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (awaitingAuthResult && pendingAuthCallbackUri == null) {
            awaitingAuthResult = false;
            if (webView != null && webPageLoaded) {
                webView.evaluateJavascript(
                        "if (typeof window.__onAndroidAuthCancelled === 'function') { window.__onAndroidAuthCancelled(); }",
                        null
                );
            }
        }
        flushPendingAuthCallback();
    }

    private void extractAuthCallbackFromIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            return;
        }
        Uri data = intent.getData();
        if (data != null
                && DEEP_LINK_SCHEME.equalsIgnoreCase(data.getScheme())
                && DEEP_LINK_HOST.equalsIgnoreCase(data.getHost())) {
            awaitingAuthResult = false;
            pendingAuthCallbackUri = data.toString();
        }
    }

    private void flushPendingAuthCallback() {
        if (pendingAuthCallbackUri == null || !webPageLoaded || webView == null) {
            return;
        }
        String callbackUri = pendingAuthCallbackUri;
        pendingAuthCallbackUri = null;
        String quotedUri = JSONObject.quote(callbackUri);
        String script = "if (typeof window.__handleAndroidAuthCallback === 'function') { "
                + "window.__handleAndroidAuthCallback(" + quotedUri + "); "
                + "} else { window.__pendingAndroidAuthCallback = " + quotedUri + "; }";
        webView.evaluateJavascript(script, null);
    }

    private Uri normalizeAuthorizeUri(Uri uri) {
        if (uri == null) return null;
        String host = uri.getHost();
        String path = uri.getPath();
        if (host != null && host.endsWith(".supabase.co")
                && path != null && path.startsWith("/auth/v1/authorize")) {
            String currentRedirect = uri.getQueryParameter("redirect_to");
            if (currentRedirect == null || !currentRedirect.startsWith(CALLBACK_REDIRECT_URI)) {
                Uri.Builder builder = uri.buildUpon().clearQuery();
                for (String key : uri.getQueryParameterNames()) {
                    if (!"redirect_to".equals(key)) {
                        for (String val : uri.getQueryParameters(key)) {
                            builder.appendQueryParameter(key, val);
                        }
                    }
                }
                builder.appendQueryParameter("redirect_to", CALLBACK_REDIRECT_URI);
                return builder.build();
            }
        }
        return uri;
    }

    private void launchCustomAuthTab(String url) {
        if (url == null || url.trim().isEmpty()) {
            return;
        }
        Uri uri = normalizeAuthorizeUri(Uri.parse(url.trim()));
        if (uri == null) {
            return;
        }
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) {
            return;
        }

        awaitingAuthResult = true;
        try {
            int navyColor = ContextCompat.getColor(this, R.color.imbris_navy);
            CustomTabColorSchemeParams colorParams = new CustomTabColorSchemeParams.Builder()
                    .setToolbarColor(navyColor)
                    .setNavigationBarColor(navyColor)
                    .build();

            CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                    .setDefaultColorSchemeParams(colorParams)
                    .setShowTitle(true)
                    .setUrlBarHidingEnabled(true)
                    .build();

            customTabsIntent.intent.putExtra(
                    Intent.EXTRA_REFERRER,
                    Uri.parse("android-app://" + getPackageName())
            );
            customTabsIntent.launchUrl(this, uri);
        } catch (Exception e) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
                awaitingAuthResult = false;
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (prefs.getInt(KEY_CACHE_EPOCH, 0) < APP_CACHE_EPOCH) {
            webView.clearCache(true);
            prefs.edit().putInt(KEY_CACHE_EPOCH, APP_CACHE_EPOCH).apply();
        }

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " ImbrisAndroidApp/1.0");

        webView.addJavascriptInterface(new ImbrisAndroidBridge(), "ImbrisAndroid");

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                String host = uri.getHost();
                String path = uri.getPath();

                if (DEEP_LINK_SCHEME.equalsIgnoreCase(scheme) && DEEP_LINK_HOST.equalsIgnoreCase(host)) {
                    awaitingAuthResult = false;
                    pendingAuthCallbackUri = uri.toString();
                    flushPendingAuthCallback();
                    return true;
                }

                if (("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) && host != null) {
                    boolean isAuthAuthorize = host.endsWith(".supabase.co")
                            && path != null
                            && path.startsWith("/auth/v1/authorize");
                    if (host.equalsIgnoreCase("accounts.google.com") || isAuthAuthorize) {
                        launchCustomAuthTab(uri.toString());
                        return true;
                    }
                    if (host.equalsIgnoreCase("imbris.vercel.app")
                            || host.endsWith(".imbris.vercel.app")
                            || host.endsWith(".supabase.co")) {
                        return false;
                    }
                }

                try {
                    Intent externalIntent = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(externalIntent);
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                hasMainFrameError = false;
                loadingProgress.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                webPageLoaded = true;
                loadingProgress.setVisibility(View.GONE);
                swipeRefresh.setRefreshing(false);
                if (!hasMainFrameError) {
                    offlineContainer.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                }
                flushPendingAuthCallback();
            }

            @Override
            public void onReceivedError(
                    WebView view,
                    WebResourceRequest request,
                    WebResourceError error
            ) {
                if (request != null && request.isForMainFrame()) {
                    hasMainFrameError = true;
                    swipeRefresh.setRefreshing(false);
                    loadingProgress.setVisibility(View.GONE);
                    webView.setVisibility(View.GONE);
                    offlineContainer.setVisibility(View.VISIBLE);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                loadingProgress.setProgress(newProgress);
                if (newProgress >= 100) {
                    loadingProgress.setVisibility(View.GONE);
                }
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (fileChooserCallback != null) {
                    fileChooserCallback.onReceiveValue(null);
                }
                fileChooserCallback = filePathCallback;
                try {
                    Intent intent = fileChooserParams.createIntent();
                    fileChooserLauncher.launch(intent);
                    return true;
                } catch (Exception e) {
                    fileChooserCallback = null;
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> handleWebPermissionRequest(request));
            }
        });
    }

    private void handleWebPermissionRequest(PermissionRequest request) {
        if (request == null) return;
        List<String> neededAndroidPermissions = new ArrayList<>();
        List<String> alreadyGrantedResources = new ArrayList<>();

        for (String resource : request.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED) {
                    alreadyGrantedResources.add(resource);
                } else {
                    neededAndroidPermissions.add(Manifest.permission.RECORD_AUDIO);
                }
            } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                        == PackageManager.PERMISSION_GRANTED) {
                    alreadyGrantedResources.add(resource);
                } else {
                    neededAndroidPermissions.add(Manifest.permission.CAMERA);
                }
            }
        }

        if (!neededAndroidPermissions.isEmpty()) {
            if (pendingWebPermissionRequest != null) {
                pendingWebPermissionRequest.deny();
            }
            pendingWebPermissionRequest = request;
            runtimePermissionLauncher.launch(neededAndroidPermissions.toArray(new String[0]));
        } else if (!alreadyGrantedResources.isEmpty()) {
            request.grant(alreadyGrantedResources.toArray(new String[0]));
        } else {
            request.deny();
        }
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        if (fileChooserCallback != null) {
            fileChooserCallback.onReceiveValue(null);
            fileChooserCallback = null;
        }
        if (pendingWebPermissionRequest != null) {
            pendingWebPermissionRequest.deny();
            pendingWebPermissionRequest = null;
        }
        webView.destroy();
        super.onDestroy();
    }
}
