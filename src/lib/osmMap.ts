export type OsmMapLayer = 'mapnik' | 'cyclemap' | 'transportmap' | 'hot';

export interface OsmMapBlockData {
  lat: number;
  lon: number;
  zoom: number;
  height: number;
  label: string;
  showMarker: boolean;
  layer: OsmMapLayer;
}

export const OSM_LAYER_OPTIONS: { id: OsmMapLayer; label: string }[] = [
  { id: 'mapnik', label: 'Standard' },
  { id: 'cyclemap', label: 'Radkarte' },
  { id: 'transportmap', label: 'ÖPNV' },
  { id: 'hot', label: 'Humanitär' },
];

const VALID_LAYERS = new Set<OsmMapLayer>(['mapnik', 'cyclemap', 'transportmap', 'hot']);

export const DEFAULT_OSM_MAP_DATA: OsmMapBlockData = {
  lat: 52.52,
  lon: 13.405,
  zoom: 13,
  height: 300,
  label: 'Berlin',
  showMarker: true,
  layer: 'mapnik',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function normalizeOsmMapData(
  input: Partial<OsmMapBlockData> | null | undefined
): OsmMapBlockData {
  const latRaw = Number(input?.lat);
  const lonRaw = Number(input?.lon);
  const zoomRaw = Number(input?.zoom);
  const heightRaw = Number(input?.height);

  const lat = Number.isFinite(latRaw)
    ? roundCoord(clamp(latRaw, -85, 85))
    : DEFAULT_OSM_MAP_DATA.lat;
  const lon = Number.isFinite(lonRaw)
    ? roundCoord(clamp(lonRaw, -180, 180))
    : DEFAULT_OSM_MAP_DATA.lon;
  const zoom = Number.isFinite(zoomRaw)
    ? Math.round(clamp(zoomRaw, 2, 19))
    : DEFAULT_OSM_MAP_DATA.zoom;
  const height = Number.isFinite(heightRaw)
    ? Math.round(clamp(heightRaw, 200, 640))
    : DEFAULT_OSM_MAP_DATA.height;
  const label =
    typeof input?.label === 'string'
      ? input.label.trim().slice(0, 140)
      : DEFAULT_OSM_MAP_DATA.label;
  const showMarker =
    typeof input?.showMarker === 'boolean'
      ? input.showMarker
      : DEFAULT_OSM_MAP_DATA.showMarker;
  const layer: OsmMapLayer =
    typeof input?.layer === 'string' && VALID_LAYERS.has(input.layer as OsmMapLayer)
      ? (input.layer as OsmMapLayer)
      : DEFAULT_OSM_MAP_DATA.layer;

  return { lat, lon, zoom, height, label, showMarker, layer };
}

export function parseOsmMapContent(raw: string): OsmMapBlockData {
  if (!raw || typeof raw !== 'string') {
    return { ...DEFAULT_OSM_MAP_DATA };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<OsmMapBlockData>;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_OSM_MAP_DATA };
    }
    return normalizeOsmMapData(parsed);
  } catch {
    return { ...DEFAULT_OSM_MAP_DATA };
  }
}

export function serializeOsmMapContent(data: OsmMapBlockData): string {
  return JSON.stringify(normalizeOsmMapData(data));
}

function latToMercatorY(lat: number, worldSize: number): number {
  const clamped = clamp(lat, -85.05112878, 85.05112878);
  const sinLat = Math.sin((clamped * Math.PI) / 180);
  const yNorm = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return yNorm * worldSize;
}

