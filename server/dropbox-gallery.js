import { openDownloadStream, readDownloadError } from './download-stream.js';
import { normalizeGalleryVideos } from './gallery-videos.js';

const DROPBOX_API_URL = 'https://api.dropboxapi.com/2';
const DROPBOX_CONTENT_URL = 'https://content.dropboxapi.com/2';
const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'tif',
  'tiff',
  'bmp',
]);
const BEST_OF_FOLDER_NAME = 'Best Of';
const FAVORITES_FILE_NAME = '_sobotki-favorites.json';
const DEFAULT_SEGMENT_LABEL = 'Pozostałe';

const normalizeSearchText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLocaleLowerCase('pl-PL');

const normalizeSegmentKey = (value) => {
  const key = normalizeSearchText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);

  return key || 'pozostale';
};

const normalizeSegmentLabels = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 80)
      .map(([key, label]) => [normalizeSegmentKey(key), String(label || '').trim().slice(0, 60)])
      .filter(([, label]) => label)
  );
};

const normalizeSegmentOrder = (order) =>
  Array.isArray(order)
    ? [...new Set(order.filter((key) => typeof key === 'string').map(normalizeSegmentKey))]
    : [];

const SEGMENT_PATTERNS = [
  { pattern: /\b(mini[\s._-]*sesj|mini[\s._-]*plener)/i, key: 'mini-sesja', label: 'Mini Sesja' },
  { pattern: /\b(przygotowan|getting[\s._-]*ready)/i, key: 'przygotowania', label: 'Przygotowania' },
  { pattern: /\b(first[\s._-]*look|pierwsz[ey][\s._-]*spotkani)/i, key: 'first-look', label: 'First Look' },
  { pattern: /\b(kosciol|slub[\s._-]*koscieln)/i, key: 'kosciol', label: 'Kościół' },
  { pattern: /\b(ceremoni|slub[\s._-]*cywiln|urzad)/i, key: 'ceremonia', label: 'Ceremonia' },
  { pattern: /\b(zyczeni|gratulac)/i, key: 'zyczenia', label: 'Życzenia' },
  { pattern: /\b(plener|sesj[ae][\s._-]*(?:slubn|pary))/i, key: 'plener', label: 'Plener' },
  { pattern: /\b(pierwsz[ey][\s._-]*tani)/i, key: 'pierwszy-taniec', label: 'Pierwszy Taniec' },
  { pattern: /\b(tort)/i, key: 'tort', label: 'Tort' },
  { pattern: /\b(oczepin)/i, key: 'oczepiny', label: 'Oczepiny' },
  { pattern: /\b(parkiet|zabaw|dance)/i, key: 'zabawa', label: 'Zabawa' },
  { pattern: /\b(wesele|przyjec|sala)/i, key: 'wesele', label: 'Wesele' },
];

let cachedAccessToken = null;
let cachedAccessTokenExpiresAt = 0;
let cachedRegistry = undefined;
let cachedRegistryExpiresAt = 0;

export class GalleryError extends Error {
  constructor(message, statusCode = 500, code = 'gallery_error') {
    super(message);
    this.name = 'GalleryError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const normalizeDropboxPath = (value) => {
  const normalized = String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\/$/, '');

  if (!normalized || normalized === '/') {
    return '';
  }

  if (!normalized.startsWith('/') || normalized.split('/').includes('..')) {
    throw new GalleryError('Nieprawidłowa ścieżka galerii.', 500, 'invalid_gallery_path');
  }

  return normalized;
};

export const normalizeDropboxFolderLink = (value) => {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== 'https:' ||
      !['dropbox.com', 'www.dropbox.com'].includes(url.host) ||
      url.username || url.password ||
      !/^\/(?:scl\/fo|sh)\/[\w-]+(?:\/[\w-]+)?\/?$/.test(url.pathname)
    ) {
      return '';
    }
    const normalized = new URL(url.pathname.replace(/\/$/, ''), 'https://www.dropbox.com');
    const key = url.searchParams.get('rlkey');
    if (key) normalized.searchParams.set('rlkey', key);
    return normalized.href;
  } catch {
    return '';
  }
};

export const getGalleryKind = (gallery) => {
  if (gallery?.kind === 'sessions') return 'sessions';
  if (gallery?.kind === 'weddings') {
    return 'weddings';
  }

  const folderName = String(gallery?.folder || '')
    .split('/')
    .filter(Boolean)
    .at(-1) || '';

  return /weddings/i.test(folderName)
    ? 'weddings'
    : 'portraits';
};

