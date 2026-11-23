package bj.konect.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * KÓNÉCT pour Android : l'application web du serveur (https://DOMAINE/app/) dans une fenêtre dédiée.
 * Les mises à jour du site arrivent donc sans republier l'application.
 * Seules les pages de KÓNÉCT et la page de paiement FedaPay s'ouvrent ici ; les autres liens
 * (WhatsApp, appel, cartes, réseaux sociaux) s'ouvrent dans les applications du téléphone.
 * Caméra (QR de remise) et position (courses) sont demandées au téléphone, et accordées seulement à KÓNÉCT.
 */
public class MainActivity extends Activity {
    static final int PICK_FILE = 7;
    static final int ASK_CAMERA = 8;
    static final int ASK_LOCATION = 9;

    WebView web;
    String home;
    String host;
    ValueCallback<Uri[]> pendingFiles;
    PermissionRequest pendingCamera;
    String pendingGeoOrigin;
    GeolocationPermissions.Callback pendingGeo;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        home = getString(R.string.app_url);
        host = Uri.parse(home).getHost();
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#f6f2f1"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " KonectAndroid/" + getString(R.string.app_version));
        web.setWebViewClient(new WebViewClient() {
            // Variante à chaîne : appelée par toutes les versions d'Android (la variante à WebResourceRequest y renvoie).
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return openOutside(Uri.parse(url));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showOffline();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                boolean ours = request.getOrigin() != null && host.equals(request.getOrigin().getHost());
                boolean video = false;
                for (String r : request.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) video = true;
                if (!ours || !video) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                } else {
                    if (pendingCamera != null) pendingCamera.deny();
                    pendingCamera = request;
                    requestPermissions(new String[] { Manifest.permission.CAMERA }, ASK_CAMERA);
                }
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!host.equals(Uri.parse(origin).getHost())) {
                    callback.invoke(origin, false, false);
                    return;
                }
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false);
                } else {
                    pendingGeoOrigin = origin;
                    pendingGeo = callback;
                    requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, ASK_LOCATION);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                    return true;
                } catch (ActivityNotFoundException e) {
                    pendingFiles = null;
                    return false;
                }
            }
        });
        // La page ne passe jamais sous la barre d'état, la barre de navigation ou le clavier.
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.parseColor("#231619"));
        frame.addView(web);
        frame.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
                return insets.consumeSystemWindowInsets();
            }
        });
        frame.setFitsSystemWindows(false);
        setContentView(frame);
        if (state != null) web.restoreState(state);
        else web.loadUrl(startUrl(getIntent()));
    }

    /** Un lien https://DOMAINE/... (QR de remise, facture partagée) ouvre la bonne page ; sinon l'accueil de l'application. */
    String startUrl(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data != null && "https".equals(data.getScheme()) && host.equals(data.getHost())) return data.toString();
        return home;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri data = intent.getData();
        if (data != null) web.loadUrl(startUrl(intent));
    }

    boolean inside(Uri url) {
        String h = url.getHost();
        if (h == null || !"https".equals(url.getScheme())) return false;
        // Page de paiement Mobile Money de FedaPay : elle revient ensuite sur KÓNÉCT.
        return h.equals(host) || h.equals("fedapay.com") || h.endsWith(".fedapay.com");
    }

    boolean openOutside(Uri url) {
        if (inside(url)) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url));
        } catch (ActivityNotFoundException e) {
            // Aucune application du téléphone ne sait ouvrir ce lien.
        }
        return true;
    }

    void showOffline() {
        String page = "<!doctype html><html lang=fr><meta name=viewport content='width=device-width,initial-scale=1'>"
            + "<body style='margin:0;font-family:sans-serif;background:#f6f2f1;color:#231619;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center'>"
            + "<div style='padding:24px'><h1 style='font-size:22px;color:#6b1a2c'>Pas de connexion</h1>"
            + "<p style='color:#6c5a5e'>Vérifiez votre réseau, puis réessayez.</p>"
            + "<a href='" + home + "' style='display:inline-block;margin-top:12px;padding:14px 26px;border-radius:999px;background:#6b1a2c;color:#fff;text-decoration:none;font-weight:700'>Réessayer</a></div></body></html>";
        web.loadDataWithBaseURL(home, page, "text/html", "utf-8", home);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == PICK_FILE && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            pendingFiles = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (code == ASK_CAMERA && pendingCamera != null) {
            if (granted) pendingCamera.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
            else pendingCamera.deny();
            pendingCamera = null;
            return;
        }
        if (code == ASK_LOCATION && pendingGeo != null) {
            boolean any = false;
            for (int r : results) if (r == PackageManager.PERMISSION_GRANTED) any = true;
            pendingGeo.invoke(pendingGeoOrigin, any, false);
            pendingGeo = null;
            pendingGeoOrigin = null;
            return;
        }
        super.onRequestPermissionsResult(code, perms, results);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }
}
