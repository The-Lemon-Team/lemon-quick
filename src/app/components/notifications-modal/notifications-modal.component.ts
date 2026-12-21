import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, output, signal } from '@angular/core';
import { ActorAvatarComponent } from '@lemon/universe-ui';
import { BoardDeltaEntry, UpdateNotificationItem } from '../../core/chat-types';
import { MobileBridgeService } from '../../core/mobile-bridge.service';
import { UpdatesDeltaService } from '../../core/updates-delta.service';

type ModalTab = 'notifications' | 'deltas';

@Component({
  selector: 'app-notifications-modal',
  standalone: true,
  imports: [ActorAvatarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notifications-modal.component.html',
})
export class NotificationsModalComponent implements OnDestroy {
  readonly updates = inject(UpdatesDeltaService);
  readonly mobile = inject(MobileBridgeService);

  readonly close = output<void>();
  readonly openBoard = output<{ boardSlug: string; noteId?: string }>();
  readonly checkNow = output<void>();

  readonly activeTab = signal<ModalTab>('notifications');
  private readonly unsubBack = this.mobile.registerPriorityBackHandler(() => {
    this.close.emit();
    return true;
  }, 110);

  readonly notifications = computed<UpdateNotificationItem[]>(() => this.updates.notifications());
  readonly deltaBoards = computed<BoardDeltaEntry[]>(() => this.updates.deltaBoardList());
  readonly syncStatus = computed(() => this.updates.syncStatus());

  readonly reasonLabel = computed(() => {
    const r = this.syncStatus().lastReason;
    switch (r) {
      case 'resume':
        return 'после раскрытия';
      case 'reconnect':
        return 'восстановление сети';
      case 'poll':
        return 'автопроверка';
      case 'manual':
        return 'вручную';
      case 'init':
        return 'запуск';
      default:
        return 'ожидание';
    }
  });

  formatCheckedTime(iso: string | null): string {
    if (!iso) return 'ещё не проверялось';
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return '—';
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  formatRelativeTime(iso: string): string {
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return '';
    const diffMs = Math.max(0, Date.now() - ts);
    const min = Math.floor(diffMs / 60_000);
    if (min < 1) return 'только что';
    if (min < 60) return `${min} мин назад`;
    const hours = Math.floor(min / 60);
    if (hours < 24) return `${hours} ч назад`;
    const d = new Date(ts);
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  formatAwayDuration(ms: number | null): string | null {
    if (!ms || ms < 1_000) return null;
    const sec = Math.round(ms / 1_000);
    if (sec < 60) return `${sec}с в фоне`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}м в фоне`;
    const h = Math.floor(min / 60);
    return `${h}ч ${min % 60}м в фоне`;
  }

  onOpenNotification(item: UpdateNotificationItem): void {
    this.updates.markNotificationRead(item.id);
    this.openBoard.emit({ boardSlug: item.boardSlug, noteId: item.noteId });
  }

  onOpenDeltaBoard(entry: BoardDeltaEntry): void {
    this.openBoard.emit({ boardSlug: entry.boardSlug, noteId: entry.newNoteIds[0] });
  }

  onRequestPermission(): void {
    void this.updates.requestNativePermission();
  }

  ngOnDestroy(): void {
    this.unsubBack();
  }
}