export const getPhotoSegment = (fileName, segmentLabels = {}) => {
  const withoutExtension = String(fileName || '').replace(/\.[^.]+$/, '');
  const searchableName = normalizeSearchText(withoutExtension);
  const knownSegment = SEGMENT_PATTERNS.find(({ pattern }) => pattern.test(searchableName));

  if (knownSegment) {
    return {
      key: knownSegment.key,
      label: segmentLabels[knownSegment.key] || knownSegment.label,
    };
  }

  let candidate = withoutExtension
    .replace(/^\s*\d{1,4}[\s._-]+/, '')
    .replace(/[\s._-]+(?:img|foto|photo)?\d{1,7}\s*$/i, '')
    .trim();
  const chunks = candidate.split(/\s+(?:-|–|—)\s+|__+/).filter(Boolean);

  if (chunks.length > 1) {
    candidate = chunks.at(-1).trim();
  }

  candidate = candidate.replace(/[_]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

  if (
    !candidate ||
    candidate.length > 60 ||
    !/[a-ząćęłńóśźż]/i.test(candidate) ||
    /^(?:dsc|img|image|photo|foto|untitled|bez nazwy)$/i.test(candidate)
  ) {
    candidate = DEFAULT_SEGMENT_LABEL;
  }

  const key = normalizeSegmentKey(candidate);
  const defaultLabel =
    candidate === DEFAULT_SEGMENT_LABEL
      ? DEFAULT_SEGMENT_LABEL
      : candidate.replace(/(^|\s)\p{L}/gu, (match) => match.toLocaleUpperCase('pl-PL'));

  return {
    key,
    label: segmentLabels[key] || defaultLabel,
  };
};

export const getGallerySegments = (photos, gallery) => {
  if (getGalleryKind(gallery) !== 'weddings') {
    return [];
  }

  const segmentLabels = normalizeSegmentLabels(gallery?.segmentLabels);
  const segments = new Map();
  const order = new Map(normalizeSegmentOrder(gallery?.segmentOrder).map((key, index) => [key, index]));

  photos.forEach((photo, index) => {
    const segment = getPhotoSegment(photo.name, segmentLabels);
    const existing = segments.get(segment.key);

    if (existing) {
      existing.photoCount += 1;
      return;
    }

    segments.set(segment.key, {
      ...segment,
      photoCount: 1,
      firstIndex: index,
    });
  });

  return [...segments.values()]
    .sort(
      (first, second) =>
        (order.get(first.key) ?? order.size) - (order.get(second.key) ?? order.size) ||
        Number(second.key === 'mini-sesja') - Number(first.key === 'mini-sesja') ||
        first.firstIndex - second.firstIndex
    )
    .map(({ firstIndex: _firstIndex, ...segment }) => segment);
};

export const validateGallerySlug = (slug) => {
  const normalized = String(slug || '').trim().toLowerCase();

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized) || normalized.length > 96) {
    throw new GalleryError('Nie znaleziono takiej galerii.', 404, 'gallery_not_found');
  }

  return normalized;
};

const titleFromSlug = (slug) =>
  slug
    .split('-')
    .map((part) => {
      if (part === 'i') {
        return part;
      }

      return `${part.charAt(0).toLocaleUpperCase('pl-PL')}${part.slice(1)}`;
    })
    .join(' ');

const parseEventsConfig = () => {
  const rawConfig = process.env.DROPBOX_GALLERY_EVENTS;

  if (!rawConfig) {
    return null;
  }

  try {
    const parsed = JSON.parse(rawConfig);

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected an object');
    }

    return parsed;
  } catch {
    throw new GalleryError(
      'Konfiguracja wydarzeń jest nieprawidłowa.',
      500,
      'invalid_events_config'
    );
  }
};

