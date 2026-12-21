package stack.lemon.quick;

import android.graphics.Color;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "LemonSystemUi")
public class LemonSystemUiPlugin extends Plugin {

    @PluginMethod
    public void setSystemBars(PluginCall call) {
        final String bgHex = call.getString("backgroundColor", "#1b1d23");
        final boolean isDark = "dark".equalsIgnoreCase(call.getString("theme", "dark"));

        if (getActivity() == null) {
            call.resolve();
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                int parsedColor = Color.parseColor(bgHex);
                Window window = getActivity().getWindow();
                View decorView = window.getDecorView();

                // Capacitor 9 SystemBars paints status/nav areas from decorView background
                decorView.setBackgroundColor(parsedColor);
                window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

                if (Build.VERSION.SDK_INT < 35) {
                    applyLegacyBarColors(window, parsedColor);
                }

                WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
                if (controller != null) {
                    // Light icons on dark bg -> appearanceLight = false; dark icons on light bg -> true
                    controller.setAppearanceLightStatusBars(!isDark);
                    controller.setAppearanceLightNavigationBars(!isDark);
                }
            } catch (Exception ignored) {
                // Keep app resilient if OEM rejects color change
            }
            call.resolve();
        });
    }

    @SuppressWarnings("deprecation")
    private void applyLegacyBarColors(Window window, int color) {
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);
    }
}
