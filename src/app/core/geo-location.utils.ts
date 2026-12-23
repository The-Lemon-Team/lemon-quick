import { NoteGeoLocation, normalizeNoteGeo, parseNoteGeoText } from '@lemon/boards-sdk';

export interface GeoCityPreset extends NoteGeoLocation {
  id: string;
  label: string;
  country: string;
  emoji: string;
}

/** Curated world locations aligned with lemon-boards Lab Globe presets. */
export const GEO_CITY_PRESETS: readonly GeoCityPreset[] = [
  { id: 'moscow', label: 'Москва', country: 'Россия', lat: 55.7558, lon: 37.6173, emoji: '🏰' },
  { id: 'spb', label: 'Санкт-Петербург', country: 'Россия', lat: 59.9343, lon: 30.3351, emoji: '⚓' },
  { id: 'tokyo', label: 'Токио', country: 'Япония', lat: 35.6762, lon: 139.6503, emoji: '🗼' },
  { id: 'paris', label: 'Париж', country: 'Франция', lat: 48.8566, lon: 2.3522, emoji: '🥐' },
  { id: 'london', label: 'Лондон', country: 'Великобритания', lat: 51.5074, lon: -0.1278, emoji: '🎡' },
  { id: 'sf', label: 'Сан-Франциско', country: 'США', lat: 37.7749, lon: -122.4194, emoji: '🌉' },
  { id: 'ny', label: 'Нью-Йорк', country: 'США', lat: 40.7128, lon: -74.006, emoji: '🗽' },
  { id: 'seoul', label: 'Сеул', country: 'Южная Корея', lat: 37.5665, lon: 126.978, emoji: '🌸' },
  { id: 'dubai', label: 'Дубай', country: 'ОАЭ', lat: 25.2048, lon: 55.2708, emoji: '🌴' },
  { id: 'sydney', label: 'Сидней', country: 'Австралия', lat: -33.8688, lon: 151.2093, emoji: '🦘' },
  { id: 'rio', label: 'Рио-де-Жанейро', country: 'Бразилия', lat: -22.9068, lon: -43.1729, emoji: '🦜' },
  { id: 'reykjavik', label: 'Рейкьявик', country: 'Исландия', lat: 64.1466, lon: -21.9426, emoji: '🧊' },
];

export function formatGeoCoords(geo: Pick<NoteGeoLocation, 'lat' | 'lon'>, digits = 4): string {
  const latDir = geo.lat >= 0 ? 'N' : 'S';
  const lonDir = geo.lon >= 0 ? 'E' : 'W';
  return `${Math.abs(geo.lat).toFixed(digits)}°${latDir}, ${Math.abs(geo.lon).toFixed(digits)}°${lonDir}`;
}

export function formatGeoShortLabel(geo: NoteGeoLocation): string {
  const place = geo.label?.trim();
  if (place) return place;
  return formatGeoCoords(geo, 3);
}

export function formatGeoFullSummary(geo: NoteGeoLocation): string {
  const place = [geo.label?.trim(), geo.country?.trim()].filter(Boolean).join(', ');
  const coords = formatGeoCoords(geo, 4);
  return place ? `${place} · ${coords}` : coords;
}

export function buildGeoFallbackContent(geo: NoteGeoLocation): string {
  const place = geo.label?.trim();
  if (place) return `📍 ${place}`;
  return `📍 ${formatGeoCoords(geo, 4)}`;
}

export function buildGeoMapUrl(geo: Pick<NoteGeoLocation, 'lat' | 'lon'>): string {
  const lat = encodeURIComponent(String(geo.lat));
  const lon = encodeURIComponent(String(geo.lon));
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=15/${lat}/${lon}`;
}

/**
 * Parses `lat, lon`, `@geo(lat, lon, label)`, or common Google/OSM/Yandex map links.
 */
export function parseManualGeoInput(raw: string): NoteGeoLocation | null {
  const text = raw.trim();
  if (!text) return null;

  const direct = parseNoteGeoText(text);
  if (direct) return direct;

  // Google Maps `@lat,lon` or `q=lat,lon`
  const atMatch = /@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/.exec(text);
  if (atMatch) {
    return normalizeNoteGeo({ lat: Number(atMatch[1]), lon: Number(atMatch[2]) });
  }

  // OSM `mlat=...&mlon=...` or `#map=zoom/lat/lon`
  const osmPin = /mlat=(-?\d{1,2}(?:\.\d+)?).*?mlon=(-?\d{1,3}(?:\.\d+)?)/i.exec(text);
  if (osmPin) {
    return normalizeNoteGeo({ lat: Number(osmPin[1]), lon: Number(osmPin[2]) });
  }
  const osmHash = /#map=\d+\/(-?\d{1,2}(?:\.\d+)?)\/(-?\d{1,3}(?:\.\d+)?)/i.exec(text);
  if (osmHash) {
    return normalizeNoteGeo({ lat: Number(osmHash[1]), lon: Number(osmHash[2]) });
  }

  // Yandex `ll=lon,lat` (note lon,lat order!)
  const yandex = /[?&]ll=(-?\d{1,3}(?:\.\d+)?)(?:%2C|,)(-?\d{1,2}(?:\.\d+)?)/i.exec(text);
  if (yandex) {
    return normalizeNoteGeo({ lat: Number(yandex[2]), lon: Number(yandex[1]) });
  }

  return null;
}