export const resolveGallery = async (rawSlug) => {
  const slug = validateGallerySlug(rawSlug);
  const events = parseEventsConfig();
  const galleryRoot = getGalleryRoot();
  const registry = await getGalleryRegistry();

  if (registry) {
    const registeredGallery = registry.galleries.find(
      (gallery) => (gallery.slug === slug || (gallery.photosOnlySlug === slug && getGalleryKind(gallery) === 'weddings')) && gallery.active !== false
    );

    if (!registeredGallery) {
      throw new GalleryError('Nie znaleziono takiej galerii.', 404, 'gallery_not_found');
    }

    return {
      slug,
      title: registeredGallery.title,
      date: registeredGallery.date || '',
      folder: normalizeDropboxPath(registeredGallery.folder),
      ...(registeredGallery.sharedLinks ? { sharedLinks: registeredGallery.sharedLinks } : {}),
      ...(registeredGallery.fullResolutionFolder
        ? {
            fullResolutionFolder: normalizeDropboxPath(
              registeredGallery.fullResolutionFolder
            ),
          }
        : {}),
      coverPhoto: String(registeredGallery.coverPhoto || '').trim(),
      ...(registeredGallery.photosOnlySlug === slug ? { photosOnly: true } : {}),
      ...(registeredGallery.selectionPinHash && registeredGallery.photosOnlySlug !== slug ? { selectionPinHash: registeredGallery.selectionPinHash } : {}),
      ...(getGalleryKind(registeredGallery) === 'weddings'
        ? {
            segmentLabels: normalizeSegmentLabels(registeredGallery.segmentLabels),
            segmentOrder: normalizeSegmentOrder(registeredGallery.segmentOrder),
          }
        : {}),
      kind: getGalleryKind(registeredGallery),
    };
  }

  if (events) {
    const configuredEvent = events[slug];

    if (!configuredEvent) {
      throw new GalleryError('Nie znaleziono takiej galerii.', 404, 'gallery_not_found');
    }

    const event =
      typeof configuredEvent === 'string'
        ? { folder: configuredEvent }
        : configuredEvent;

    if (!event || typeof event !== 'object') {
      throw new GalleryError(
        'Konfiguracja galerii jest nieprawidłowa.',
        500,
        'invalid_event_config'
      );
    }

    return {
      slug,
      title: String(event.title || titleFromSlug(slug)).trim(),
      date: String(event.date || '').trim(),
      folder: normalizeDropboxPath(event.folder || `${galleryRoot}/${slug}`),
      ...(event.fullResolutionFolder
        ? { fullResolutionFolder: normalizeDropboxPath(event.fullResolutionFolder) }
        : {}),
      coverPhoto: String(event.coverPhoto || '').trim(),
      ...(getGalleryKind(event) === 'weddings'
        ? {
            segmentLabels: normalizeSegmentLabels(event.segmentLabels),
            segmentOrder: normalizeSegmentOrder(event.segmentOrder),
          }
        : {}),
      kind: getGalleryKind(event),
    };
  }

  if (process.env.GALLERY_ADMIN_PASSWORD) {
    throw new GalleryError('Nie znaleziono takiej galerii.', 404, 'gallery_not_found');
  }

  return {
    slug,
    title: titleFromSlug(slug),
    date: '',
    folder: normalizeDropboxPath(`${galleryRoot}/${slug}`),
    coverPhoto: '',
    kind: 'portraits',
  };
};

export const getGalleryRoot = () =>
  normalizeDropboxPath(process.env.DROPBOX_GALLERY_ROOT || '/Galerie');

const readSecret = (value) => {
  const trimmed = String(value || '').trim();
  const unquoted =
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
      ? trimmed.slice(1, -1).trim()
      : trimmed;

  return unquoted;
};

const readAccessToken = (value) => readSecret(value).replace(/^Bearer\s+/i, '').trim();

const getAccessToken = async () => {
  const refreshToken = readSecret(process.env.DROPBOX_REFRESH_TOKEN);
  const appKey = readSecret(process.env.DROPBOX_APP_KEY);
  const appSecret = readSecret(process.env.DROPBOX_APP_SECRET);

  if (refreshToken && appKey && appSecret) {
    const now = Date.now();

    if (cachedAccessToken && now < cachedAccessTokenExpiresAt - 60_000) {
      return cachedAccessToken;
    }

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const credentials = Buffer.from(`${appKey}:${appSecret}`).toString('base64');
    const tokenResponse = await fetch('https://api.dropboxapi.com/oauth2/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    if (!tokenResponse.ok) {
      throw new GalleryError(
        'Nie udało się połączyć galerii z Dropboxem.',
        502,
        'dropbox_auth_failed'
      );
    }

    const tokenPayload = await tokenResponse.json();

    if (!tokenPayload.access_token) {
      throw new GalleryError(
        'Dropbox nie zwrócił tokenu dostępu.',
        502,
        'dropbox_auth_failed'
      );
    }

    cachedAccessToken = tokenPayload.access_token;
    cachedAccessTokenExpiresAt = now + Number(tokenPayload.expires_in || 14_400) * 1000;
    return cachedAccessToken;
  }

  const accessToken = readAccessToken(process.env.DROPBOX_ACCESS_TOKEN);

  if (accessToken) {
    return accessToken;
  }

  throw new GalleryError(
    'Integracja Dropbox nie została jeszcze skonfigurowana.',
    503,
    'dropbox_not_configured'
  );
};

const readDropboxError = async (response) => {
  try {
    const payload = await response.json();
    return payload?.error_summary || payload?.error?.['.tag'] || '';
  } catch {
    return '';
  }
};

const throwDropboxAuthError = (response, errorSummary) => {
  if (response.status === 401 && errorSummary.includes('missing_scope')) {
    throw new GalleryError(
      'Aplikacja Dropbox nie ma wymaganych uprawnień. Zapisz uprawnienia i wygeneruj nowy token.',
      502,
      'dropbox_missing_scope'
    );
  }

  if (response.status === 401) {
    cachedAccessToken = null;
    cachedAccessTokenExpiresAt = 0;
    throw new GalleryError(
      'Token Dropbox jest nieprawidłowy albo wygasł. Wygeneruj nowy token.',
      502,
      'dropbox_invalid_token'
    );
  }
};

