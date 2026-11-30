package com.tubodeguitadeconfianza;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.OnBackPressedDispatcher;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.PermissionRequest;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public class MainActivity extends ComponentActivity {
    private static final String APP_URL = "https://tubodeguitadeconfianza.vercel.app/";
    private static final String LOCAL_URL = "file:///android_asset/www/index.html";

    private static final String PREFS_NAME = "bodeguita_auth_vault_v1";
    private static final String KEY_CRED_USER = "cred_user";
    private static final String KEY_CRED_PASS = "cred_pass";
    private static final String KEY_SESSION_JSON = "session_json";
    private static final String KEYSTORE_ALIAS = "bodeguita_auth_aes_key";

    private WebView webView;
    private View splashView;
    private boolean localFallbackShown = false;
    private boolean pageReady = false;
    private boolean splashDismissed = false;
    private volatile String currentPageUrl = APP_URL;
    private final Handler splashHandler = new Handler(Looper.getMainLooper());

    private ValueCallback<Uri[]> uploadMessage;
    private ActivityResultLauncher<Intent> fileChooserLauncher;
    private ActivityResultLauncher<String> cameraPermissionLauncher;
    private PermissionRequest pendingWebPermissionRequest;
    private Uri cameraImageUri;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(8, 18, 35));

        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        splashView = createSplashView();
        root.addView(splashView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);

        // Configuración para manejar la respuesta del selector de archivos y cámara
        fileChooserLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (uploadMessage == null) return;
                    Uri[] results = null;
                    if (result.getResultCode() == Activity.RESULT_OK) {
                        Intent data = result.getData();
                        if (data == null || data.getData() == null) {
                            // Si los datos son nulos, lo más probable es que sea de la cámara
                            if (cameraImageUri != null) {
                                results = new Uri[]{cameraImageUri};
                            }
                        } else {
                            String dataString = data.getDataString();
                            if (dataString != null) {
                                results = new Uri[]{Uri.parse(dataString)};
                            } else if (data.getClipData() != null) {
                                int count = data.getClipData().getItemCount();
                                results = new Uri[count];
                                for (int i = 0; i < count; i++) {
                                    results[i] = data.getClipData().getItemAt(i).getUri();
                                }
                            }
                        }
                    }
                    uploadMessage.onReceiveValue(results);
                    uploadMessage = null;
                    cameraImageUri = null;
                }
        );

        cameraPermissionLauncher = registerForActivityResult(
                new ActivityResultContracts.RequestPermission(),
                isGranted -> {
                    if (pendingWebPermissionRequest != null) {
                        if (isGranted) {
                            pendingWebPermissionRequest.grant(pendingWebPermissionRequest.getResources());
                        } else {
                            pendingWebPermissionRequest.deny();
                        }
                        pendingWebPermissionRequest = null;
                    }
                }
        );

        configureWebView();

        webView.loadUrl(APP_URL);

        // Límite de seguridad reducido para que una red lenta nunca bloquee el acceso.
        splashHandler.postDelayed(this::hideSplash, 3500);

        OnBackPressedDispatcher dispatcher = getOnBackPressedDispatcher();
        dispatcher.addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    dispatcher.onBackPressed();
                }
            }
        });
    }

    private boolean isNetworkAvailable() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return true;
        }
    }

    private void flushCookiesAsync() {
        new Thread(() -> {
            try {
                CookieManager.getInstance().flush();
            } catch (Exception ignored) {}
        }, "cookie-flush").start();
    }

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @SuppressWarnings("deprecation")
    private void configureWebView() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_YES);
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }

        webView.setBackgroundColor(Color.rgb(8, 18, 35));
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setSaveFormData(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setOffscreenPreRaster(true);
        s.setNeedInitialFocus(false);
        s.setCacheMode(isNetworkAvailable()
                ? WebSettings.LOAD_DEFAULT
                : WebSettings.LOAD_CACHE_ELSE_NETWORK);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new AndroidAuthBridge(), "AndroidAuthBridge");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    String[] resources = request.getResources();
                    boolean needsCamera = false;
                    if (resources != null) {
                        for (String res : resources) {
                            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                                needsCamera = true;
                                break;
                            }
                        }
                    }
                    if (!needsCamera) {
                        request.deny();
                        return;
                    }
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(resources);
                    } else {
                        pendingWebPermissionRequest = request;
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (uploadMessage != null) {
                    uploadMessage.onReceiveValue(null);
                    uploadMessage = null;
                }
                uploadMessage = filePathCallback;

                Intent takePictureIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                if (takePictureIntent.resolveActivity(getPackageManager()) != null) {
                    File photoFile = null;
                    try {
                        photoFile = File.createTempFile("JPEG_", ".jpg", getExternalCacheDir());
                    } catch (IOException ex) {
                        Log.e("MainActivity", "Error creating image file", ex);
                    }
                    if (photoFile != null) {
                        cameraImageUri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", photoFile);
                        takePictureIntent.putExtra(MediaStore.EXTRA_OUTPUT, cameraImageUri);
                    }
                }

                Intent contentSelectionIntent = new Intent(Intent.ACTION_GET_CONTENT);
                contentSelectionIntent.addCategory(Intent.CATEGORY_OPENABLE);
                contentSelectionIntent.setType("*/*");
                if (fileChooserParams.getAcceptTypes() != null && fileChooserParams.getAcceptTypes().length > 0) {
                    contentSelectionIntent.setType(fileChooserParams.getAcceptTypes()[0]);
                }

                Intent[] intentArray;
                if (takePictureIntent.resolveActivity(getPackageManager()) != null && cameraImageUri != null) {
                    intentArray = new Intent[]{takePictureIntent};
                } else {
                    intentArray = new Intent[0];
                }

                Intent chooserIntent = new Intent(Intent.ACTION_CHOOSER);
                chooserIntent.putExtra(Intent.EXTRA_INTENT, contentSelectionIntent);
                chooserIntent.putExtra(Intent.EXTRA_TITLE, "Selecciona una acción");
                chooserIntent.putExtra(Intent.EXTRA_INITIAL_INTENTS, intentArray);

                try {
                    fileChooserLauncher.launch(chooserIntent);
                } catch (ActivityNotFoundException e) {
                    uploadMessage.onReceiveValue(null);
                    uploadMessage = null;
                    return false;
                }
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String url = uri.toString();
                String scheme = uri.getScheme();

                if (scheme == null) return false;

                // 1. Manejo específico de WhatsApp (wa.me, api.whatsapp.com, whatsapp://, intent://)
                if (url.contains("wa.me") || url.contains("api.whatsapp.com") || "whatsapp".equalsIgnoreCase(scheme) || url.startsWith("intent:")) {
                    return handleWhatsAppOrExternalUrl(url, uri);
                }

                // 2. Manejo de esquemas comunes (tel:, mailto:, sms:)
                if ("tel".equalsIgnoreCase(scheme) || "mailto".equalsIgnoreCase(scheme) || "sms".equalsIgnoreCase(scheme)) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        startActivity(intent);
                        return true;
                    } catch (Exception e) {
                        Log.e("MainActivity", "Error abriendo esquema " + scheme, e);
                        return true;
                    }
                }

                return !("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme));
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (url != null) {
                    currentPageUrl = url;
                }
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                super.onPageCommitVisible(view, url);
                if (url != null) {
                    currentPageUrl = url;
                }
                // En cuanto el primer cuadro visible está listo en GPU, retirar el splash sin demoras artificiales
                splashHandler.postDelayed(MainActivity.this::hideSplash, 60);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null) {
                    currentPageUrl = url;
                }
                pageReady = true;
                flushCookiesAsync();
                hideSplash();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame() && !localFallbackShown) {
                    localFallbackShown = true;
                    pageReady = false;
                    currentPageUrl = LOCAL_URL;
                    view.loadUrl(LOCAL_URL);
                }
            }
        });
    }

    /**
     * Enruta enlaces de WhatsApp asegurando que abran la aplicación de WhatsApp Normal (com.whatsapp)
     * por defecto, o según la preferencia elegida por el usuario.
     */
    private boolean handleWhatsAppOrExternalUrl(String url, Uri uri) {
        try {
            // Si viene con formato intent:// explícito
            if (url.startsWith("intent:")) {
                try {
                    Intent intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                    if (intent != null) {
                        startActivity(intent);
                        return true;
                    }
                } catch (Exception ignored) {}
            }

            // Extraer teléfono y mensaje si vienen en wa.me, api.whatsapp.com o whatsapp://
            String phone = null;
            String text = null;

            if (url.contains("wa.me/")) {
                phone = uri.getPath();
                if (phone != null && phone.startsWith("/")) {
                    phone = phone.substring(1);
                }
                text = uri.getQueryParameter("text");
            } else if (url.contains("api.whatsapp.com/send") || "whatsapp".equalsIgnoreCase(uri.getScheme())) {
                phone = uri.getQueryParameter("phone");
                text = uri.getQueryParameter("text");
            }

            // Verificar si el enlace trae parámetro para forzar la app específica
            String targetAppParam = uri.getQueryParameter("app");
            boolean forceBusiness = "business".equalsIgnoreCase(targetAppParam) || "com.whatsapp.w4b".equalsIgnoreCase(targetAppParam);
            boolean forceChooser = "preguntar".equalsIgnoreCase(targetAppParam) || "chooser".equalsIgnoreCase(targetAppParam);

            String preferredPackage = forceBusiness ? "com.whatsapp.w4b" : "com.whatsapp";

            // Construir Intent directo a WhatsApp
            Intent waIntent = new Intent(Intent.ACTION_VIEW);
            StringBuilder sb = new StringBuilder("whatsapp://send");
            boolean hasParam = false;
            if (phone != null && !phone.isEmpty()) {
                sb.append("?phone=").append(phone);
                hasParam = true;
            }
            if (text != null && !text.isEmpty()) {
                sb.append(hasParam ? "&text=" : "?text=").append(Uri.encode(text));
            }
            waIntent.setData(Uri.parse(sb.toString()));

            if (forceChooser) {
                Intent chooser = Intent.createChooser(waIntent, "Selecciona WhatsApp");
                startActivity(chooser);
                return true;
            }

            // Intentar primero con la aplicación seleccionada (por defecto WhatsApp Normal: com.whatsapp)
            try {
                getPackageManager().getPackageInfo(preferredPackage, 0);
                waIntent.setPackage(preferredPackage);
                startActivity(waIntent);
                return true;
            } catch (Exception notFound) {
                // Si la preferida no está instalada, intentar con la alternativa
                String altPackage = "com.whatsapp".equals(preferredPackage) ? "com.whatsapp.w4b" : "com.whatsapp";
                try {
                    getPackageManager().getPackageInfo(altPackage, 0);
                    waIntent.setPackage(altPackage);
                    startActivity(waIntent);
                    return true;
                } catch (Exception notFoundAlt) {
                    // Si ninguna específica está instalada, abrir selector o navegador
                    waIntent.setPackage(null);
                    try {
                        startActivity(Intent.createChooser(waIntent, "Enviar con"));
                    } catch (Exception browserFallback) {
                        Intent browser = new Intent(Intent.ACTION_VIEW, uri);
                        startActivity(browser);
                    }
                    return true;
                }
            }
        } catch (Exception e) {
            Log.e("MainActivity", "Error procesando WhatsApp URL: " + url, e);
            try {
                Intent browser = new Intent(Intent.ACTION_VIEW, uri);
                startActivity(browser);
            } catch (Exception ignored) {}
            return true;
        }
    }

    private View createSplashView() {
        FrameLayout splash = new FrameLayout(this);
        splash.setBackgroundColor(Color.rgb(8, 18, 35));

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(dp(28), dp(28), dp(28), dp(28));

        FrameLayout.LayoutParams contentParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
        );
        splash.addView(content, contentParams);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.ic_launcher_source);
        logo.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        GradientDrawable glow = new GradientDrawable();
        glow.setShape(GradientDrawable.OVAL);
        glow.setColor(Color.argb(32, 37, 99, 235));
        logo.setBackground(glow);
        logo.setPadding(dp(10), dp(10), dp(10), dp(10));

        LinearLayout.LayoutParams logoParams = new LinearLayout.LayoutParams(dp(170), dp(170));
        logoParams.gravity = Gravity.CENTER_HORIZONTAL;
        content.addView(logo, logoParams);

        TextView title = new TextView(this);
        title.setText("Tu Bodeguita");
        title.setTextColor(Color.WHITE);
        title.setTextSize(30);
        title.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        titleParams.topMargin = dp(22);
        content.addView(title, titleParams);

        TextView subtitle = new TextView(this);
        subtitle.setText("de Confianza");
        subtitle.setTextColor(Color.rgb(34, 211, 238));
        subtitle.setTextSize(25);
        subtitle.setTypeface(Typeface.create("sans-serif", Typeface.BOLD_ITALIC));
        subtitle.setGravity(Gravity.CENTER);
        content.addView(subtitle, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView line = new TextView(this);
        line.setText("DULCES  •  CHOGUIS  •  SNACKS");
        line.setTextColor(Color.rgb(148, 163, 184));
        line.setTextSize(12);
        line.setLetterSpacing(0.14f);
        line.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lineParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lineParams.topMargin = dp(18);
        content.addView(line, lineParams);

        splash.setAlpha(1f);
        return splash;
    }

    private void hideSplash() {
        if (splashDismissed || splashView == null) return;
        splashDismissed = true;
        splashHandler.removeCallbacksAndMessages(null);

        final View target = splashView;
        splashView = null;

        target.animate()
                .alpha(0f)
                .setDuration(160)
                .setInterpolator(new AccelerateDecelerateInterpolator())
                .withEndAction(() -> {
                    target.setVisibility(View.GONE);
                    if (target.getParent() instanceof ViewGroup) {
                        ((ViewGroup) target.getParent()).removeView(target);
                    }
                })
                .start();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private boolean isTrustedAuthOrigin() {
        String url = currentPageUrl;
        if (url == null) return false;
        return url.startsWith("https://tubodeguitadeconfianza.vercel.app")
                || url.startsWith("file:///android_asset/www/");
    }

    private SecretKey getOrCreateVaultKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEYSTORE_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(KEYSTORE_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEYSTORE_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        keyGen.init(spec);
        return keyGen.generateKey();
    }

    private String encryptVaultValue(String plain) {
        if (plain == null || plain.isEmpty()) return "";
        try {
            SecretKey key = getOrCreateVaultKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(encrypted, 0, combined, iv.length, encrypted.length);
            return "v1:" + Base64.encodeToString(combined, Base64.NO_WRAP);
        } catch (Exception e) {
            Log.w("MainActivity", "KeyStore fallback en cifrado de credenciales", e);
            return "b64:" + Base64.encodeToString(plain.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        }
    }

    private String decryptVaultValue(String stored) {
        if (stored == null || stored.isEmpty()) return "";
        try {
            if (stored.startsWith("v1:")) {
                byte[] combined = Base64.decode(stored.substring(3), Base64.NO_WRAP);
                if (combined.length <= 12) return "";
                byte[] iv = new byte[12];
                byte[] cipherText = new byte[combined.length - 12];
                System.arraycopy(combined, 0, iv, 0, 12);
                System.arraycopy(combined, 12, cipherText, 0, cipherText.length);
                SecretKey key = getOrCreateVaultKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                byte[] plain = cipher.doFinal(cipherText);
                return new String(plain, StandardCharsets.UTF_8);
            }
            if (stored.startsWith("b64:")) {
                byte[] plain = Base64.decode(stored.substring(4), Base64.NO_WRAP);
                return new String(plain, StandardCharsets.UTF_8);
            }
        } catch (Exception e) {
            Log.w("MainActivity", "Error descifrando dato guardado", e);
        }
        return "";
    }

    private class AndroidAuthBridge {
        @JavascriptInterface
        public boolean saveCredentials(String userId, String password) {
            if (!isTrustedAuthOrigin()) return false;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit()
                        .putString(KEY_CRED_USER, encryptVaultValue(userId != null ? userId.trim() : ""))
                        .putString(KEY_CRED_PASS, encryptVaultValue(password != null ? password : ""))
                        .apply();
                return true;
            } catch (Exception e) {
                Log.w("MainActivity", "Error guardando credenciales", e);
                return false;
            }
        }

        @JavascriptInterface
        public String getCredentials() {
            if (!isTrustedAuthOrigin()) return "";
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String u = decryptVaultValue(prefs.getString(KEY_CRED_USER, ""));
                String p = decryptVaultValue(prefs.getString(KEY_CRED_PASS, ""));
                if (u.isEmpty() && p.isEmpty()) return "";
                JSONObject obj = new JSONObject();
                obj.put("id", u);
                obj.put("pass", p);
                return obj.toString();
            } catch (Exception e) {
                Log.w("MainActivity", "Error leyendo credenciales", e);
                return "";
            }
        }

        @JavascriptInterface
        public boolean clearCredentials() {
            if (!isTrustedAuthOrigin()) return false;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().remove(KEY_CRED_USER).remove(KEY_CRED_PASS).apply();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean saveSession(String sessionJson) {
            if (!isTrustedAuthOrigin()) return false;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                if (sessionJson == null || sessionJson.isEmpty()) {
                    prefs.edit().remove(KEY_SESSION_JSON).apply();
                } else {
                    prefs.edit().putString(KEY_SESSION_JSON, encryptVaultValue(sessionJson)).apply();
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String getSession() {
            if (!isTrustedAuthOrigin()) return "";
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                return decryptVaultValue(prefs.getString(KEY_SESSION_JSON, ""));
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean clearSession() {
            if (!isTrustedAuthOrigin()) return false;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().remove(KEY_SESSION_JSON).apply();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void notifyAppReady() {
            if (!isTrustedAuthOrigin()) return;
            runOnUiThread(MainActivity.this::hideSplash);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {}
    }

    @Override
    protected void onStop() {
        super.onStop();
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {}
    }

    @Override
    protected void onDestroy() {
        splashHandler.removeCallbacksAndMessages(null);
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {}
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
        }
        super.onDestroy();
    }
}
