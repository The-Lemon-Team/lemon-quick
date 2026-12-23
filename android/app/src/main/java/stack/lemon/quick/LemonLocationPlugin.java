package stack.lemon.quick;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

@CapacitorPlugin(
    name = "LemonLocation",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        )
    }
)
public class LemonLocationPlugin extends Plugin {

    private static final long DEFAULT_TIMEOUT_MS = 10_000L;
    private static final long FRESH_CACHE_MAX_AGE_MS = 25_000L;
    private static final float FRESH_CACHE_MAX_ACCURACY_M = 45f;
    private static final long GEOCODER_TIMEOUT_MS = 3_500L;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void checkLocationPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("location", resolvePermissionString());
        ret.put("servicesEnabled", isAnyProviderEnabled());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (hasAnyLocationPermission()) {
            JSObject ret = new JSObject();
            ret.put("location", "granted");
            ret.put("servicesEnabled", isAnyProviderEnabled());
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("location", call, "permissionOnlyCallback");
    }

    @PermissionCallback
    private void permissionOnlyCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("location", resolvePermissionString());
        ret.put("servicesEnabled", isAnyProviderEnabled());
        call.resolve(ret);
    }

    @PluginMethod
    public void getCurrentPosition(PluginCall call) {
        if (!hasAnyLocationPermission()) {
            requestPermissionForAlias("location", call, "positionPermsCallback");
            return;
        }
        fetchPositionInternal(call);
    }

    @PermissionCallback
    private void positionPermsCallback(PluginCall call) {
        if (!hasAnyLocationPermission()) {
            call.reject("Нет разрешения на доступ к геолокации", "PERMISSION_DENIED");
            return;
        }
        fetchPositionInternal(call);
    }

    @PluginMethod
    public void reverseGeocode(PluginCall call) {
        Double lat = call.getDouble("lat");
        Double lon = call.getDouble("lon");
        if (lat == null || lon == null || !Double.isFinite(lat) || !Double.isFinite(lon)) {
            call.reject("Invalid coordinates", "INVALID_COORDS");
            return;
        }
        executor.execute(() -> {
            PlaceInfo info = resolvePlaceName(lat, lon);
            JSObject ret = new JSObject();
            if (info.label != null) ret.put("label", info.label);
            if (info.country != null) ret.put("country", info.country);
            call.resolve(ret);
        });
    }

    @SuppressLint("MissingPermission")
    private void fetchPositionInternal(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Контекст Android недоступен", "UNAVAILABLE");
            return;
        }

        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            call.reject("Служба геолокации недоступна", "UNAVAILABLE");
            return;
        }

        long timeoutMs = Math.max(3_000L, Math.min(25_000L, call.getInt("timeoutMs", (int) DEFAULT_TIMEOUT_MS)));
        boolean forceFresh = Boolean.TRUE.equals(call.getBoolean("forceFresh", false));
        boolean withGeocode = !Boolean.FALSE.equals(call.getBoolean("reverseGeocode", true));

        List<String> providers = resolveEnabledProviders(lm);
        Location cached = findBestLastKnown(lm);

        if (!forceFresh && cached != null && isFreshEnough(cached)) {
            finishWithLocation(call, cached, true, withGeocode);
            return;
        }

        if (providers.isEmpty()) {
            if (cached != null) {
                finishWithLocation(call, cached, true, withGeocode);
                return;
            }
            call.reject("Геолокация на телефоне отключена. Включите GPS/Местоположение.", "SERVICES_DISABLED");
            return;
        }

        AtomicBoolean settled = new AtomicBoolean(false);
        List<CancellationSignal> signals = new ArrayList<>();
        List<LocationListener> listeners = new ArrayList<>();
        AtomicReference<Location> bestReceived = new AtomicReference<>(null);

        Runnable cleanup = () -> {
            for (CancellationSignal sig : signals) {
                try {
                    sig.cancel();
                } catch (Exception ignored) {
                }
            }
            for (LocationListener listener : listeners) {
                try {
                    lm.removeUpdates(listener);
                } catch (Exception ignored) {
                }
            }
        };

        Runnable timeoutTask = () -> {
            if (!settled.compareAndSet(false, true)) return;
            cleanup.run();
            Location fallback = bestReceived.get();
            if (fallback == null) {
                fallback = cached;
            }
            if (fallback != null) {
                finishWithLocation(call, fallback, fallback == cached, withGeocode);
            } else {
                call.reject("Не удалось определить координаты за отведённое время. Проверьте GPS.", "TIMEOUT");
            }
        };

        mainHandler.postDelayed(timeoutTask, timeoutMs);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            for (String provider : providers) {
                CancellationSignal signal = new CancellationSignal();
                signals.add(signal);
                try {
                    lm.getCurrentLocation(provider, signal, executor, (location) -> {
                        if (location == null) return;
                        updateBest(bestReceived, location);
                        if (shouldAcceptImmediately(location, provider, providers)) {
                            if (settled.compareAndSet(false, true)) {
                                mainHandler.removeCallbacks(timeoutTask);
                                mainHandler.post(cleanup);
                                finishWithLocation(call, location, false, withGeocode);
                            }
                        }
                    });
                } catch (Exception ignored) {
                    // Try remaining providers or cached fallback on timeout
                }
            }
        } else {
            mainHandler.post(() -> {
                for (String provider : providers) {
                    LocationListener listener = new LocationListener() {
                        @Override
                        public void onLocationChanged(@NonNull Location location) {
                            updateBest(bestReceived, location);
                            if (settled.compareAndSet(false, true)) {
                                mainHandler.removeCallbacks(timeoutTask);
                                cleanup.run();
                                finishWithLocation(call, location, false, withGeocode);
                            }
                        }

                        @Override
                        public void onStatusChanged(String p, int status, Bundle extras) {}

                        @Override
                        public void onProviderEnabled(@NonNull String p) {}

                        @Override
                        public void onProviderDisabled(@NonNull String p) {}
                    };
                    listeners.add(listener);
                    try {
                        lm.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper());
                    } catch (Exception ignored) {
                    }
                }
            });
        }
    }

    private boolean shouldAcceptImmediately(Location location, String provider, List<String> providers) {
        if (providers.size() <= 1) return true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && LocationManager.FUSED_PROVIDER.equals(provider)) {
            return true;
        }
        if (LocationManager.GPS_PROVIDER.equals(provider)) return true;
        return !location.hasAccuracy() || location.getAccuracy() <= 80f;
    }

    private void updateBest(AtomicReference<Location> ref, Location candidate) {
        Location current = ref.get();
        if (current == null || isBetterLocation(candidate, current)) {
            ref.set(candidate);
        }
    }

    private void finishWithLocation(PluginCall call, Location location, boolean cached, boolean withGeocode) {
        executor.execute(() -> {
            double lat = location.getLatitude();
            double lon = location.getLongitude();
            PlaceInfo place = withGeocode ? resolvePlaceName(lat, lon) : new PlaceInfo(null, null);

            JSObject ret = new JSObject();
            ret.put("lat", round5(lat));
            ret.put("lon", round5(lon));
            if (location.hasAccuracy()) {
                ret.put("accuracy", Math.round(location.getAccuracy()));
            }
            if (location.getProvider() != null) {
                ret.put("provider", location.getProvider());
            }
            ret.put("timestamp", location.getTime());
            ret.put("cached", cached);
            if (place.label != null) {
                ret.put("label", place.label);
            }
            if (place.country != null) {
                ret.put("country", place.country);
            }
            call.resolve(ret);
        });
    }

    @SuppressLint("MissingPermission")
    private Location findBestLastKnown(LocationManager lm) {
        List<String> candidates = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            candidates.add(LocationManager.FUSED_PROVIDER);
        }
        candidates.add(LocationManager.GPS_PROVIDER);
        candidates.add(LocationManager.NETWORK_PROVIDER);
        candidates.add(LocationManager.PASSIVE_PROVIDER);

        Location best = null;
        for (String provider : candidates) {
            try {
                Location loc = lm.getLastKnownLocation(provider);
                if (loc != null && (best == null || isBetterLocation(loc, best))) {
                    best = loc;
                }
            } catch (Exception ignored) {
            }
        }
        return best;
    }

    private List<String> resolveEnabledProviders(LocationManager lm) {
        List<String> result = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                if (lm.isProviderEnabled(LocationManager.FUSED_PROVIDER)) {
                    result.add(LocationManager.FUSED_PROVIDER);
                    return result;
                }
            } catch (Exception ignored) {
            }
        }
        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                result.add(LocationManager.GPS_PROVIDER);
            }
        } catch (Exception ignored) {
        }
        try {
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                result.add(LocationManager.NETWORK_PROVIDER);
            }
        } catch (Exception ignored) {
        }
        return result;
    }

    private boolean isFreshEnough(Location loc) {
        long ageMs = Math.max(0L, System.currentTimeMillis() - loc.getTime());
        if (ageMs > FRESH_CACHE_MAX_AGE_MS) return false;
        return !loc.hasAccuracy() || loc.getAccuracy() <= FRESH_CACHE_MAX_ACCURACY_M;
    }

    private boolean isBetterLocation(Location candidate, Location current) {
        long timeDelta = candidate.getTime() - current.getTime();
        boolean isSignificantlyNewer = timeDelta > 60_000L;
        boolean isSignificantlyOlder = timeDelta < -60_000L;
        if (isSignificantlyNewer) return true;
        if (isSignificantlyOlder) return false;

        float accDelta = candidate.getAccuracy() - current.getAccuracy();
        if (accDelta < 0f) return true;
        return timeDelta > 0L && accDelta <= 25f;
    }

    private PlaceInfo resolvePlaceName(double lat, double lon) {
        Context context = getContext();
        if (context == null || !Geocoder.isPresent()) {
            return new PlaceInfo(null, null);
        }
        try {
            Geocoder geocoder = new Geocoder(context, Locale.getDefault());
            Address addr = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                CountDownLatch latch = new CountDownLatch(1);
                AtomicReference<Address> ref = new AtomicReference<>(null);
                geocoder.getFromLocation(lat, lon, 1, new Geocoder.GeocodeListener() {
                    @Override
                    public void onGeocode(@NonNull List<Address> addresses) {
                        if (!addresses.isEmpty()) {
                            ref.set(addresses.get(0));
                        }
                        latch.countDown();
                    }

                    @Override
                    public void onError(String errorMessage) {
                        latch.countDown();
                    }
                });
                latch.await(GEOCODER_TIMEOUT_MS, TimeUnit.MILLISECONDS);
                addr = ref.get();
            } else {
                @SuppressWarnings("deprecation")
                List<Address> list = geocoder.getFromLocation(lat, lon, 1);
                if (list != null && !list.isEmpty()) {
                    addr = list.get(0);
                }
            }
            if (addr == null) return new PlaceInfo(null, null);
            return formatAddress(addr);
        } catch (Exception ignored) {
            return new PlaceInfo(null, null);
        }
    }

    private PlaceInfo formatAddress(Address addr) {
        String country = cleanPart(addr.getCountryName());
        String city = cleanPart(addr.getLocality());
        if (city == null) city = cleanPart(addr.getSubAdminArea());
        if (city == null) city = cleanPart(addr.getAdminArea());

        String street = cleanPart(addr.getThoroughfare());
        String house = cleanPart(addr.getSubThoroughfare());
        String streetFull = null;
        if (street != null) {
            streetFull = house != null ? street + ", " + house : street;
        } else {
            String feature = cleanPart(addr.getFeatureName());
            if (feature != null
                    && !feature.equalsIgnoreCase(city)
                    && !feature.equalsIgnoreCase(country)
                    && !feature.matches("^[0-9\\s/-]+$")) {
                streetFull = feature;
            }
        }

        String label;
        if (city != null && streetFull != null && !streetFull.equalsIgnoreCase(city)) {
            label = city + ", " + streetFull;
        } else if (city != null) {
            label = city;
        } else if (streetFull != null) {
            label = streetFull;
        } else {
            label = cleanPart(addr.getAdminArea());
        }

        if (label != null && label.length() > 120) {
            label = label.substring(0, 120).trim();
        }
        if (country != null && country.length() > 80) {
            country = country.substring(0, 80).trim();
        }
        return new PlaceInfo(label, country);
    }

    private String cleanPart(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private boolean hasAnyLocationPermission() {
        Context context = getContext();
        if (context == null) return false;
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private String resolvePermissionString() {
        if (hasAnyLocationPermission()) return "granted";
        PermissionState state = getPermissionState("location");
        if (state == PermissionState.DENIED) return "denied";
        return "prompt";
    }

    private boolean isAnyProviderEnabled() {
        Context context = getContext();
        if (context == null) return false;
        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return false;
        return !resolveEnabledProviders(lm).isEmpty();
    }

    private double round5(double value) {
        return Math.round(value * 100_000.0) / 100_000.0;
    }

    private static final class PlaceInfo {
        final String label;
        final String country;

        PlaceInfo(String label, String country) {
            this.label = label;
            this.country = country;
        }
    }
}