const dropboxRpc = async (endpoint, payload) => {
  const accessToken = await getAccessToken();
  const dropboxResponse = await fetch(`${DROPBOX_API_URL}/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!dropboxResponse.ok) {
    const errorSummary = await readDropboxError(dropboxResponse);

    throwDropboxAuthError(dropboxResponse, errorSummary);

    if (dropboxResponse.status === 409 && errorSummary.includes('not_found')) {
      throw new GalleryError('Nie znaleziono takiej galerii.', 404, 'gallery_not_found');
    }

    throw new GalleryError(
      'Dropbox chwilowo nie odpowiada. Spróbuj ponownie za moment.',
      502,
      'dropbox_request_failed'
    );
  }

  return dropboxResponse.json();
};

const normalizeRegistry = (payload) => {
  if (!payload || !Array.isArray(payload.galleries)) {
    throw new GalleryError(
      'Plik konfiguracji galerii jest nieprawidłowy.',
      500,
      'invalid_gallery_registry'
    );
  }

  const galleries = payload.galleries
    .filter((gallery) => gallery && typeof gallery === 'object')
    .map((gallery) => {
      const folder = normalizeDropboxPath(gallery.folder);
      const kind = getGalleryKind({ ...gallery, folder });
      const sharedLinks = kind === 'sessions' ? {
        social: normalizeDropboxFolderLink(gallery.sharedLinks?.social),
        full: normalizeDropboxFolderLink(gallery.sharedLinks?.full),
      } : null;

      return {
        slug: validateGallerySlug(gallery.slug),
        photosOnlySlug: gallery.photosOnlySlug ? validateGallerySlug(gallery.photosOnlySlug) : '',
        title: String(gallery.title || '').trim(),
        date: String(gallery.date || '').trim(),
        folder,
        fullResolutionFolder: gallery.fullResolutionFolder
          ? normalizeDropboxPath(gallery.fullResolutionFolder)
          : '',
        kind,
        ...(sharedLinks ? { sharedLinks } : {}),
        coverPhoto: String(gallery.coverPhoto || '').trim(),
        segmentLabels: normalizeSegmentLabels(gallery.segmentLabels),
        segmentOrder: normalizeSegmentOrder(gallery.segmentOrder),
        selectionPinHash: String(gallery.selectionPinHash || ''),
        videos: normalizeGalleryVideos(gallery.videos),
        videosPublic: gallery.videosPublic === true,
        publicationConsent:
          gallery.publicationConsent === 'granted' || gallery.publicationConsent === 'denied'
            ? gallery.publicationConsent
            : 'unknown',
        active: gallery.active !== false,
        createdAt: String(gallery.createdAt || ''),
        updatedAt: String(gallery.updatedAt || ''),
      };
    })
    .filter((gallery) => gallery.title && (
      gallery.kind === 'sessions'
        ? gallery.sharedLinks.social && gallery.sharedLinks.full
        : gallery.folder
    ));

  return {
    version: 1,
    updatedAt: String(payload.updatedAt || ''),
    galleries,
  };
};

const getRegistryPath = () => `${getGalleryRoot()}/_sobotki-galleries.json`;
const getFavoritesPath = (gallery) => `${gallery.folder}/${FAVORITES_FILE_NAME}`;

const stringifyDropboxHeader = (payload) =>
  JSON.stringify(payload).replace(/[\u007f-\uffff]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  );

export const getGalleryRegistry = async ({ fresh = false } = {}) => {
  const now = Date.now();

  if (!fresh && cachedRegistryExpiresAt > now) {
    return cachedRegistry;
  }

  const accessToken = await getAccessToken();
  const dropboxResponse = await fetch(`${DROPBOX_CONTENT_URL}/files/download`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Dropbox-API-Arg': stringifyDropboxHeader({ path: getRegistryPath() }),
    },
  });

  if (!dropboxResponse.ok) {
    const errorSummary = await readDropboxError(dropboxResponse);

    throwDropboxAuthError(dropboxResponse, errorSummary);

    if (dropboxResponse.status === 409 && errorSummary.includes('not_found')) {
      cachedRegistry = null;
      cachedRegistryExpiresAt = now + 5_000;
      return null;
    }

    throw new GalleryError(
      'Nie udało się odczytać konfiguracji galerii.',
      502,
      'gallery_registry_read_failed'
    );
  }

  try {
    cachedRegistry = normalizeRegistry(await dropboxResponse.json());
    cachedRegistryExpiresAt = now + 5_000;
    return cachedRegistry;
  } catch (error) {
    if (error instanceof GalleryError) {
      throw error;
    }

    throw new GalleryError(
      'Plik konfiguracji galerii jest nieprawidłowy.',
      500,
      'invalid_gallery_registry'
    );
  }
};

const ensureGalleryRoot = async () => {
  try {
    await dropboxRpc('files/get_metadata', {
      path: getGalleryRoot(),
      include_deleted: false,
    });
  } catch (error) {
    if (!(error instanceof GalleryError) || error.code !== 'gallery_not_found') {
      throw error;
    }

    await dropboxRpc('files/create_folder_v2', {
      path: getGalleryRoot(),
      autorename: false,
    });
  }
};

export const ensureDropboxFolder = async (path) => {
  const normalizedPath = normalizeDropboxPath(path);

  try {
    await dropboxRpc('files/get_metadata', {
      path: normalizedPath,
      include_deleted: false,
    });
  } catch (error) {
    if (!(error instanceof GalleryError) || error.code !== 'gallery_not_found') {
      throw error;
    }

    await dropboxRpc('files/create_folder_v2', {
      path: normalizedPath,
      autorename: false,
    });
  }

  return normalizedPath;
};

export const getBestOfGallery = () => ({
  slug: 'best-of',
  title: 'Best Of',
  date: '',
  folder: `${getGalleryRoot()}/${BEST_OF_FOLDER_NAME}`,
  kind: 'portraits',
  coverPhoto: '',
  publicationConsent: 'granted',
  active: false,
  isBestOf: true,
  createdAt: '',
  updatedAt: '',
});

export const saveGalleryRegistry = async (registry) => {
  await ensureGalleryRoot();
  const normalized = normalizeRegistry({
    ...registry,
    version: 1,
    updatedAt: new Date().toISOString(),
  });
  const accessToken = await getAccessToken();
  const dropboxResponse = await fetch(`${DROPBOX_CONTENT_URL}/files/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': stringifyDropboxHeader({
        path: getRegistryPath(),
        mode: 'overwrite',
        autorename: false,
        mute: true,
        strict_conflict: false,
      }),
    },
    body: JSON.stringify(normalized, null, 2),
  });

  if (!dropboxResponse.ok) {
    throw new GalleryError(
      'Nie udało się zapisać konfiguracji galerii.',
      502,
      'gallery_registry_write_failed'
    );
  }

  cachedRegistry = normalized;
  cachedRegistryExpiresAt = Date.now() + 5_000;
  return normalized;
};

