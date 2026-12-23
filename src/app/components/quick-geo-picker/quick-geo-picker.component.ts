import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { NoteGeoLocation, normalizeNoteGeo } from '@lemon/boards-sdk';
import { PendingGeoLocation } from '../../core/chat-types';
import {
  GEO_CITY_PRESETS,
  GeoCityPreset,
  formatGeoCoords,
  parseManualGeoInput,
} from '../../core/geo-location.utils';

@Component({
  selector: 'app-quick-geo-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './quick-geo-picker.component.html',
})
export class QuickGeoPickerComponent {
  readonly geo = input<PendingGeoLocation | NoteGeoLocation | null>(null);
  readonly locating = input(false);
  readonly compact = input(false);
  readonly showClose = input(false);

  readonly geoChange = output<PendingGeoLocation | null>();
  readonly requestGps = output<boolean>();
  readonly closePanel = output<void>();

  readonly presets = GEO_CITY_PRESETS;
  readonly latText = signal('');
  readonly lonText = signal('');
  readonly labelText = signal('');
  readonly countryText = signal('');
  readonly pasteText = signal('');
  readonly pasteError = signal<string | null>(null);
  readonly manualExpanded = signal(false);

  private lastGeoKey = '';

  readonly coordsSummary = computed(() => {
    const current = this.geo();
    if (!current) return null;
    return formatGeoCoords(current, 4);
  });

  readonly accuracyMeters = computed<number | null>(() => {
    const current = this.geo() as PendingGeoLocation | null;
    return typeof current?.accuracy === 'number' && Number.isFinite(current.accuracy)
      ? Math.round(current.accuracy)
      : null;
  });

  constructor() {
    effect(
      () => {
        const current = this.geo();
        const key = current
          ? `${current.lat}|${current.lon}|${current.label ?? ''}|${current.country ?? ''}`
          : '';
        if (key === this.lastGeoKey) return;
        this.lastGeoKey = key;
        if (!current) {
          this.latText.set('');
          this.lonText.set('');
          this.labelText.set('');
          this.countryText.set('');
          return;
        }
        this.latText.set(String(current.lat));
        this.lonText.set(String(current.lon));
        this.labelText.set(current.label ?? '');
        this.countryText.set(current.country ?? '');
      },
      { allowSignalWrites: true },
    );
  }

  pickPreset(preset: GeoCityPreset): void {
    const next: PendingGeoLocation = {
      lat: preset.lat,
      lon: preset.lon,
      label: preset.label,
      country: preset.country,
      accuracy: null,
      provider: 'preset',
      cached: false,
    };
    this.pasteError.set(null);
    this.emitNormalized(next);
  }

  onLabelInput(event: Event): void {
    this.labelText.set((event.target as HTMLInputElement).value);
    this.emitDraftFromFields();
  }

  onCountryInput(event: Event): void {
    this.countryText.set((event.target as HTMLInputElement).value);
    this.emitDraftFromFields();
  }

  onLatInput(event: Event): void {
    this.latText.set((event.target as HTMLInputElement).value);
    this.emitDraftFromFields();
  }

  onLonInput(event: Event): void {
    this.lonText.set((event.target as HTMLInputElement).value);
    this.emitDraftFromFields();
  }

  onPasteInput(event: Event): void {
    this.pasteText.set((event.target as HTMLInputElement).value);
    this.pasteError.set(null);
  }

  applyPasteCoords(): void {
    const raw = this.pasteText().trim();
    if (!raw) return;
    const parsed = parseManualGeoInput(raw);
    if (!parsed) {
      this.pasteError.set('Формат: 55.7558, 37.6173 или ссылка с карты');
      return;
    }
    this.pasteError.set(null);
    this.pasteText.set('');
    this.emitNormalized({
      lat: parsed.lat,
      lon: parsed.lon,
      label: parsed.label ?? (this.labelText().trim() || null),
      country: parsed.country ?? (this.countryText().trim() || null),
      accuracy: null,
      provider: 'manual',
      cached: false,
    });
  }

  onPasteKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.applyPasteCoords();
    }
  }

  isPresetActive(preset: GeoCityPreset): boolean {
    const current = this.geo();
    if (!current) return false;
    return (
      Math.abs(current.lat - preset.lat) < 0.001 &&
      Math.abs(current.lon - preset.lon) < 0.001
    );
  }

  clear(): void {
    this.lastGeoKey = '';
    this.latText.set('');
    this.lonText.set('');
    this.labelText.set('');
    this.countryText.set('');
    this.pasteText.set('');
    this.pasteError.set(null);
    this.geoChange.emit(null);
  }

  private emitDraftFromFields(): void {
    const rawLat = this.latText().trim().replace(',', '.');
    const rawLon = this.lonText().trim().replace(',', '.');
    if (!rawLat && !rawLon) {
      if (this.geo()) {
        this.lastGeoKey = '';
        this.geoChange.emit(null);
      }
      return;
    }
    const current = this.geo() as PendingGeoLocation | null;
    const parsed = normalizeNoteGeo({
      lat: Number(rawLat),
      lon: Number(rawLon),
      label: this.labelText().trim() || null,
      country: this.countryText().trim() || null,
    });
    if (!parsed) return;
    const coordsChanged =
      !current ||
      Math.abs(current.lat - parsed.lat) > 0.00001 ||
      Math.abs(current.lon - parsed.lon) > 0.00001;
    this.emitNormalized({
      ...parsed,
      accuracy: coordsChanged ? null : (current?.accuracy ?? null),
      provider: coordsChanged ? 'manual' : (current?.provider ?? null),
      cached: coordsChanged ? false : (current?.cached ?? false),
    });
  }

  private emitNormalized(next: PendingGeoLocation): void {
    this.lastGeoKey = `${next.lat}|${next.lon}|${next.label ?? ''}|${next.country ?? ''}`;
    this.latText.set(String(next.lat));
    this.lonText.set(String(next.lon));
    this.labelText.set(next.label ?? '');
    this.countryText.set(next.country ?? '');
    this.geoChange.emit(next);
  }
}