function mercatorYToLat(y: number, worldSize: number): number {
  const n = Math.PI - (2 * Math.PI * clamp(y, 0, worldSize)) / worldSize;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function computeOsmBbox(
  lat: number,
  lon: number,
  zoom: number,
  widthPx = 520,
  heightPx = 300
): [number, number, number, number] {
  const safeLat = clamp(Number.isFinite(lat) ? lat : DEFAULT_OSM_MAP_DATA.lat, -85, 85);
  const safeLon = clamp(Number.isFinite(lon) ? lon : DEFAULT_OSM_MAP_DATA.lon, -180, 180);
  const safeZoom = clamp(Number.isFinite(zoom) ? zoom : DEFAULT_OSM_MAP_DATA.zoom, 2, 19);
  const worldSize = 256 * Math.pow(2, safeZoom);

  const centerX = ((safeLon + 180) / 360) * worldSize;
  const centerY = latToMercatorY(safeLat, worldSize);

  const halfW = clamp(widthPx, 180, 1200) / 2;
  const halfH = clamp(heightPx, 180, 680) / 2;

  const minLon = clamp(((centerX - halfW) / worldSize) * 360 - 180, -180, 180);
  const maxLon = clamp(((centerX + halfW) / worldSize) * 360 - 180, -180, 180);
  const maxLat = clamp(mercatorYToLat(centerY - halfH, worldSize), -85, 85);
  const minLat = clamp(mercatorYToLat(centerY + halfH, worldSize), -85, 85);

  return [
    roundCoord(Math.min(minLon, maxLon)),
    roundCoord(Math.min(minLat, maxLat)),
    roundCoord(Math.max(minLon, maxLon)),
    roundCoord(Math.max(minLat, maxLat)),
  ];
}

export function panOsmCenter(
  data: OsmMapBlockData,
  dxFraction: number,
  dyFraction: number,
  widthPx = 520
): OsmMapBlockData {
  const norm = normalizeOsmMapData(data);
  const worldSize = 256 * Math.pow(2, norm.zoom);
  const centerX = ((norm.lon + 180) / 360) * worldSize;
  const centerY = latToMercatorY(norm.lat, worldSize);

  const nextX = clamp(centerX + dxFraction * clamp(widthPx, 200, 1200), 0, worldSize);
  const nextY = clamp(centerY + dyFraction * norm.height, 0, worldSize);

  const nextLon = clamp((nextX / worldSize) * 360 - 180, -180, 180);
  const nextLat = clamp(mercatorYToLat(nextY, worldSize), -85, 85);

  return normalizeOsmMapData({
    ...norm,
    lat: nextLat,
    lon: nextLon,
  });
}

export function buildOsmEmbedUrl(data: OsmMapBlockData, widthPx = 520): string {
  const norm = normalizeOsmMapData(data);
  const [minLon, minLat, maxLon, maxLat] = computeOsmBbox(
    norm.lat,
    norm.lon,
    norm.zoom,
    widthPx,
    norm.height
  );
  const params = new URLSearchParams();
  params.set('bbox', `${minLon},${minLat},${maxLon},${maxLat}`);
  params.set('layer', norm.layer);
  if (norm.showMarker) {
    params.set('marker', `${norm.lat},${norm.lon}`);
  }
  return `https://www.openstreetmap.org/export/embed.html?${params.toString()}`;
}

export function buildOsmViewUrl(data: OsmMapBlockData): string {
  const norm = normalizeOsmMapData(data);
  const query = norm.showMarker
    ? `?mlat=${encodeURIComponent(String(norm.lat))}&mlon=${encodeURIComponent(String(norm.lon))}`
    : '';
  return `https://www.openstreetmap.org/${query}#map=${norm.zoom}/${norm.lat}/${norm.lon}`;
}

export function parseOsmInputCoordsOrUrl(
  raw: string
): { lat: number; lon: number; zoom?: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Direct "lat, lon" or "lat lon"
  const coordMatch = trimmed.match(
    /^([+-]?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d{1,3}(?:\.\d+)?)$/
  );
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lon = Number(coordMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
      return { lat: roundCoord(lat), lon: roundCoord(lon) };
    }
  }

  // OpenStreetMap URL
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'openstreetmap.org' ||
      host.endsWith('.openstreetmap.org') ||
      host === 'osm.org' ||
      host.endsWith('.osm.org')
    ) {
      const hashMatch = parsed.hash.match(
        /map=(\d{1,2})\/([+-]?\d{1,2}(?:\.\d+)?)\/([+-]?\d{1,3}(?:\.\d+)?)/
      );
      const mlat = parsed.searchParams.get('mlat') ?? parsed.searchParams.get('lat');
      const mlon = parsed.searchParams.get('mlon') ?? parsed.searchParams.get('lon');

      if (mlat !== null && mlon !== null) {
        const lat = Number(mlat);
        const lon = Number(mlon);
        const zoom = hashMatch ? Number(hashMatch[1]) : undefined;
        if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
          return {
            lat: roundCoord(lat),
            lon: roundCoord(lon),
            ...(zoom && Number.isFinite(zoom) ? { zoom: clamp(Math.round(zoom), 2, 19) } : {}),
          };
        }
      }

      if (hashMatch) {
        const zoom = Number(hashMatch[1]);
        const lat = Number(hashMatch[2]);
        const lon = Number(hashMatch[3]);
        if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
          return {
            lat: roundCoord(lat),
            lon: roundCoord(lon),
            zoom: clamp(Math.round(zoom), 2, 19),
          };
        }
      }
    }
  } catch {
    // Not a URL — caller will treat it as a search query.
  }

  return null;
}

