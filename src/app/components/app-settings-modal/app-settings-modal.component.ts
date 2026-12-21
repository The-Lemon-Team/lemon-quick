import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { BoardFolderView } from '@lemon/boards-sdk';
import { ThemeMode, ThemePaletteId } from '@lemon/themes';
import { ServerEnvKey, ServerEnvOption } from '../../core/chat-types';
import { MobileBridgeService } from '../../core/mobile-bridge.service';
import {
  DEFAULT_SIDEBAR_WIDTH,
  FolderLayoutMode,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
} from '../../core/theme-mode.service';
import { UpdatesDeltaService } from '../../core/updates-delta.service';

@Component({
  selector: 'app-settings-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app-settings-modal.component.html',
})
export class AppSettingsModalComponent {
  readonly updates = inject(UpdatesDeltaService);
  readonly mobile = inject(MobileBridgeService);

  readonly folderLayout = input<FolderLayoutMode>('rail');
  readonly sidebarWidth = input(DEFAULT_SIDEBAR_WIDTH);
  readonly palette = input<ThemePaletteId>('atom');
  readonly themeMode = input<ThemeMode>('dark');
  readonly alwaysOnTop = input(false);
  readonly compact = input(false);
  readonly showPinButton = input(false);
  readonly mobileMode = input(false);
  readonly envKey = input<ServerEnvKey>('proxy');
  readonly envOptions = input<readonly ServerEnvOption[]>([]);
  readonly folders = input<BoardFolderView[]>([]);

  readonly minWidth = MIN_SIDEBAR_WIDTH;
  readonly maxWidth = MAX_SIDEBAR_WIDTH;
  readonly defaultWidth = DEFAULT_SIDEBAR_WIDTH;

  readonly close = output<void>();
  readonly folderLayoutChange = output<FolderLayoutMode>();
  readonly sidebarWidthChange = output<number>();
  readonly resetSidebarWidth = output<void>();
  readonly togglePalette = output<void>();
  readonly toggleThemeMode = output<void>();
  readonly toggleAlwaysOnTop = output<void>();
  readonly toggleCompact = output<void>();
  readonly envChange = output<ServerEnvKey>();
  readonly editFolder = output<string>();
  readonly checkUpdatesNow = output<void>();

  onWidthSlider(event: Event): void {
    const val = Number((event.target as HTMLInputElement).value);
    if (Number.isFinite(val)) {
      this.sidebarWidthChange.emit(val);
    }
  }
}
