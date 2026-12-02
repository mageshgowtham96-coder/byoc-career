package com.byoc.career;

import android.content.Intent;
import android.os.Bundle;
import java.util.Locale;
import org.json.JSONObject;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setIntent(getIntent());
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

        CharSequence sharedText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        CharSequence sharedSubject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        String body = sharedText == null ? "" : sharedText.toString().trim();
        String subject = sharedSubject == null ? "" : sharedSubject.toString().trim();
        if (!subject.isEmpty() && !body.toLowerCase(Locale.ROOT).contains(subject.toLowerCase(Locale.ROOT))) {
            body = body.isEmpty() ? subject : subject + "\n" + body;
        }
        if (body.isEmpty() || getBridge() == null || getBridge().getWebView() == null) return;

        String escaped = JSONObject.quote(body);
        android.webkit.WebView webView = getBridge().getWebView();
        Runnable dispatch = new Runnable() {
            private int attempts = 0;
            @Override
            public void run() {
                if (webView.getProgress() < 100 && attempts++ < 100) {
                    webView.postDelayed(this, 100);
                    return;
                }
                webView.evaluateJavascript(
                    "window.__BYOC_SHARED_TEXT__=" + escaped + ";window.dispatchEvent(new CustomEvent('byoc-shared-text',{detail:{text:" + escaped + "}}));",
                    null
                );
            }
        };
        webView.post(dispatch);
    }
}
