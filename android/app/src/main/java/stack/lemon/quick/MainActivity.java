package stack.lemon.quick;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LemonNotificationsPlugin.class);
        super.onCreate(savedInstanceState);
        dispatchBoardIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchBoardIntent(intent);
    }

    private void dispatchBoardIntent(Intent intent) {
        if (intent == null || this.bridge == null) return;
        String boardSlug = intent.getStringExtra("boardSlug");
        if (boardSlug == null || boardSlug.trim().isEmpty()) return;
        String escaped = JSObject.quote(boardSlug.trim());
        this.bridge.triggerWindowJSEvent("lemonOpenBoardFromNotification", "{\"boardSlug\":" + escaped + "}");
    }
}
