package com.byoc.career;

import android.content.Intent;
import android.os.Bundle;
import org.json.JSONObject;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        deliverSharedText(getIntent());
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        deliverSharedText(intent);
    }

    private void deliverSharedText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        CharSequence value = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (value == null || value.length() == 0 || getBridge() == null || getBridge().getWebView() == null) return;
        String escaped = JSONObject.quote(value.toString());
        android.webkit.WebView webView = getBridge().getWebView();
        Runnable dispatch = new Runnable() {
            private int attempts = 0;
            private int attempts = 0;
            @Override
            public void run() {
                if (webView.getProgress() < 100 && attempts++ < 100) {
                    webView.postDelayed(this, 100);
                    return;
                }
                webView.evaluateJavascript(
                    "window.__BYOC_SHARED_TEXT__=" + escaped + ";window.dispatchEvent(new CustomEvent('byoc-shared-text',{detail:{text:" + escaped + "}}));", null);
            }
        };
        webView.post(dispatch);
    }
}
