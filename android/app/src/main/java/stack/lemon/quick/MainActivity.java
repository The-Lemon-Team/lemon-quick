package stack.lemon.quick;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LemonNotificationsPlugin.class);
        registerPlugin(LemonSharePlugin.class);
        registerPlugin(LemonSystemUiPlugin.class);
        registerPlugin(LemonLocationPlugin.class);
        super.onCreate(savedInstanceState);
        dispatchBoardIntent(getIntent(), false);
        dispatchShareIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchBoardIntent(intent, true);
        dispatchShareIntent(intent, true);
    }

    private void dispatchBoardIntent(Intent intent, boolean notifyJs) {
        if (intent == null) return;
        String boardSlug = intent.getStringExtra("boardSlug");
        if (boardSlug == null || boardSlug.trim().isEmpty()) return;
        String cleanSlug = boardSlug.trim();
        intent.removeExtra("boardSlug");
        if (notifyJs && this.bridge != null) {
            String escaped = JSObject.quote(cleanSlug);
            this.bridge.triggerWindowJSEvent("lemonOpenBoardFromNotification", "{\"boardSlug\":" + escaped + "}");
        } else {
            LemonNotificationsPlugin.setPendingBoardSlug(cleanSlug);
        }
    }

    private void dispatchShareIntent(Intent intent, boolean notifyJs) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action)) return;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return;

        CharSequence textSeq = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        CharSequence subjectSeq = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        if (subjectSeq == null) {
            subjectSeq = intent.getCharSequenceExtra(Intent.EXTRA_TITLE);
        }

        String text = textSeq != null ? textSeq.toString().trim() : "";
        String subject = subjectSeq != null ? subjectSeq.toString().trim() : "";
        if (text.isEmpty() && subject.isEmpty()) return;

        LemonSharePlugin.setPendingShare(text, subject);
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_SUBJECT);
        intent.removeExtra(Intent.EXTRA_TITLE);

        if (notifyJs && this.bridge != null) {
            String payloadJson = "{\"receivedAt\":" + System.currentTimeMillis() + "}";
            this.bridge.triggerWindowJSEvent("lemonSharedLinkReceived", payloadJson);
        }
    }
}
