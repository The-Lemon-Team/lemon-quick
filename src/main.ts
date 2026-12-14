import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { bootstrapApplication } from '@angular/platform-browser';
import { Capacitor } from '@capacitor/core';
import { provideLemonHeroesAssets } from '@lemon/universe-ui';
import { AppComponent } from './app/app.component';
import { identityInterceptor } from './app/core/identity.interceptor';

const isNativeShell =
  typeof window !== 'undefined' &&
  (Boolean((window as unknown as { __TAURI__?: unknown }).__TAURI__) || Capacitor.isNativePlatform());

const heroesAssetsBase = isNativeShell ? 'http://192.168.1.100:4250' : '/heroes-assets';

bootstrapApplication(AppComponent, {
  providers: [
    provideHttpClient(withInterceptors([identityInterceptor])),
    provideLemonHeroesAssets(heroesAssetsBase),
  ],
}).catch((err) => console.error(err));