const normalizeFavoritesState = (payload) => {
  const selections = {};

  if (payload?.selections && typeof payload.selections === 'object') {
    Object.entries(payload.selections).forEach(([visitorId, photoNames]) => {
      if (!/^[a-zA-Z0-9_-]{8,80}$/.test(visitorId) || !Array.isArray(photoNames)) {
        return;
      }

      selections[visitorId] = [
        ...new Set(
          photoNames
            .map((photoName) => String(photoName || '').trim())
            .filter((photoName) => photoName && photoName.length <= 255)
        ),
      ].slice(0, 2000);
    });
  }

  return {
    version: 1,
    updatedAt: String(payload?.updatedAt || ''),
    selections,
  };
};

export const getGalleryFavorites = async (gallery) => {
  const accessToken = await getAccessToken();
  const dropboxResponse = await fetch(`${DROPBOX_CONTENT_URL}/files/download`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Dropbox-API-Arg': stringifyDropboxHeader({ path: getFavoritesPath(gallery) }),
    },
  });

  if (!dropboxResponse.ok) {
    const errorSummary = await readDropboxError(dropboxResponse);
    throwDropboxAuthError(dropboxResponse, errorSummary);

    if (dropboxResponse.status === 409 && errorSummary.includes('not_found')) {
      return normalizeFavoritesState(null);
    }

    throw new GalleryError(
      'Nie udało się odczytać wybranych zdjęć.',
      502,
      'gallery_favorites_read_failed'
    );
  }

  try {
    const metadata = JSON.parse(dropboxResponse.headers.get('Dropbox-API-Result') || '{}');
    return { ...normalizeFavoritesState(await dropboxResponse.json()), revision: metadata.rev };
  } catch {
    return normalizeFavoritesState(null);
  }
};

