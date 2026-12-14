import { ChangeDetectionStrategy, Component, OnInit, effect, inject } from '@angular/core';
import { BoardSidebarComponent } from './components/board-sidebar/board-sidebar.component';
import { ChatStageComponent } from './components/chat-stage/chat-stage.component';
import { CosmicTubeComponent } from './components/cosmic-tube/cosmic-tube.component';
import { MobileView, ServerEnvKey } from './core/chat-types';
import { ChatWorkspaceStore } from './core/chat-workspace.store';
import { EnvironmentService } from './core/environment.service';
import { IdentityService } from './core/identity.service';
import { MobileBridgeService } from './core/mobile-bridge.service';
import { NatsBusService } from './core/nats-bus.service';
import { ThemeModeService } from './core/theme-mode.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [BoardSidebarComponent, ChatStageComponent, CosmicTubeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
})
export class AppComponent implements OnInit {
  readonly store = inject(ChatWorkspaceStore);
  readonly bus = inject(NatsBusService);
  readonly identity = inject(IdentityService);
  readonly env = inject(EnvironmentService);
  readonly themeMode = inject(ThemeModeService);
  readonly mobile = inject(MobileBridgeService);

  constructor() {
    effect(() => {
      void this.mobile.syncStatusBar(this.themeMode.theme());
    });
  }

  ngOnInit(): void {
    void this.store.init();
  }

  onEnvChange(key: ServerEnvKey): void {
    this.env.setEnv(key);
    void this.store.reloadAll();
  }

  onSelectBoard(slug: string): void {
    void this.store.selectBoard(slug);
    if (this.mobile.isMobileMode()) {
      void this.mobile.tapHaptic('light');
      this.mobile.setView('chat');
    }
  }

  onToggleTube(): void {
    if (this.mobile.isMobileMode()) {
      void this.mobile.tapHaptic('light');
      this.mobile.setView(this.mobile.mobileView() === 'tube' ? 'chat' : 'tube');
      return;
    }
    this.themeMode.toggleTube();
  }

  setMobileView(view: MobileView): void {
    void this.mobile.tapHaptic('light');
    this.mobile.setView(view);
  }
}
