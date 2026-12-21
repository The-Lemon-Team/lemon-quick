package stack.lemon.quick;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "LemonNotifications",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class LemonNotificationsPlugin extends Plugin {

    private static final String CHANNEL_ID = "lemon_quick_updates";
    private static final String CHANNEL_NAME = "Обновления досок";
    private static final int SUMMARY_NOTIFICATION_ID = 4270;
    private static final Object PENDING_LOCK = new Object();
    private static String pendingBoardSlug = null;

    public static void setPendingBoardSlug(String slug) {
        if (slug == null || slug.trim().isEmpty()) return;
        synchronized (PENDING_LOCK) {
            pendingBoardSlug = slug.trim();
        }
    }

    @PluginMethod
    public void consumePendingBoardSlug(PluginCall call) {
        String slug;
        synchronized (PENDING_LOCK) {
            slug = pendingBoardSlug;
            pendingBoardSlug = null;
        }
        JSObject ret = new JSObject();
        ret.put("boardSlug", slug != null ? slug : "");
        call.resolve(ret);
    }

    @Override
    public void load() {
        ensureChannel();
    }

    @PluginMethod
    public void checkNotificationPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("display", resolveDisplayState());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject ret = new JSObject();
            ret.put("display", resolveDisplayState());
            call.resolve(ret);
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("display", "granted");
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("display", resolveDisplayState());
        call.resolve(ret);
    }

    @PluginMethod
    public void notifyUpdates(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.resolve();
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("posted", false);
            ret.put("reason", "permission_denied");
            call.resolve(ret);
            return;
        }

        ensureChannel();

        String title = call.getString("title", "Lemon Quick: новые записи");
        String body = call.getString("body", "Появились новые сообщения");
        String boardSlug = call.getString("boardSlug", "");
        int count = call.getInt("count", 1);
        JSArray lines = call.getArray("lines");

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (boardSlug != null && !boardSlug.isEmpty()) {
            launchIntent.putExtra("boardSlug", boardSlug);
        }

        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            SUMMARY_NOTIFICATION_ID,
            launchIntent,
            pendingFlags
        );

        int iconRes = context.getApplicationInfo().icon;
        if (iconRes == 0) {
            iconRes = android.R.drawable.ic_dialog_info;
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(iconRes)
            .setContentTitle(title)
            .setContentText(body)
            .setNumber(Math.max(1, count))
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(contentIntent);

        if (lines != null && lines.length() > 1) {
            NotificationCompat.InboxStyle inbox = new NotificationCompat.InboxStyle()
                .setBigContentTitle(title);
            int maxLines = Math.min(lines.length(), 6);
            for (int i = 0; i < maxLines; i++) {
                String line = lines.optString(i, "").trim();
                if (!line.isEmpty()) {
                    inbox.addLine(line);
                }
            }
            if (lines.length() > maxLines) {
                inbox.setSummaryText("+" + (lines.length() - maxLines) + " ещё");
            }
            builder.setStyle(inbox);
        } else {
            builder.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        }

        try {
            NotificationManagerCompat.from(context).notify(SUMMARY_NOTIFICATION_ID, builder.build());
            JSObject ret = new JSObject();
            ret.put("posted", true);
            call.resolve(ret);
        } catch (SecurityException ex) {
            JSObject ret = new JSObject();
            ret.put("posted", false);
            ret.put("reason", "security_exception");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void clearAll(PluginCall call) {
        Context context = getContext();
        if (context != null) {
            NotificationManagerCompat.from(context).cancel(SUMMARY_NOTIFICATION_ID);
        }
        call.resolve();
    }

    private String resolveDisplayState() {
        Context context = getContext();
        if (context == null) return "prompt";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            PermissionState state = getPermissionState("notifications");
            if (state == PermissionState.GRANTED) {
                return NotificationManagerCompat.from(context).areNotificationsEnabled() ? "granted" : "denied";
            }
            return state.toString();
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled() ? "granted" : "denied";
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        Context context = getContext();
        if (context == null) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Уведомления о новых записях на досках после возврата в приложение");
        manager.createNotificationChannel(channel);
    }
}