const saveGalleryFavorites = async (gallery, favorites) => {
  const normalized = normalizeFavoritesState({
    ...favorites,
    updatedAt: new Date().toISOString(),
  });
  const accessToken = await getAccessToken();
  const dropboxResponse = await fetch(`${DROPBOX_CONTENT_URL}/files/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': stringifyDropboxHeader({
        path: getFavoritesPath(gallery),
        mode: favorites.revision ? { '.tag': 'update', update: favorites.revision } : 'overwrite',
        autorename: false,
        mute: true,
        strict_conflict: false,
      }),
    },
    body: JSON.stringify(normalized, null, 2),
  });

  if (!dropboxResponse.ok) {
    if (dropboxResponse.status === 409) {
      throw new GalleryError('Wybór zmienił się na drugim urządzeniu. Spróbuj ponownie.', 409, 'favorites_conflict');
    }
    throw new GalleryError(
      'Nie udało się zapisać wybranych zdjęć.',
      502,
      'gallery_favorites_write_failed'
    );
  }

  return normalized;
};

export const getGalleryFavoriteSummary = async (gallery, visitorId = '') => {
  const favorites = await getGalleryFavorites(gallery);
  const counts = {};

  if (getGalleryKind(gallery) === 'weddings') {
    const selected = favorites.selections['couple-selection'] || [];
    return { counts: Object.fromEntries(selected.map((name) => [name, 1])), selected };
  }

  Object.values(favorites.selections).forEach((photoNames) => {
    photoNames.forEach((photoName) => {
      counts[photoName] = (counts[photoName] || 0) + 1;
    });
  });

  return {
    counts,
    selected: favorites.selections[visitorId] || [],
  };
};

export const setGalleryFavorite = async (gallery, visitorId, photoName, liked, retry = 0) => {
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(String(visitorId || ''))) {
    throw new GalleryError('Nie udało się zapisać wyboru.', 400, 'invalid_visitor_id');
  }

  const validPhotoName = validatePhotoName(photoName);
  const favorites = await getGalleryFavorites(gallery);
  const selected = new Set(favorites.selections[visitorId] || []);

  if (liked) {
    selected.add(validPhotoName);
  } else {
    selected.delete(validPhotoName);
  }

  if (selected.size > 2000) {
    throw new GalleryError('Wybrano zbyt wiele zdjęć.', 413, 'too_many_favorites');
  }

  if (selected.size) {
    favorites.selections[visitorId] = [...selected];
  } else {
    delete favorites.selections[visitorId];
  }

  let saved;
  try {
    saved = await saveGalleryFavorites(gallery, favorites);
  } catch (error) {
    if (error.code === 'favorites_conflict' && retry < 3) {
      return setGalleryFavorite(gallery, visitorId, photoName, liked, retry + 1);
    }
    throw error;
  }
  const counts = {};
  Object.values(saved.selections).forEach((photoNames) => {
    photoNames.forEach((name) => {
      counts[name] = (counts[name] || 0) + 1;
    });
  });

  return {
    count: getGalleryKind(gallery) === 'weddings' ? (liked ? 1 : 0) : counts[validPhotoName] || 0,
    selected: liked,
  };
};

export const listGalleryFolders = async () => {
  await ensureGalleryRoot();
  let result = await dropboxRpc('files/list_folder', {
    path: getGalleryRoot(),
    recursive: false,
    include_deleted: false,
    include_non_downloadable_files: false,
    limit: 2000,
  });
  const entries = [...result.entries];

  while (result.has_more) {
    result = await dropboxRpc('files/list_folder/continue', {
      cursor: result.cursor,
    });
    entries.push(...result.entries);
  }

  return entries
    .filter((entry) => entry?.['.tag'] === 'folder')
    .map((entry) => ({
      name: entry.name,
      path: normalizeDropboxPath(entry.path_display || entry.path_lower),
    }))
    .sort((first, second) => first.name.localeCompare(second.name, 'pl'));
};

const getFileExtension = (name) => {
  const lastDotIndex = name.lastIndexOf('.');
  return lastDotIndex >= 0 ? name.slice(lastDotIndex + 1).toLowerCase() : '';
};

export const validatePhotoName = (rawName) => {
  const name = String(rawName || '').trim();

  if (
    !name ||
    name.length > 255 ||
    name.includes('/') ||
    name.includes('\\') ||
    name === '.' ||
    name === '..' ||
    !IMAGE_EXTENSIONS.has(getFileExtension(name))
  ) {
    throw new GalleryError('Nie znaleziono takiego zdjęcia.', 404, 'photo_not_found');
  }

  return name;
};

export const buildPhotoPath = (gallery, rawName) => {
  if (!gallery.folder) {
    throw new GalleryError('Pobierz zdjęcia przez link do całego folderu.', 404, 'photo_not_found');
  }
  return `${gallery.folder}/${validatePhotoName(rawName)}`;
};

export const buildFullResolutionPhotoPath = (gallery, rawName) => {
  if (!gallery.fullResolutionFolder) {
    throw new GalleryError(
      'Folder zdjęć w pełnej rozdzielczości nie został ustawiony.',
      404,
      'full_resolution_folder_missing'
    );
  }

  return `${gallery.fullResolutionFolder}/${validatePhotoName(rawName)}`;
};

export const checkDropboxSharedFolder = (url) =>
  dropboxRpc('files/list_folder', { path: '', shared_link: { url }, limit: 1 });

const listPhotosInFolder = async (folder, gallery, sharedLink) => {
  let result = await dropboxRpc('files/list_folder', {
    path: folder,
    ...(sharedLink ? { shared_link: { url: sharedLink } } : {}),
    recursive: false,
    include_deleted: false,
    include_non_downloadable_files: false,
    limit: 2000,
  });
  const entries = [...result.entries];

  while (result.has_more) {
    result = await dropboxRpc('files/list_folder/continue', {
      cursor: result.cursor,
    });
    entries.push(...result.entries);
  }

  const isWeddingGallery = getGalleryKind(gallery) === 'weddings';

  const photos = entries
    .filter(
      (entry) =>
        entry?.['.tag'] === 'file' &&
        IMAGE_EXTENSIONS.has(getFileExtension(entry.name || ''))
    )
    .sort((first, second) => {
      if (isWeddingGallery) {
        return first.name.localeCompare(second.name, 'pl', {
          numeric: true,
          sensitivity: 'base',
        });
      }

      return (
        new Date(second.client_modified || second.server_modified || 0).getTime() -
        new Date(first.client_modified || first.server_modified || 0).getTime()
      );
    })
    .map((entry) => ({
      id: entry.id || `${entry.name}:${entry.rev}`,
      name: entry.name,
      rev: entry.rev,
      modifiedAt: entry.client_modified || entry.server_modified,
      size: entry.size,
    }));

  if (!isWeddingGallery) return photos;

  const photosBySegment = new Map();
  for (const photo of photos) {
    const { key } = getPhotoSegment(photo.name, gallery.segmentLabels);
    if (!photosBySegment.has(key)) photosBySegment.set(key, []);
    photosBySegment.get(key).push(photo);
  }
  return getGallerySegments(photos, gallery).flatMap(({ key }) => photosBySegment.get(key));
};

export const listGalleryPhotos = async (gallery) =>
  listPhotosInFolder(gallery.folder, gallery, gallery.sharedLinks?.social);

export const listGalleryFullResolutionPhotos = async (gallery) => {
  if (!gallery.fullResolutionFolder) {
    return [];
  }

  return listPhotosInFolder(gallery.fullResolutionFolder, gallery);
};

export const listMatchedFullResolutionPhotos = async (gallery) => {
  if (!gallery.fullResolutionFolder) {
    return [];
  }

  const [galleryPhotos, fullResolutionPhotos] = await Promise.all([
    listGalleryPhotos(gallery),
    listGalleryFullResolutionPhotos(gallery),
  ]);
  const originalsByName = new Map(
    fullResolutionPhotos.map((photo) => [photo.name.toLocaleLowerCase('pl-PL'), photo])
  );

  return galleryPhotos.flatMap((photo) => {
    const original = originalsByName.get(photo.name.toLocaleLowerCase('pl-PL'));
    return original ? [{ ...original, galleryPhotoName: photo.name }] : [];
  });
};

export const getPhotoThumbnail = async (path, requestedSize) => {
  const accessToken = await getAccessToken();
  const size =
    requestedSize === 'large'
      ? 'w2048h1536'
      : requestedSize === 'preview'
        ? 'w256h256'
        : 'w960h640';
  const dropboxResponse = await fetch(`${DROPBOX_CONTENT_URL}/files/get_thumbnail_v2`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Dropbox-API-Arg': stringifyDropboxHeader({
        resource: typeof path === 'string' ? { '.tag': 'path', path } : path,
        format: 'jpeg',
        size,
        mode: 'bestfit',
      }),
    },
  });

  if (!dropboxResponse.ok) {
    return null;
  }

  return dropboxResponse;
};

export const getGalleryPhotoThumbnail = (gallery, rawName, size) => {
  if (gallery.sharedLinks?.social) {
    return getPhotoThumbnail({
      '.tag': 'link',
      link: { url: gallery.sharedLinks.social, path: `/${validatePhotoName(rawName)}` },
    }, size);
  }
  return getPhotoThumbnail(buildPhotoPath(gallery, rawName), size);
};

export const getTemporaryPhotoLink = async (path) => {
  const result = await dropboxRpc('files/get_temporary_link', { path });

  if (!result.link) {
    throw new GalleryError(
      'Nie udało się przygotować zdjęcia do pobrania.',
      502,
      'download_link_failed'
    );
  }

  return result.link;
};

export const getPhotoFile = async (path) => {
  const accessToken = await getAccessToken();
  const dropboxResponse = await fetch(`${DROPBOX_CONTENT_URL}/files/download`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Dropbox-API-Arg': stringifyDropboxHeader({ path }),
    },
  });

  if (!dropboxResponse.ok) {
    const errorSummary = await readDropboxError(dropboxResponse);

    throwDropboxAuthError(dropboxResponse, errorSummary);

    if (dropboxResponse.status === 409 && errorSummary.includes('not_found')) {
      throw new GalleryError('Nie znaleziono takiego zdjęcia.', 404, 'photo_not_found');
    }

    throw new GalleryError(
      'Nie udało się pobrać jednego ze zdjęć.',
      502,
      'photo_download_failed'
    );
  }

  return dropboxResponse;
};

export const getDropboxFolderZip = async (path) => {
  const normalizedPath = normalizeDropboxPath(path);
  const accessToken = await getAccessToken();
  const dropboxResponse = await fetch(`${DROPBOX_CONTENT_URL}/files/download_zip`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Dropbox-API-Arg': stringifyDropboxHeader({ path: normalizedPath }),
    },
  });

  if (!dropboxResponse.ok) {
    const errorSummary = await readDropboxError(dropboxResponse);
    throwDropboxAuthError(dropboxResponse, errorSummary);

    if (errorSummary.includes('too_large')) {
      throw new GalleryError(
        'Folder zdjęć jest zbyt duży, aby Dropbox przygotował jedną paczkę ZIP.',
        413,
        'dropbox_zip_too_large'
      );
    }

    if (errorSummary.includes('too_many_files')) {
      throw new GalleryError(
        'Folder zawiera zbyt wiele plików, aby utworzyć jedną paczkę ZIP.',
        413,
        'dropbox_zip_too_many_files'
      );
    }

    throw new GalleryError(
      'Dropbox nie mógł przygotować paczki ZIP. Spróbuj ponownie za chwilę.',
      502,
      'dropbox_zip_failed'
    );
  }

  return dropboxResponse;
};

export const getDropboxBinaryStream = async (path, { zip = false, signal } = {}) => {
  const accessToken = await getAccessToken();
  const stream = await openDownloadStream(
    `${DROPBOX_CONTENT_URL}/files/${zip ? 'download_zip' : 'download'}`,
    {
      signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Dropbox-API-Arg': stringifyDropboxHeader({ path: normalizeDropboxPath(path) }),
      },
    }
  );
  if (stream.statusCode !== 200) {
    const summary = await readDownloadError(stream);
    throwDropboxAuthError({ status: stream.statusCode }, summary);
    throw new GalleryError(
      zip ? 'Dropbox nie mógł przygotować paczki ZIP.' : 'Nie udało się pobrać zdjęcia z Dropboxa.',
      502,
      'dropbox_stream_failed'
    );
  }
  return stream;
};

const wait = (milliseconds) =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

const getCompletedBatchEntries = (result) => {
  if (result?.['.tag'] !== 'complete') {
    return null;
  }

  if (Array.isArray(result.entries)) {
    return result.entries;
  }

  if (Array.isArray(result.complete?.entries)) {
    return result.complete.entries;
  }

  return Array.isArray(result.complete) ? result.complete : [];
};

const assertCopyBatchSucceeded = (entries, expectedCount) => {
  if (
    entries.length !== expectedCount ||
    entries.some((entry) => entry?.['.tag'] !== 'success')
  ) {
    throw new GalleryError(
      'Nie wszystkie wybrane zdjęcia udało się dodać do Best Of. Spróbuj ponownie.',
      502,
      'best_of_copy_failed'
    );
  }
};

export const copyPhotosBatch = async (photos) => {
  if (!Array.isArray(photos) || photos.length === 0) {
    return;
  }

  const entries = photos.map((photo) => ({
    from_path: normalizeDropboxPath(photo.sourcePath),
    to_path: normalizeDropboxPath(photo.destinationPath),
  }));
  let result = await dropboxRpc('files/copy_batch_v2', {
    entries,
    autorename: false,
  });
  let completedEntries = getCompletedBatchEntries(result);

  if (completedEntries) {
    assertCopyBatchSucceeded(completedEntries, entries.length);
    return;
  }

  if (result?.['.tag'] !== 'async_job_id' || !result.async_job_id) {
    throw new GalleryError(
      'Dropbox nie potwierdził dodania zdjęć do Best Of. Spróbuj ponownie.',
      502,
      'best_of_copy_failed'
    );
  }

  const deadline = Date.now() + 42_000;

  while (Date.now() < deadline) {
    await wait(500);
    result = await dropboxRpc('files/copy_batch/check_v2', {
      async_job_id: result.async_job_id,
    });
    completedEntries = getCompletedBatchEntries(result);

    if (completedEntries) {
      assertCopyBatchSucceeded(completedEntries, entries.length);
      return;
    }

    if (result?.['.tag'] !== 'in_progress') {
      throw new GalleryError(
        'Nie wszystkie wybrane zdjęcia udało się dodać do Best Of. Spróbuj ponownie.',
        502,
        'best_of_copy_failed'
      );
    }
  }

  throw new GalleryError(
    'Dodawanie zdjęć do Best Of trwa dłużej niż zwykle. Odśwież panel za chwilę.',
    504,
    'best_of_copy_timeout'
  );
};
