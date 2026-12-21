import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { BoardView } from '@lemon/boards-sdk';
import { CloudSelectOption, CloudThemedSelectComponent } from '@lemon/universe-ui';
import { resolveBoardLogoIcon } from '../../core/board-logo.utils';
import { MobileBridgeService } from '../../core/mobile-bridge.service';
import {
  QUICK_LINK_TAG_PRESETS,
  QuickLinksService,
  extractLinkFromShare,
} from '../../core/quick-links.service';

export interface QuickSaveLinkSubmitEvent {
  url: string;
  title: string;
  comment: string;
  tags: string[];
  boardSlug: string;
  setAsDefault: boolean;
  instantSave: boolean;
}

@Component({
  selector: 'app-quick-save-link-modal',
  standalone: true,
  imports: [CloudThemedSelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './quick-save-link-modal.component.html',
})
export class QuickSaveLinkModalComponent implements OnInit {
  private readonly mobile = inject(MobileBridgeService);
  readonly links = inject(QuickLinksService);

  readonly boards = input<BoardView[]>([]);
  readonly saving = input(false);
  readonly creatingBoard = input(false);

  readonly close = output<void>();
  readonly submitLink = output<QuickSaveLinkSubmitEvent>();
  readonly createDefaultBoard = output<void>();

  readonly tagPresets = QUICK_LINK_TAG_PRESETS;

  readonly draftUrl = signal('');
  readonly draftTitle = signal('');
  readonly draftComment = signal('');
  readonly draftTags = signal<string[]>([]);
  readonly customTagInput = signal('');
  readonly draftBoardSlug = signal<string | null>(null);
  readonly setAsDefault = signal(false);
  readonly instantSave = signal(false);
  readonly fromShare = signal(false);
  readonly pasting = signal(false);

  readonly boardOptions = computed<CloudSelectOption<string>[]>(() => {
    const defaultSlug = this.links.defaultBoardSlug();
    return this.boards().map((b) => ({
      value: b.slug,
      label: b.title,
      emoji: resolveBoardLogoIcon(b),
      subtitle:
        b.slug === defaultSlug
          ? 'Основная для ссылок'
          : b.privacy === 'PRIVATE'
            ? 'Приватная'
            : 'Публичная',
      badge: b.slug === defaultSlug ? '🔗' : b.notesCount,
      tone: b.slug === defaultSlug ? 'indigo' : 'default',
    }));
  });

  readonly selectedBoard = computed<BoardView | null>(() => {
    const slug = this.draftBoardSlug();
    if (!slug) return null;
    return this.boards().find((b) => b.slug === slug) ?? null;
  });

  readonly isSelectedBoardDefault = computed(() => {
    const slug = this.draftBoardSlug();
    return Boolean(slug && slug === this.links.defaultBoardSlug());
  });

  readonly hasDefaultBoard = computed(() => {
    const slug = this.links.defaultBoardSlug();
    return Boolean(slug && this.boards().some((b) => b.slug === slug));
  });

  readonly canSubmit = computed(() => {
    const hasBoard = Boolean(this.selectedBoard());
    const hasContent = Boolean(
      this.draftUrl().trim() || this.draftTitle().trim() || this.draftComment().trim(),
    );
    return hasBoard && hasContent && !this.saving() && !this.creatingBoard();
  });

  ngOnInit(): void {
    const draft = this.links.saveModalDraft();
    this.draftUrl.set(draft.url);
    this.draftTitle.set(draft.title);
    this.draftComment.set(draft.comment);
    this.draftTags.set(draft.tags);
    this.fromShare.set(draft.fromShare);
    this.instantSave.set(this.links.instantSave());

    const defaultSlug = this.links.defaultBoardSlug();
    const validDefault =
      defaultSlug && this.boards().some((b) => b.slug === defaultSlug) ? defaultSlug : null;
    const validDraftSlug =
      draft.boardSlug && this.boards().some((b) => b.slug === draft.boardSlug)
        ? draft.boardSlug
        : null;

    this.draftBoardSlug.set(validDraftSlug ?? validDefault ?? this.boards()[0]?.slug ?? null);
    this.setAsDefault.set(!validDefault);
  }

  onBoardChange(slug: string | null): void {
    this.draftBoardSlug.set(slug);
    if (!this.hasDefaultBoard() && slug) {
      this.setAsDefault.set(true);
    }
  }

  async pasteFromClipboard(): Promise<void> {
    if (this.pasting()) return;
    this.pasting.set(true);
    try {
      const text = await this.mobile.readClipboardText();
      if (!text) return;
      const extracted = extractLinkFromShare(text);
      if (extracted.url) {
        this.draftUrl.set(extracted.url);
        if (!this.draftTitle().trim() && extracted.title) {
          this.draftTitle.set(extracted.title);
        }
        if (!this.draftComment().trim() && extracted.comment) {
          this.draftComment.set(extracted.comment);
        }
      } else {
        this.draftUrl.set(text);
      }
      void this.mobile.tapHaptic('light');
    } finally {
      this.pasting.set(false);
    }
  }

  toggleTag(tag: string): void {
    const clean = tag.trim().toLowerCase();
    if (!clean) return;
    this.draftTags.update((prev) =>
      prev.includes(clean) ? prev.filter((t) => t !== clean) : [...prev, clean],
    );
    void this.mobile.tapHaptic('light');
  }

  onCreateDefaultBoardClick(): void {
    this.createDefaultBoard.emit();
  }

  syncCreatedDefaultBoard(slug: string): void {
    this.draftBoardSlug.set(slug);
    this.setAsDefault.set(false);
  }

  submit(): void {
    const board = this.selectedBoard();
    if (!board || !this.canSubmit()) return;

    const tags = new Set(this.draftTags());
    const extraTags = this.customTagInput()
      .split(/[\s,]+/)
      .map((t) => t.trim().replace(/^#+/, '').toLowerCase())
      .filter(Boolean);
    for (const t of extraTags) tags.add(t);

    this.submitLink.emit({
      url: this.draftUrl().trim(),
      title: this.draftTitle().trim(),
      comment: this.draftComment().trim(),
      tags: Array.from(tags),
      boardSlug: board.slug,
      setAsDefault: this.setAsDefault() || !this.hasDefaultBoard(),
      instantSave: this.instantSave(),
    });
  }
}