const LAST_GPS_STORAGE_KEY = 'inkfolio_last_gps_location';

export interface CachedGpsLocation {
  lat: number;
  lon: number;
  label?: string;
  updatedAt: number;
}

export function getLastGpsLocation(): CachedGpsLocation | null {
  try {
    const raw = window.localStorage.getItem(LAST_GPS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedGpsLocation>;
    const lat = Number(parsed?.lat);
    const lon = Number(parsed?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) {
      return null;
    }
    return {
      lat: roundCoord(lat),
      lon: roundCoord(lon),
      label: typeof parsed.label === 'string' ? parsed.label.trim().slice(0, 140) : undefined,
      updatedAt: Number(parsed.updatedAt) || 0,
    };
  } catch {
    return null;
  }
}

export function saveLastGpsLocation(lat: number, lon: number, label?: string): void {
  try {
    const payload: CachedGpsLocation = {
      lat: roundCoord(clamp(lat, -85, 85)),
      lon: roundCoord(clamp(lon, -180, 180)),
      label: label?.trim().slice(0, 140),
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(LAST_GPS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export function getInitialOsmMapData(): OsmMapBlockData {
  const cached = getLastGpsLocation();
  if (cached) {
    return normalizeOsmMapData({
      ...DEFAULT_OSM_MAP_DATA,
      lat: cached.lat,
      lon: cached.lon,
      zoom: 15,
      label: cached.label || `${cached.lat.toFixed(4)}, ${cached.lon.toFixed(4)}`,
      showMarker: true,
    });
  }
  return { ...DEFAULT_OSM_MAP_DATA };
}

export interface GpsPositionResult {
  lat: number;
  lon: number;
  accuracyMeters: number | null;
}

export function requestDeviceGpsLocation(timeoutMs = 10000): Promise<GpsPositionResult> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('geolocation' in navigator) || !navigator.geolocation) {
      reject(new Error('Standortermittlung (GPS) wird von diesem Browser nicht unterstützt.'));
      return;
    }
    if (!window.isSecureContext) {
      reject(
        new Error(
          'GPS benötigt eine sichere HTTPS-Verbindung (oder localhost). Bitte die App über HTTPS öffnen.'
        )
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = roundCoord(clamp(pos.coords.latitude, -85, 85));
        const lon = roundCoord(clamp(pos.coords.longitude, -180, 180));
        const accuracy = Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : null;
        resolve({ lat, lon, accuracyMeters: accuracy });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(
            new Error(
              'Standortzugriff wurde abgelehnt. Bitte GPS/Standort für diese Seite in den Browser-Einstellungen erlauben.'
            )
          );
          return;
        }
        if (err.code === err.TIMEOUT) {
          reject(
            new Error(
              'GPS-Position konnte nicht rechtzeitig ermittelt werden. Bitte erneut tippen oder Ort manuell suchen.'
            )
          );
          return;
        }
        reject(
          new Error(
            'Aktuelle GPS-Position ist derzeit nicht verfügbar. Bitte Ortungsdienste prüfen.'
          )
        );
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 60_000,
      }
    );
  });
}
