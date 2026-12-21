package stack.lemon.quick;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "LemonShare")
public class LemonSharePlugin extends Plugin {

    private static final Object LOCK = new Object();
    private static JSObject pendingShare = null;

    public static void setPendingShare(String text, String subject) {
        String cleanText = text != null ? text.trim() : "";
        String cleanSubject = subject != null ? subject.trim() : "";
        if (cleanText.isEmpty() && cleanSubject.isEmpty()) {
            return;
        }
        JSObject payload = new JSObject();
        payload.put("text", cleanText);
        payload.put("subject", cleanSubject);
        payload.put("receivedAt", System.currentTimeMillis());
        synchronized (LOCK) {
            pendingShare = payload;
        }
    }

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        JSObject payload;
        synchronized (LOCK) {
            payload = pendingShare;
            pendingShare = null;
        }
        JSObject ret = new JSObject();
        if (payload != null) {
            ret.put("hasShare", true);
            ret.put("text", payload.getString("text", ""));
            ret.put("subject", payload.getString("subject", ""));
            ret.put("receivedAt", payload.optLong("receivedAt", 0L));
        } else {
            ret.put("hasShare", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void readClipboardText(PluginCall call) {
        JSObject ret = new JSObject();
        Context context = getContext();
        if (context == null) {
            ret.put("text", "");
            call.resolve(ret);
            return;
        }
        try {
            ClipboardManager cm = (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip()) {
                ClipData clip = cm.getPrimaryClip();
                if (clip != null && clip.getItemCount() > 0) {
                    CharSequence coerced = clip.getItemAt(0).coerceToText(context);
                    ret.put("text", coerced != null ? coerced.toString().trim() : "");
                    call.resolve(ret);
                    return;
                }
            }
        } catch (Exception ignored) {
            // Fall through with empty string
        }
        ret.put("text", "");
        call.resolve(ret);
    }
}
