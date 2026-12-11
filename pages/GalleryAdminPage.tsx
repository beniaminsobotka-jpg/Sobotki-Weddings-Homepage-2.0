import React, { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  ExternalLink,
  Folder,
  Heart,
  Image,
  Loader2,
  LockKeyhole,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldX,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { sobotkiPortraitsLogoDataUrl } from '../assets/sobotkiPortraitsLogo';

const PIN_SAVED_NOTICE = 'Ustawienia galerii zapisane. PIN jest ustawiony.';

type GalleryRecord = {
  photosOnlySlug?: string;
  videos?: GalleryVideos;
  videosPublic?: boolean;
  slug: string;
  title: string;
  date: string;
  folder: string;
  fullResolutionFolder: string;
  kind: 'portraits' | 'weddings' | 'sessions';
  coverPhoto: string;
  segmentLabels: Record<string, string>;
  selectionPinConfigured: boolean;
  segments: GallerySegment[];
  photoCount: number | null;
  fullResolutionPhotoCount: number | null;
  matchedFullResolutionCount: number | null;
  publicationConsent: 'granted' | 'denied' | 'unknown';
  active: boolean;
  isBestOf?: boolean;
  createdAt: string;
  updatedAt: string;
};

type GallerySegment = {
  key: string;
  label: string;
  photoCount: number;
};

type GalleryVideos = Record<'creative' | 'family', {youtubeUrl:string;downloadUrl:string}>;
const emptyVideos = (): GalleryVideos => ({creative:{youtubeUrl:'',downloadUrl:''},family:{youtubeUrl:'',downloadUrl:''}});

type GalleryAdminMode = 'chooser' | GalleryRecord['kind'];

type AdminGalleryPhoto = {
  id: string;
  name: string;
  size: number;
  favoriteCount: number;
  hasFullResolution: boolean;
  fullResolutionSize: number;
  thumbnailUrl: string;
  largeUrl?: string;
  downloadUrl: string;
};

type CoverPhotoOrientation = 'loading' | 'landscape' | 'portrait' | 'error';

const canUseCoverPhoto = (orientation: CoverPhotoOrientation | undefined, allowPortrait: boolean) =>
  orientation === 'landscape' || (allowPortrait && orientation === 'portrait');

type DropboxFolder = {
  name: string;
  path: string;
};

type AdminData = {
  galleries: GalleryRecord[];
  folders: DropboxFolder[];
  galleryRoot: string;
  bestOf: GalleryRecord & { shareToken?: string };
};

type FormState = {
  videos: GalleryVideos;
  selectionPin: string;
  originalSlug: string;
  title: string;
  date: string;
  folder: string;
  fullResolutionFolder: string;
  slug: string;
  publicationConsent: 'granted' | 'denied' | '';
  segmentLabels: Record<string, string>;
  segmentOrder?: string[];
  active: boolean;
};

const emptyForm = (): FormState => ({
  videos: emptyVideos(),
  selectionPin: '',
  originalSlug: '',
  title: '',
  date: '',
  folder: '',
  fullResolutionFolder: '',
  slug: '',
  publicationConsent: '',
  segmentLabels: {},
  active: true,
});

const MAX_FULL_RESOLUTION_ZIP_BYTES = 2 * 1024 * 1024 * 1024;

const slugify = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' i ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 70);

const formatPhotoCount = (count: number | null) => {
  if (count === null) {
    return 'Liczba zdjęć niedostępna';
  }

  if (count === 1) {
    return '1 zdjęcie';
  }

  const modulo100 = count % 100;
  const modulo10 = count % 10;

  if ((modulo100 < 12 || modulo100 > 14) && modulo10 >= 2 && modulo10 <= 4) {
    return `${count} zdjęcia`;
  }

  return `${count} zdjęć`;
};

const getFolderKind = (folder: string): GalleryRecord['kind'] => {
  const folderParts = folder.split('/').filter(Boolean);
  const folderName = folderParts[folderParts.length - 1] || '';
  return /weddings/i.test(folderName) ? 'weddings' : 'portraits';
};

const loadCanvasImage = (source: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Nie udało się przygotować kodu QR.'));
    image.src = source;
  });

const canvasToA4Pdf = async (canvas: HTMLCanvasElement) => {
  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Nie udało się utworzyć pliku PDF.'))),
      'image/jpeg',
      0.98
    );
  });
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets = Array<number>(6).fill(0);
  let byteLength = 0;

  const append = (value: string | Uint8Array) => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    chunks.push(bytes);
    byteLength += bytes.byteLength;
  };
  const beginObject = (id: number) => {
    offsets[id] = byteLength;
    append(`${id} 0 obj\n`);
  };

  append('%PDF-1.4\n%Sobotki Portraits\n');
  beginObject(1);
  append('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  beginObject(2);
  append('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  beginObject(3);
  append(
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n'
  );
  beginObject(4);
  append(
    `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
  );
  append(jpegBytes);
  append('\nendstream\nendobj\n');

  const pageContent = encoder.encode('q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n');
  beginObject(5);
  append(`<< /Length ${pageContent.byteLength} >>\nstream\n`);
  append(pageContent);
  append('endstream\nendobj\n');

  const xrefOffset = byteLength;
  append('xref\n0 6\n0000000000 65535 f \n');
  for (let id = 1; id <= 5; id += 1) {
    append(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  append(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  const pdfBytes = new Uint8Array(byteLength);
  let writeOffset = 0;

  chunks.forEach((chunk) => {
    pdfBytes.set(chunk, writeOffset);
    writeOffset += chunk.byteLength;
  });

  return new Blob([pdfBytes.buffer], { type: 'application/pdf' });
};

const createSuffix = () => {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(5);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
};

const getErrorMessage = async (response: Response, fallback: string) => {
  const payload = await response.json().catch(() => null);
  return payload?.error || fallback;
};

const fetchWithTimeout = async (
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 15_000
) => {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
};

const getRequestErrorMessage = (error: unknown, fallback: string) =>
  error instanceof DOMException && error.name === 'AbortError'
    ? 'Dropbox nie odpowiedział w ciągu 15 sekund. Sprawdź token i uprawnienia aplikacji.'
    : error instanceof Error
      ? error.message
      : fallback;

const setNoIndex = () => {
  const robotsMeta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  const previousRobots = robotsMeta?.content;
  const activeRobotsMeta = robotsMeta || document.createElement('meta');

  activeRobotsMeta.name = 'robots';
  activeRobotsMeta.content = 'noindex, nofollow, noarchive';

  if (!robotsMeta) {
    document.head.appendChild(activeRobotsMeta);
  }

  return () => {
    if (robotsMeta && previousRobots) {
      robotsMeta.content = previousRobots;
    } else if (!robotsMeta) {
      activeRobotsMeta.remove();
    }
  };
};

const GalleryQrPreview = ({ url }: { url: string }) => {
  const [source, setSource] = useState('');

  useEffect(() => {
    let active = true;

    void QRCode.toDataURL(url, {
      width: 240,
      margin: 2,
      color: { dark: '#111111', light: '#F3F2ED' },
      errorCorrectionLevel: 'M',
    }).then((dataUrl) => {
      if (active) {
        setSource(dataUrl);
      }
    });

    return () => {
      active = false;
    };
  }, [url]);

  return source ? (
    <img src={source} alt="Kod QR galerii" className="h-28 w-28 rounded-xl" />
  ) : (
    <span className="flex h-28 w-28 items-center justify-center rounded-xl bg-black/5">
      <Loader2 size={20} className="animate-spin text-black/30" aria-hidden="true" />
    </span>
  );
};

const LoginView = ({
  configured,
  loadError,
  onAuthenticated,
}: {
  configured: boolean;
  loadError: string;
  onAuthenticated: () => Promise<void>;
}) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSubmitting(true);
    setError('');

    try {
      const response = await fetchWithTimeout('/api/admin-gallery-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się zalogować.'));
      }

      setPassword('');
      await onAuthenticated();
    } catch (loginError) {
      setError(getRequestErrorMessage(loginError, 'Nie udało się zalogować.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#111111] px-5 py-12 text-white">
      <div className="w-full max-w-md">
        <div className="text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/[0.04]">
            <LockKeyhole size={22} strokeWidth={1.5} aria-hidden="true" />
          </span>
          <p className="mt-8 font-sans text-[10px] font-bold uppercase tracking-[0.3em] text-white/42">
            Sobotki Portraits
          </p>
          <h1 className="mt-4 font-serif text-5xl font-black uppercase tracking-[-0.055em]">
            Panel galerii
          </h1>
          <p className="mx-auto mt-5 max-w-sm font-sans text-sm leading-6 text-white/55">
            Twórz galerie wydarzeń, przypisuj foldery Dropboxa i pobieraj gotowe kody QR.
          </p>
        </div>

        {!configured ? (
          <div className="mt-10 rounded-2xl border border-[#d42929]/[0.35] bg-[#d42929]/10 p-5 font-sans text-sm leading-6 text-white/[0.72]">
            <p className="font-bold text-white">Panel wymaga konfiguracji.</p>
            <p className="mt-2">
              Dodaj w Vercelu zmienną <code>GALLERY_ADMIN_PASSWORD</code>. Sesja zostanie
              podpisana kluczem aplikacji Dropbox.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-10">
            <label className="block font-sans text-[10px] font-bold uppercase tracking-[0.2em] text-white/50">
              Hasło administratora
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
                className="mt-3 min-h-14 w-full rounded-xl border border-white/15 bg-white/[0.06] px-4 font-sans text-base text-white outline-none transition-colors focus:border-white/45"
              />
            </label>
            {(error || loadError) && (
              <p className="mt-3 font-sans text-xs leading-5 text-[#ff8b8b]" role="alert">
                {error || loadError}
              </p>
            )}
            <button
              type="submit"
              disabled={isSubmitting || !password}
              className="mt-5 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#f3f2ed] px-6 font-sans text-[10px] font-bold uppercase tracking-[0.2em] text-black transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-40"
            >
              {isSubmitting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              Zaloguj się
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export const GalleryAdminPage: React.FC<{ mode?: GalleryAdminMode }> = ({
  mode = 'chooser',
}) => {
  const isSessions = mode === 'sessions';
  const panelLabel = isSessions ? 'Sesje' : mode === 'weddings' ? 'Weddings' : 'Portraits';
  const [authState, setAuthState] = useState<'checking' | 'login' | 'ready'>('checking');
  const [configured, setConfigured] = useState(true);
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [slugTouched, setSlugTouched] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState('');
  const [bestOfLinkCopied, setBestOfLinkCopied] = useState(false);
  const [oauthCode, setOauthCode] = useState('');
  const [oauthError, setOauthError] = useState('');
  const [oauthRefreshToken, setOauthRefreshToken] = useState('');
  const [isOauthLoading, setIsOauthLoading] = useState(false);
  const [oauthTokenCopied, setOauthTokenCopied] = useState(false);
  const [coverGallery, setCoverGallery] = useState<GalleryRecord | null>(null);
  const allowPortraitCover = coverGallery?.kind === 'sessions';
  const [coverPhotos, setCoverPhotos] = useState<AdminGalleryPhoto[]>([]);
  const [coverPhotoOrientations, setCoverPhotoOrientations] = useState<
    Record<string, CoverPhotoOrientation>
  >({});
  const [selectedCoverPhoto, setSelectedCoverPhoto] = useState('');
  const coverCandidate = coverPhotos.find((photo) => photo.name === selectedCoverPhoto);
  const [coverError, setCoverError] = useState('');
  const [isCoverLoading, setIsCoverLoading] = useState(false);
  const [browserGallery, setBrowserGallery] = useState<GalleryRecord | null>(null);
  const [browserPhotos, setBrowserPhotos] = useState<AdminGalleryPhoto[]>([]);
  const [selectedBrowserPhotos, setSelectedBrowserPhotos] = useState<Set<string>>(
    () => new Set()
  );
  const [browserError, setBrowserError] = useState('');
  const [isBrowserLoading, setIsBrowserLoading] = useState(false);
  const [showBrowserFavoritesOnly, setShowBrowserFavoritesOnly] = useState(false);
  const [isDownloadingBrowserFullResolution, setIsDownloadingBrowserFullResolution] =
    useState(false);
  const [browserDownloadProgress, setBrowserDownloadProgress] = useState('');
  const [cardGeneratingSlug, setCardGeneratingSlug] = useState('');
  const suffixRef = useRef('');

  useEffect(() => {
    if (!coverGallery && !browserGallery && !showForm) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [browserGallery, coverGallery, showForm]);

  const loadAdminData = async () => {
    setIsLoading(true);
    setError('');

    try {
      const response = await fetchWithTimeout('/api/admin-galleries', {
        headers: { Accept: 'application/json' },
      });

      if (response.status === 401) {
        setAuthState('login');
        setData(null);
        return;
      }

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się wczytać panelu.'));
      }

      setData((await response.json()) as AdminData);
      setAuthState('ready');
    } catch (loadError) {
      setError(getRequestErrorMessage(loadError, 'Nie udało się wczytać panelu.'));
      setAuthState('ready');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const restoreRobots = setNoIndex();
    const previousTitle = document.title;
    document.title = mode === 'chooser' ? 'Panel galerii — Sobotki' : `Panel galerii — Sobotki ${panelLabel}`;

    const checkSession = async () => {
      try {
        const response = await fetchWithTimeout('/api/admin-gallery-auth');
        const status = await response.json();
        setConfigured(status.configured === true);

        if (status.authenticated) {
          await loadAdminData();
        } else {
          setAuthState('login');
        }
      } catch {
        setError('Nie udało się połączyć z panelem.');
        setAuthState('login');
      }
    };

    void checkSession();

    return () => {
      document.title = previousTitle;
      restoreRobots();
    };
  }, [mode, panelLabel]);

  useEffect(() => {
    if (isSessions || !showForm || form.originalSlug || slugTouched) {
      return;
    }

    setForm((current) => ({
      ...current,
      slug: `${mode === 'weddings' ? 'slub' : 'portrety'}-${suffixRef.current}`,
    }));
  }, [form.title, form.originalSlug, isSessions, mode, showForm, slugTouched]);

  const origin = typeof window === 'undefined' ? 'https://www.sobotkiweddings.pl' : window.location.origin;
  const bestOfUrl = data?.bestOf?.shareToken ? `${origin}/best-of/${data.bestOf.shareToken}` : '';
  const visibleGalleries = useMemo(
    () =>
      data?.galleries.filter(
        (gallery) => (gallery.kind || getFolderKind(gallery.folder)) === mode
      ) || [],
    [data, mode]
  );
  const visibleFolders = useMemo(
    () => data?.folders.filter((folder) =>
      isSessions ? /sesja/i.test(folder.name) : getFolderKind(folder.path) === mode
    ) || [],
    [data, isSessions, mode]
  );
  const activeGalleries = useMemo(
    () => visibleGalleries.filter((gallery) => gallery.active).length,
    [visibleGalleries]
  );
  const displayedBrowserPhotos = useMemo(
    () =>
      showBrowserFavoritesOnly
        ? browserPhotos.filter((photo) => photo.favoriteCount > 0)
        : browserPhotos,
    [browserPhotos, showBrowserFavoritesOnly]
  );
  const favoriteOriginalCount = useMemo(
    () =>
      browserPhotos.filter(
        (photo) => photo.favoriteCount > 0 && photo.hasFullResolution
      ).length,
    [browserPhotos]
  );
  const favoritePhotoCount = useMemo(
    () => browserPhotos.filter((photo) => photo.favoriteCount > 0).length,
    [browserPhotos]
  );
  const editedGallery = data?.galleries.find((gallery) => gallery.slug === form.originalSlug);
  const detectedSegments = editedGallery?.segments || [];
  const segmentPositions = new Map(form.segmentOrder?.map((key, index) => [key, index]));
  const keepSessionLinks = Boolean(editedGallery && !editedGallery.folder && !form.folder && !form.fullResolutionFolder);
  const editedGallerySegments = segmentPositions.size
    ? [...detectedSegments].sort((first, second) =>
        (segmentPositions.get(first.key) ?? segmentPositions.size) -
        (segmentPositions.get(second.key) ?? segmentPositions.size)
      )
    : detectedSegments;

  const moveSegment = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= editedGallerySegments.length) return;
    const segmentOrder = editedGallerySegments.map((segment) => segment.key);
    [segmentOrder[index], segmentOrder[nextIndex]] = [segmentOrder[nextIndex], segmentOrder[index]];
    setForm((current) => ({ ...current, segmentOrder }));
  };

  const openCreateForm = () => {
    suffixRef.current = createSuffix();
    setSlugTouched(false);
    setForm({
      ...emptyForm(),
      folder: isSessions ? '' : visibleFolders[0]?.path || '',
    });
    setShowForm(true);
    setError('');
    setNotice('');
  };

  const startDropboxAuthorization = async () => {
    setIsOauthLoading(true);
    setOauthError('');

    try {
      const response = await fetchWithTimeout('/api/admin-dropbox-oauth');

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się otworzyć Dropboxa.'));
      }

      const payload = await response.json();

      if (!payload.authorizeUrl) {
        throw new Error('Dropbox nie zwrócił adresu autoryzacji.');
      }

      window.open(payload.authorizeUrl, '_blank', 'noopener,noreferrer');
    } catch (authorizationError) {
      setOauthError(
        getRequestErrorMessage(authorizationError, 'Nie udało się otworzyć Dropboxa.')
      );
    } finally {
      setIsOauthLoading(false);
    }
  };

  const exchangeDropboxCode = async (event: FormEvent) => {
    event.preventDefault();
    setIsOauthLoading(true);
    setOauthError('');
    setOauthRefreshToken('');

    try {
      const response = await fetchWithTimeout('/api/admin-dropbox-oauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: oauthCode }),
      });

      if (!response.ok) {
        throw new Error(
          await getErrorMessage(response, 'Nie udało się wygenerować refresh tokenu.')
        );
      }

      const payload = await response.json();

      if (!payload.refreshToken) {
        throw new Error('Dropbox nie zwrócił refresh tokenu.');
      }

      setOauthRefreshToken(payload.refreshToken);
      setOauthCode('');
    } catch (exchangeError) {
      setOauthError(
        getRequestErrorMessage(exchangeError, 'Nie udało się wygenerować refresh tokenu.')
      );
    } finally {
      setIsOauthLoading(false);
    }
  };

  const copyRefreshToken = async () => {
    await navigator.clipboard.writeText(oauthRefreshToken);
    setOauthTokenCopied(true);
    window.setTimeout(() => setOauthTokenCopied(false), 1800);
  };

  const openCoverPicker = async (gallery: GalleryRecord) => {
    setCoverGallery(gallery);
    setCoverPhotos([]);
    setCoverPhotoOrientations({});
    setSelectedCoverPhoto(gallery.coverPhoto || '');
    setCoverError('');
    setIsCoverLoading(true);

    try {
      const response = await fetchWithTimeout(
        `/api/admin-galleries?photosFor=${encodeURIComponent(gallery.slug)}`
      );

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się wczytać zdjęć.'));
      }

      const payload = await response.json();
      const photos = Array.isArray(payload.photos) ? payload.photos : [];
      setCoverPhotos(photos);
      setCoverPhotoOrientations(
        Object.fromEntries(
          photos.map((photo: AdminGalleryPhoto) => [photo.name, 'loading'])
        )
      );
      setSelectedCoverPhoto(payload.coverPhoto || '');
    } catch (photoError) {
      setCoverError(getRequestErrorMessage(photoError, 'Nie udało się wczytać zdjęć.'));
    } finally {
      setIsCoverLoading(false);
    }
  };

  const registerCoverPhotoOrientation = (
    photoName: string,
    naturalWidth: number,
    naturalHeight: number
  ) => {
    const orientation: CoverPhotoOrientation =
      naturalWidth > naturalHeight ? 'landscape' : 'portrait';

    setCoverPhotoOrientations((current) => ({
      ...current,
      [photoName]: orientation,
    }));

    if (!canUseCoverPhoto(orientation, allowPortraitCover)) {
      setSelectedCoverPhoto((current) => (current === photoName ? '' : current));
    }
  };

  const saveCoverPhoto = async (photoName: string) => {
    if (!coverGallery) {
      return;
    }

    setIsCoverLoading(true);
    setCoverError('');

    try {
      const response = await fetchWithTimeout('/api/admin-galleries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_cover',
          slug: coverGallery.slug,
          photoName,
        }),
      });

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się ustawić okładki.'));
      }

      setData((await response.json()) as AdminData);
      setCoverGallery(null);
      setNotice(photoName ? 'Okładka galerii została ustawiona.' : 'Okładka została usunięta.');
    } catch (saveError) {
      setCoverError(getRequestErrorMessage(saveError, 'Nie udało się ustawić okładki.'));
    } finally {
      setIsCoverLoading(false);
    }
  };

  const openAdminBrowser = async (gallery: GalleryRecord, favoritesOnly = false) => {
    setBrowserGallery(gallery);
    setBrowserPhotos([]);
    setSelectedBrowserPhotos(new Set());
    setShowBrowserFavoritesOnly(favoritesOnly);
    setBrowserDownloadProgress('');
    setBrowserError('');
    setIsBrowserLoading(true);

    try {
      const response = await fetchWithTimeout(
        `/api/admin-galleries?photosFor=${encodeURIComponent(gallery.slug)}`,
        {},
        30_000
      );

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się wczytać zdjęć.'));
      }

      const payload = await response.json();
      setBrowserPhotos(Array.isArray(payload.photos) ? payload.photos : []);
    } catch (photoError) {
      setBrowserError(getRequestErrorMessage(photoError, 'Nie udało się wczytać zdjęć.'));
    } finally {
      setIsBrowserLoading(false);
    }
  };

  const downloadFavoriteFullResolutionPhotos = async () => {
    if (!browserGallery || isDownloadingBrowserFullResolution) {
      return;
    }

    const favoriteOriginals = browserPhotos.filter(
      (photo) => photo.favoriteCount > 0 && photo.hasFullResolution
    );

    if (!favoriteOriginals.length) {
      setBrowserError('Brakuje oryginałów odpowiadających wybranym zdjęciom.');
      return;
    }

    setIsDownloadingBrowserFullResolution(true);
    setBrowserError('');

    try {
      const totalBytes = favoriteOriginals.reduce(
        (total, photo) => total + Math.max(0, Number(photo.fullResolutionSize) || 0),
        0
      );

      if (totalBytes > MAX_FULL_RESOLUTION_ZIP_BYTES) {
        throw new Error('Wybrane zdjęcia przekraczają limit 2 GB jednej paczki ZIP.');
      }

      setBrowserDownloadProgress('Przygotowuję jedną paczkę ZIP…');
      const frameName = `gallery-download-${Date.now()}`;
      const frame = document.createElement('iframe');
      frame.name = frameName;
      frame.hidden = true;
      document.body.appendChild(frame);

      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/api/gallery-batch-download';
      form.target = frameName;
      form.hidden = true;

      const fields: Record<string, string> = {
        slug: browserGallery.slug,
        names: JSON.stringify(favoriteOriginals.map((photo) => photo.name)),
        source: 'full',
        admin: 'true',
      };

      Object.entries(fields).forEach(([name, value]) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
      });

      document.body.appendChild(form);
      form.submit();
      form.remove();
      window.setTimeout(() => frame.remove(), 10 * 60 * 1000);
    } catch (downloadError) {
      setBrowserError(
        getRequestErrorMessage(
          downloadError,
          'Nie udało się pobrać zdjęć w pełnej rozdzielczości.'
        )
      );
    } finally {
      setIsDownloadingBrowserFullResolution(false);
      setBrowserDownloadProgress('');
    }
  };

  const toggleBrowserPhoto = (photoName: string) => {
    if (!browserGallery || browserGallery.isBestOf || browserGallery.publicationConsent !== 'granted') {
      return;
    }

    setBrowserError('');
    setSelectedBrowserPhotos((current) => {
      const next = new Set(current);

      if (next.has(photoName)) {
        next.delete(photoName);
      } else {
        next.add(photoName);
      }

      return next;
    });
  };

  const addSelectedToBestOf = async () => {
    if (!browserGallery || !selectedBrowserPhotos.size) {
      return;
    }

    setIsBrowserLoading(true);
    setBrowserError('');

    try {
      const response = await fetchWithTimeout(
        '/api/admin-galleries',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'add_to_best_of',
            slug: browserGallery.slug,
            photoNames: [...selectedBrowserPhotos],
          }),
        },
        60_000
      );

      if (!response.ok) {
        throw new Error(
          await getErrorMessage(response, 'Nie udało się dodać zdjęć do Best Of.')
        );
      }

      const payload = await response.json();
      const addedCount = Number(payload.addedCount || 0);
      const skippedCount = Number(payload.skippedCount || 0);

      setData(payload as AdminData);
      setBrowserGallery(null);
      setSelectedBrowserPhotos(new Set());
      setNotice(
        addedCount > 0
          ? `Dodano ${addedCount} zdjęć do Best Of.${
              skippedCount > 0 ? ` ${skippedCount} było już wcześniej dodanych.` : ''
            }`
          : 'Wszystkie wybrane zdjęcia były już w Best Of.'
      );
    } catch (addError) {
      setBrowserError(
        getRequestErrorMessage(addError, 'Nie udało się dodać zdjęć do Best Of.')
      );
    } finally {
      setIsBrowserLoading(false);
    }
  };

  const openEditForm = (gallery: GalleryRecord) => {
    suffixRef.current = '';
    setSlugTouched(true);
    setForm({
      originalSlug: gallery.slug,
      videos: gallery.videos || emptyVideos(),
      selectionPin: '',
      title: gallery.title,
      date: gallery.date,
      folder: gallery.folder,
      fullResolutionFolder: gallery.fullResolutionFolder || '',
      slug: gallery.slug,
      publicationConsent:
        gallery.publicationConsent === 'granted' || gallery.publicationConsent === 'denied'
          ? gallery.publicationConsent
          : '',
      segmentLabels: Object.fromEntries(
        (gallery.segments || []).map((segment) => [
          segment.key,
          gallery.segmentLabels?.[segment.key] || segment.label,
        ])
      ),
      active: gallery.active,
    });
    setShowForm(true);
    setError('');
    setNotice('');
  };

  const saveGallery = async (event: FormEvent) => {
    event.preventDefault();
    setIsLoading(true);
    setError('');

    try {
      const response = await fetch('/api/admin-galleries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: isSessions ? 'save_session' : 'save',
          gallery: isSessions
            ? {
                originalSlug: form.originalSlug, title: form.title,
                folder: form.folder, fullResolutionFolder: form.fullResolutionFolder,
              }
            : form,
        }),
      });

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się zapisać galerii.'));
      }

      setData((await response.json()) as AdminData);
      setShowForm(false);
      setNotice(form.selectionPin
        ? PIN_SAVED_NOTICE
        : form.originalSlug ? 'Zmiany zostały zapisane.' : 'Galeria jest gotowa.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Nie udało się zapisać galerii.');
    } finally {
      setIsLoading(false);
    }
  };

  const setGalleryActive = async (gallery: GalleryRecord, active: boolean) => {
    setIsLoading(true);
    setError('');

    try {
      const response = await fetch('/api/admin-galleries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_active', slug: gallery.slug, active }),
      });

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się zmienić galerii.'));
      }

      setData((await response.json()) as AdminData);
      setNotice(active ? 'Galeria jest ponownie aktywna.' : 'Galeria została zarchiwizowana.');
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : 'Nie udało się zmienić galerii.');
    } finally {
      setIsLoading(false);
    }
  };

  const deleteGallery = async (gallery: GalleryRecord) => {
    if (gallery.active) {
      setError('Najpierw przenieś galerię do archiwum.');
      return;
    }

    const confirmed = window.confirm(
      `Usunąć galerię „${gallery.title}”? Jej publiczny adres przestanie działać. Folder i zdjęcia na Dropboxie pozostaną bez zmian.`
    );

    if (!confirmed) {
      return;
    }

    setIsLoading(true);
    setError('');
    setNotice('');

    try {
      const response = await fetchWithTimeout('/api/admin-galleries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', slug: gallery.slug }),
      });

      if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Nie udało się usunąć galerii.'));
      }

      setData((await response.json()) as AdminData);
      setNotice('Galeria została usunięta. Zdjęcia na Dropboxie pozostały bez zmian.');
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : 'Nie udało się usunąć galerii.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const copyGalleryUrl = async (gallery: GalleryRecord) => {
    const updatedAt = new Date(gallery.updatedAt).getTime();
    const version = Number.isFinite(updatedAt) ? updatedAt.toString(36) : '';
    const url = `${origin}/galeria/${gallery.slug}${version ? `?v=${version}` : ''}`;
    await navigator.clipboard.writeText(url);
    setCopiedSlug(gallery.slug);
    window.setTimeout(() => setCopiedSlug(''), 1800);
  };

  const copyPhotosOnlyUrl = async (gallery: GalleryRecord) => {
    setIsLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin-galleries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'photos_only_link', slug: gallery.slug }),
      });
      if (!response.ok) throw new Error(await getErrorMessage(response, 'Nie udało się przygotować linku.'));
      const { photosOnlySlug } = await response.json() as { photosOnlySlug: string };
      const url = `${origin}/galeria/${photosOnlySlug}`;
      try {
        await navigator.clipboard.writeText(url);
        setNotice('Skopiowano link do galerii bez filmów. Możesz wysłać go przyszłym parom.');
      } catch {
        window.prompt('Skopiuj link do galerii bez filmów:', url);
      }
    } catch (linkError) {
      setError(linkError instanceof Error ? linkError.message : 'Nie udało się przygotować linku.');
    } finally {
      setIsLoading(false);
    }
  };

  const downloadQr = async (gallery: GalleryRecord) => {
    const dataUrl = await QRCode.toDataURL(`${origin}/galeria/${gallery.slug}`, {
      width: 1200,
      margin: 4,
      color: { dark: '#111111', light: '#F3F2ED' },
      errorCorrectionLevel: 'H',
    });
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `qr-${gallery.slug}.png`;
    link.click();
  };

  const downloadGalleryCard = async (gallery: GalleryRecord) => {
    setCardGeneratingSlug(gallery.slug);
    setError('');

    try {
      await document.fonts.ready;
      await Promise.all([
        document.fonts.load('800 180px "podium-sharp-variable"'),
        document.fonts.load('italic 58px "Playfair Display"'),
        document.fonts.load('700 32px "DM Sans"'),
      ]);

      const galleryUrl = `${origin}/galeria/${gallery.slug}`;
      const qrCanvas = document.createElement('canvas');
      await QRCode.toCanvas(qrCanvas, galleryUrl, {
        width: 1600,
        margin: 2,
        color: { dark: '#000000', light: '#FFFFFF' },
        errorCorrectionLevel: 'H',
      });
      const logoImage = await loadCanvasImage(sobotkiPortraitsLogoDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = 2480;
      canvas.height = 3508;
      const context = canvas.getContext('2d');

      if (!context) {
        throw new Error('Nie udało się przygotować karty A4.');
      }

      context.fillStyle = '#FFFFFF';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#000000';
      context.textAlign = 'center';
      context.textBaseline = 'middle';

      const drawFittedText = (
        text: string,
        y: number,
        maxWidth: number,
        initialSize: number,
        font: (size: number) => string
      ) => {
        let size = initialSize;
        context.font = font(size);

        while (context.measureText(text).width > maxWidth && size > 24) {
          size -= 2;
          context.font = font(size);
        }

        context.fillText(text, canvas.width / 2, y);
      };

      drawFittedText(
        'POBIERZ ZDJĘCIA',
        470,
        2110,
        270,
        (size) => `800 ${size}px "podium-sharp-variable", "Arial Narrow", sans-serif`
      );
      drawFittedText(
        'NA TELEFON',
        720,
        1700,
        270,
        (size) => `800 ${size}px "podium-sharp-variable", "Arial Narrow", sans-serif`
      );
      drawFittedText(
        'Zeskanuj kod, aby otworzyć galerię zdjęć z dzisiejszej imprezy',
        930,
        2050,
        60,
        (size) => `italic ${size}px "Playfair Display", serif`
      );

      const qrSize = 1500;
      context.drawImage(qrCanvas, (canvas.width - qrSize) / 2, 1070, qrSize, qrSize);

      const blackLogo = document.createElement('canvas');
      blackLogo.width = logoImage.naturalWidth;
      blackLogo.height = logoImage.naturalHeight;
      const logoContext = blackLogo.getContext('2d');

      if (!logoContext) {
        throw new Error('Nie udało się przygotować logo na karcie.');
      }

      logoContext.drawImage(logoImage, 0, 0);
      logoContext.globalCompositeOperation = 'source-in';
      logoContext.fillStyle = '#000000';
      logoContext.fillRect(0, 0, blackLogo.width, blackLogo.height);
      const logoWidth = 1000;
      const logoHeight = logoWidth * (blackLogo.height / blackLogo.width);
      context.drawImage(blackLogo, (canvas.width - logoWidth) / 2, 2920, logoWidth, logoHeight);

      context.strokeStyle = '#D8D8D8';
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(620, 3270);
      context.lineTo(1860, 3270);
      context.stroke();

      const galleryLabel = [gallery.title, gallery.date].filter(Boolean).join(' · ');
      drawFittedText(
        `KARTA DO GALERII: ${galleryLabel}`.toUpperCase(),
        3340,
        1900,
        30,
        (size) => `700 ${size}px "DM Sans", sans-serif`
      );

      const pdf = await canvasToA4Pdf(canvas);
      const pdfUrl = URL.createObjectURL(pdf);
      const link = document.createElement('a');
      link.href = pdfUrl;
      link.download = `karta-a4-${gallery.slug}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 1000);
    } catch (cardError) {
      setError(
        cardError instanceof Error ? cardError.message : 'Nie udało się przygotować karty A4.'
      );
    } finally {
      setCardGeneratingSlug('');
    }
  };

  const logout = async () => {
    await fetch('/api/admin-gallery-auth', { method: 'DELETE' });
    setData(null);
    setAuthState('login');
  };

  if (authState === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#111111] text-white">
        <Loader2 size={28} className="animate-spin text-white/50" aria-label="Wczytuję panel" />
      </div>
    );
  }

  if (authState === 'login') {
    return (
      <LoginView
        configured={configured}
        loadError={error}
        onAuthenticated={loadAdminData}
      />
    );
  }

  if (mode === 'chooser') {
    const portraitGalleries =
      data?.galleries.filter(
        (gallery) => (gallery.kind || getFolderKind(gallery.folder)) === 'portraits'
      ) || [];
    const weddingGalleries =
      data?.galleries.filter(
        (gallery) => (gallery.kind || getFolderKind(gallery.folder)) === 'weddings'
      ) || [];

    const sessionCount = data?.galleries.filter((gallery) => gallery.kind === 'sessions').length || 0;

    return (
      <div className="min-h-screen bg-[#f3f2ed] text-brand-black">
        <header className="bg-[#111111] px-5 py-7 text-white sm:px-8 sm:py-9">
          <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-4">
            <div>
              <p className="font-sans text-[9px] font-bold uppercase tracking-[0.28em] text-white/40">
                Sobotki
              </p>
              <h1 className="mt-1 font-serif text-2xl font-black uppercase tracking-[-0.04em] sm:text-3xl">
                Wybierz panel galerii
              </h1>
            </div>
            <button
              type="button"
              onClick={logout}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 px-4 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-white/70 transition-colors hover:border-white/35 hover:text-white"
            >
              <LogOut size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Wyloguj</span>
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-[1180px] px-4 py-10 sm:px-8 sm:py-16">
          <div className="max-w-2xl">
            <p className="font-sans text-[9px] font-bold uppercase tracking-[0.24em] text-black/38">
              Panel galerii
            </p>
            <h2 className="mt-3 font-serif text-4xl font-black uppercase tracking-[-0.05em] sm:text-6xl">
              Nad czym dziś pracujesz?
            </h2>
            <p className="mt-5 font-sans text-sm leading-6 text-black/52">
              Foldery zawierające w nazwie słowo WEDDINGS pojawiają się w panelu reportaży.
              Foldery z „SESJA” w nazwie pojawiają się w panelu Sesje.
            </p>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-3">
            <Link
              to="/panel/galerie/portraits"
              className="group relative min-h-[300px] overflow-hidden rounded-3xl bg-[#111111] p-7 text-white transition-transform hover:-translate-y-1 sm:p-9"
            >
              <div className="pointer-events-none absolute inset-0 opacity-[0.06]" style={{ backgroundImage: 'url(/noise.svg)' }} />
              <div className="relative flex h-full flex-col">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/[0.06]">
                  <Camera size={20} aria-hidden="true" />
                </span>
                <p className="mt-auto font-sans text-[9px] font-bold uppercase tracking-[0.22em] text-white/42">
                  {portraitGalleries.length} {portraitGalleries.length === 1 ? 'galeria' : 'galerii'}
                </p>
                <h3 className="mt-2 font-serif text-5xl font-black uppercase tracking-[-0.055em]">
                  Portraits
                </h3>
                <p className="mt-3 max-w-md font-sans text-sm leading-6 text-white/52">
                  Galerie tworzone na żywo, kody QR, karty A4 i biblioteka Best Of.
                </p>
              </div>
            </Link>

            <Link
              to="/panel/galerie/weddings"
              className="group min-h-[300px] rounded-3xl border border-black/10 bg-white/55 p-7 transition-transform hover:-translate-y-1 sm:p-9"
            >
              <div className="flex h-full flex-col">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-black/10 bg-black/[0.03]">
                  <Image size={20} aria-hidden="true" />
                </span>
                <p className="mt-auto font-sans text-[9px] font-bold uppercase tracking-[0.22em] text-black/38">
                  {weddingGalleries.length} {weddingGalleries.length === 1 ? 'galeria' : 'galerii'}
                </p>
                <h3 className="mt-2 font-serif text-5xl font-black uppercase tracking-[-0.055em]">
                  Weddings
                </h3>
                <p className="mt-3 max-w-md font-sans text-sm leading-6 text-black/50">
                  Pełne reportaże ślubne, okładki, wybieranie i pobieranie wielu zdjęć.
                </p>
              </div>
            </Link>

            <Link
              to="/panel/galerie/sesje"
              className="group min-h-[300px] rounded-3xl border border-black/10 bg-white/55 p-7 transition-transform hover:-translate-y-1 sm:p-9"
            >
              <div className="flex h-full flex-col">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-black/10 bg-black/[0.03]">
                  <Folder size={20} aria-hidden="true" />
                </span>
                <p className="mt-auto font-sans text-[9px] font-bold uppercase tracking-[0.22em] text-black/38">
                  {sessionCount} {sessionCount === 1 ? 'galeria' : 'galerii'}
                </p>
                <h3 className="mt-2 font-serif text-5xl font-black uppercase tracking-[-0.055em]">Sesje</h3>
                <p className="mt-3 font-sans text-sm leading-6 text-black/50">
                  Sesje wizerunkowe, ciążowe i inne. Wybierz folder do podglądu i folder z oryginałami.
                </p>
              </div>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f3f2ed] text-brand-black">
      <header className="bg-[#111111] px-5 py-6 text-white sm:px-8 sm:py-8">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4">
          <div>
            <p className="font-sans text-[9px] font-bold uppercase tracking-[0.28em] text-white/40">
              Sobotki {panelLabel}
            </p>
            <h1 className="mt-1 font-serif text-2xl font-black uppercase tracking-[-0.04em] sm:text-3xl">
              Panel {panelLabel}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/panel/galerie"
              className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-4 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-white/70 transition-colors hover:border-white/35 hover:text-white"
            >
              Zmień panel
            </Link>
            <button
              type="button"
              onClick={logout}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-white/70 transition-colors hover:border-white/35 hover:text-white"
              aria-label="Wyloguj"
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] px-4 py-7 sm:px-8 sm:py-10">
        <section className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-black/[0.08] bg-white/[0.45] p-5">
            <p className="font-sans text-[9px] font-bold uppercase tracking-[0.2em] text-black/[0.38]">Galerie</p>
            <p className="mt-2 font-serif text-4xl font-black">{visibleGalleries.length}</p>
          </div>
          <div className="rounded-2xl border border-black/[0.08] bg-white/[0.45] p-5">
            <p className="font-sans text-[9px] font-bold uppercase tracking-[0.2em] text-black/[0.38]">Aktywne</p>
            <p className="mt-2 font-serif text-4xl font-black">{activeGalleries}</p>
          </div>
          <div className="rounded-2xl border border-black/[0.08] bg-white/[0.45] p-5">
            <p className="font-sans text-[9px] font-bold uppercase tracking-[0.2em] text-black/[0.38]">Foldery Dropbox</p>
            <p className="mt-2 font-serif text-4xl font-black">{visibleFolders.length}</p>
          </div>
        </section>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-3xl font-black uppercase tracking-[-0.04em]">Twoje galerie</h2>
            <p className="mt-1 font-sans text-xs text-black/45">
              Folder główny: {data?.galleryRoot || '/Galerie'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAdminData()}
              disabled={isLoading}
              aria-label="Odśwież foldery i galerie"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-black/10 transition-colors hover:bg-black hover:text-white disabled:opacity-40"
            >
              <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              disabled={!data || visibleFolders.length < (isSessions ? 2 : 1)}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-black px-5 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-white transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <Plus size={16} aria-hidden="true" />
              Nowa galeria
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-5 rounded-xl border border-[#d42929]/25 bg-[#d42929]/[0.08] px-4 py-3 font-sans text-xs text-[#9f1e1e]" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div
            className={`flex items-center gap-2 rounded-xl border border-emerald-700/15 px-4 py-3 font-sans text-xs text-emerald-900 ${
              notice === PIN_SAVED_NOTICE
                ? 'fixed inset-x-4 bottom-4 z-[9999] bg-[#edf6ef] shadow-lg sm:left-auto sm:right-6'
                : 'mt-5 bg-emerald-700/[0.07]'
            }`}
            role="status"
          >
            <Check size={15} aria-hidden="true" />
            {notice}
            {notice === PIN_SAVED_NOTICE && (
              <button type="button" className="ml-auto p-2" onClick={() => setNotice('')} aria-label="Zamknij potwierdzenie">
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {mode === 'portraits' && data?.bestOf && (
          <section className="relative mt-7 overflow-hidden rounded-3xl bg-[#111111] p-6 text-white sm:p-8">
            <div
              className="pointer-events-none absolute inset-0 opacity-[0.06]"
              style={{ backgroundImage: 'url(/noise.svg)' }}
              aria-hidden="true"
            />
            <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
              <div className="flex items-start gap-4">
                <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.06]">
                  <Sparkles size={20} aria-hidden="true" />
                </span>
                <div>
                  <p className="font-sans text-[9px] font-bold uppercase tracking-[0.24em] text-white/42">
                    Biblioteka najlepszych kadrów
                  </p>
                  <h2 className="mt-2 font-serif text-4xl font-black uppercase tracking-[-0.045em]">
                    Best Of
                  </h2>
                  <p className="mt-2 font-sans text-xs leading-5 text-white/52">
                    {formatPhotoCount(data.bestOf.photoCount)} gotowych do wykorzystania w social mediach i ofercie.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!bestOfUrl}
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(bestOfUrl); }
                    catch { window.prompt('Skopiuj link do Best Of:', bestOfUrl); return; }
                    setBestOfLinkCopied(true);
                    window.setTimeout(() => setBestOfLinkCopied(false), 1800);
                  }}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-white/20 px-5 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-white transition-colors hover:bg-white hover:text-black"
                >
                  {bestOfLinkCopied ? <Check size={16} /> : <Copy size={16} />}
                  {bestOfLinkCopied ? 'Skopiowano' : 'Kopiuj link dla gości'}
                </button>
                <a
                  href="/panel/galerie/best-of"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-6 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-black transition-opacity hover:opacity-85"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  Otwórz galerię Best Of
                </a>
              </div>
            </div>
          </section>
        )}

        {!data && (
          <section className="mt-7 rounded-2xl border border-black/10 bg-white/60 p-5 sm:p-7">
            <p className="font-sans text-[9px] font-bold uppercase tracking-[0.2em] text-black/40">
              Trwałe połączenie
            </p>
            <h3 className="mt-2 font-serif text-2xl font-black uppercase tracking-[-0.035em]">
              Połącz Dropbox przez OAuth
            </h3>
            <p className="mt-3 max-w-2xl font-sans text-sm leading-6 text-black/55">
              Panel poprosi Dropbox o właściwe uprawnienia i wygeneruje refresh token, który nie
              wygasa po kilku godzinach.
            </p>

            <div className="mt-6 grid gap-5 lg:grid-cols-2">
              <div className="rounded-xl border border-black/[0.08] p-4">
                <p className="font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-black/65">
                  1. Autoryzuj konto
                </p>
                <p className="mt-2 font-sans text-xs leading-5 text-black/48">
                  Dropbox otworzy się w nowej karcie. Zatwierdź dostęp, a następnie skopiuj
                  wyświetlony kod.
                </p>
                <button
                  type="button"
                  onClick={() => void startDropboxAuthorization()}
                  disabled={isOauthLoading}
                  className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-black px-5 font-sans text-[9px] font-bold uppercase tracking-[0.16em] text-white disabled:opacity-40"
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  Otwórz autoryzację Dropbox
                </button>
              </div>

              <form onSubmit={exchangeDropboxCode} className="rounded-xl border border-black/[0.08] p-4">
                <label className="block font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-black/65">
                  2. Wklej kod Dropbox
                  <input
                    type="text"
                    value={oauthCode}
                    onChange={(event) => setOauthCode(event.target.value)}
                    autoComplete="off"
                    className="mt-3 min-h-12 w-full rounded-xl border border-black/10 bg-white px-3 font-mono text-xs outline-none focus:border-black/35"
                  />
                </label>
                <button
                  type="submit"
                  disabled={isOauthLoading || !oauthCode.trim()}
                  className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border border-black/15 px-5 font-sans text-[9px] font-bold uppercase tracking-[0.16em] disabled:opacity-35"
                >
                  {isOauthLoading && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                  Wygeneruj refresh token
                </button>
              </form>
            </div>

            {oauthError && (
              <p className="mt-4 font-sans text-xs leading-5 text-[#a62020]" role="alert">
                {oauthError}
              </p>
            )}

            {oauthRefreshToken && (
              <div className="mt-5 rounded-xl border border-emerald-800/15 bg-emerald-700/[0.06] p-4">
                <p className="font-sans text-xs font-bold text-emerald-950">
                  Refresh token został wygenerowany.
                </p>
                <p className="mt-2 font-sans text-xs leading-5 text-emerald-950/65">
                  Skopiuj go teraz i dodaj w Vercelu jako <code>DROPBOX_REFRESH_TOKEN</code> dla
                  Production. Usuń wtedy <code>DROPBOX_ACCESS_TOKEN</code>. Token zniknie po
                  odświeżeniu tej strony.
                </p>
                <div className="mt-3 flex gap-2">
                  <input
                    type="password"
                    readOnly
                    value={oauthRefreshToken}
                    aria-label="Wygenerowany refresh token"
                    className="min-h-11 min-w-0 flex-1 rounded-xl border border-emerald-900/10 bg-white px-3 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void copyRefreshToken()}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full bg-emerald-950 px-4 font-sans text-[9px] font-bold uppercase tracking-[0.14em] text-white"
                  >
                    {oauthTokenCopied ? <Check size={14} /> : <Copy size={14} />}
                    {oauthTokenCopied ? 'Skopiowano' : 'Kopiuj'}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {data && visibleFolders.length < (isSessions ? 2 : 1) && (
          <div className="mt-7 rounded-2xl border border-dashed border-black/15 p-8 text-center sm:p-12">
            <Folder size={30} strokeWidth={1.4} className="mx-auto text-black/28" aria-hidden="true" />
            <h3 className="mt-5 font-serif text-2xl font-black uppercase">{isSessions ? 'Dodaj dwa foldery na Dropboxie' : 'Najpierw dodaj folder na Dropboxie'}</h3>
            <p className="mx-auto mt-3 max-w-md font-sans text-sm leading-6 text-black/50">
              {isSessions
                ? `W ${data.galleryRoot} utwórz dwa foldery z „SESJA” w nazwie: pełna rozdzielczość i social media. Potem odśwież panel.`
                : mode === 'weddings'
                ? `Utwórz podfolder w ${data.galleryRoot} i dodaj słowo WEDDINGS do jego nazwy, a następnie odśwież panel.`
                : `Utwórz podfolder w ${data.galleryRoot} bez słowa WEDDINGS w nazwie, a następnie odśwież panel.`}
            </p>
          </div>
        )}

        {data && visibleGalleries.length === 0 && visibleFolders.length >= (isSessions ? 2 : 1) && (
          <div className="mt-7 rounded-2xl border border-dashed border-black/15 p-8 text-center sm:p-12">
            <Image size={30} strokeWidth={1.4} className="mx-auto text-black/28" aria-hidden="true" />
            <h3 className="mt-5 font-serif text-2xl font-black uppercase">Utwórz pierwszą galerię</h3>
            <p className="mx-auto mt-3 max-w-md font-sans text-sm leading-6 text-black/50">
              {mode === 'weddings'
                ? 'Wybierzesz folder reportażu, nazwę, datę i adres galerii dla pary młodej.'
                : isSessions ? 'Wybierz folder do social mediów i folder z pełną rozdzielczością.'
                : 'Wybierzesz folder, nazwę i adres. Panel przygotuje resztę oraz kod QR.'}
            </p>
          </div>
        )}

        {data && visibleGalleries.length > 0 && (
          <div className="mt-7 grid gap-4 xl:grid-cols-2">
            {visibleGalleries.map((gallery) => {
              const publicUrl = `${origin}/galeria/${gallery.slug}`;

              return (
                <article
                  key={gallery.slug}
                  className={`rounded-2xl border p-4 sm:p-5 ${
                    gallery.active
                      ? 'border-black/10 bg-white/55'
                      : 'border-black/[0.07] bg-black/[0.025] opacity-70'
                  }`}
                >
                  <div className="flex gap-4">
                    {mode === 'portraits' && (
                      <div className="hidden shrink-0 sm:block">
                        <GalleryQrPreview url={publicUrl} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`inline-flex rounded-full px-2.5 py-1 font-sans text-[8px] font-bold uppercase tracking-[0.17em] ${
                              gallery.active ? 'bg-emerald-700/10 text-emerald-800' : 'bg-black/[0.07] text-black/[0.45]'
                            }`}>
                              {gallery.active ? 'Aktywna' : 'Archiwum'}
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.055] px-2.5 py-1 font-sans text-[8px] font-bold uppercase tracking-[0.13em] text-black/55">
                              <Image size={11} aria-hidden="true" />
                              {formatPhotoCount(gallery.photoCount)}
                            </span>
                            {mode === 'weddings' && (
                              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[8px] font-bold uppercase tracking-[0.13em] ${gallery.selectionPinConfigured ? 'bg-emerald-700/10 text-emerald-800' : 'bg-black/[0.055] text-black/55'}`}>
                                <LockKeyhole size={11} aria-hidden="true" />
                                {gallery.selectionPinConfigured ? 'PIN ustawiony' : 'Brak PIN-u'}
                              </span>
                            )}
                            {!isSessions && (
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[8px] font-bold uppercase tracking-[0.13em] ${
                                  gallery.publicationConsent === 'granted'
                                    ? 'bg-emerald-700/10 text-emerald-800'
                                    : gallery.publicationConsent === 'denied'
                                      ? 'bg-red-700/10 text-red-800'
                                      : 'bg-amber-500/15 text-amber-800'
                                }`}
                              >
                                {gallery.publicationConsent === 'granted' ? (
                                  <ShieldCheck size={11} aria-hidden="true" />
                                ) : (
                                  <ShieldX size={11} aria-hidden="true" />
                                )}
                                {gallery.publicationConsent === 'granted'
                                  ? 'Zgoda na publikację'
                                  : gallery.publicationConsent === 'denied'
                                    ? 'Brak zgody'
                                    : 'Zgoda nieustawiona'}
                              </span>
                            )}
                          </div>
                          <h3 className="mt-3 truncate font-serif text-2xl font-black uppercase tracking-[-0.035em]">
                            {gallery.title}
                          </h3>
                          {gallery.date && <p className="mt-1 font-playfair text-sm italic text-black/50">{gallery.date}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={() => openEditForm(gallery)}
                          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-black/10 transition-colors hover:bg-black hover:text-white"
                          aria-label={`Edytuj galerię ${gallery.title}`}
                        >
                          <Edit3 size={15} aria-hidden="true" />
                        </button>
                      </div>

                      {isSessions ? (
                        <p className="mt-4 font-sans text-[10px] text-black/50">
                          {gallery.folder || `Utworzono ${new Date(gallery.createdAt).toLocaleDateString('pl-PL')}`}
                        </p>
                      ) : (
                        <p className="mt-4 truncate font-sans text-[10px] text-black/42">{gallery.folder}</p>
                      )}
                      {(isSessions || mode === 'weddings') && gallery.fullResolutionFolder && (
                        <p className="mt-1 truncate font-sans text-[10px] text-black/42">
                          Oryginały: {gallery.fullResolutionFolder}
                        </p>
                      )}
                      {mode === 'weddings' && !gallery.fullResolutionFolder && (
                        <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-700/15 bg-amber-500/[0.09] px-3 py-2.5 font-sans text-[10px] leading-4 text-amber-900">
                          <Folder size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                          Dodaj folder zdjęć w pełnej rozdzielczości.
                        </div>
                      )}
                      {mode === 'weddings' && gallery.fullResolutionFolder && (
                        <p className="mt-2 font-sans text-[10px] text-black/48">
                          Dopasowane oryginały: {gallery.matchedFullResolutionCount ?? '—'} z{' '}
                          {gallery.photoCount ?? '—'}
                        </p>
                      )}
                      <p className="mt-1 truncate font-sans text-[10px] font-medium text-black/65">{publicUrl}</p>
                    </div>
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    {!isSessions && (
                      <button
                        type="button"
                        onClick={() => void openAdminBrowser(gallery)}
                        disabled={isLoading}
                        className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-black px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] text-white transition-opacity hover:opacity-85 disabled:opacity-40 sm:col-span-1"
                      >
                        <Eye size={14} aria-hidden="true" />
                        Przeglądaj galerię jako administrator
                      </button>
                    )}
                    {mode === 'weddings' && (
                      <button
                        type="button"
                        onClick={() => void openAdminBrowser(gallery, true)}
                        disabled={isLoading}
                        className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white disabled:opacity-40 sm:col-span-1"
                      >
                        <Heart size={14} fill="currentColor" aria-hidden="true" />
                        Przeglądaj zaznaczone zdjęcia
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void copyGalleryUrl(gallery)}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white"
                    >
                      {copiedSlug === gallery.slug ? <Check size={14} /> : <Copy size={14} />}
                      {copiedSlug === gallery.slug ? 'Skopiowano' : 'Kopiuj adres'}
                    </button>
                    {mode === 'weddings' && gallery.active && (
                      <button
                        type="button"
                        onClick={() => void copyPhotosOnlyUrl(gallery)}
                        disabled={isLoading}
                        title="Stały link z samymi zdjęciami, również gdy para udostępni filmy gościom"
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white disabled:opacity-40"
                      >
                        <Copy size={14} aria-hidden="true" />
                        Kopiuj link bez filmów
                      </button>
                    )}
                    {mode === 'portraits' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void downloadQr(gallery)}
                          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white"
                        >
                          <QrCode size={14} aria-hidden="true" />
                          Pobierz QR
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadGalleryCard(gallery)}
                          disabled={cardGeneratingSlug === gallery.slug}
                          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white disabled:cursor-wait disabled:opacity-40"
                        >
                          {cardGeneratingSlug === gallery.slug ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <Download size={14} aria-hidden="true" />
                          )}
                          Pobierz kartę A4
                        </button>
                      </>
                    )}
                    {gallery.active && (
                      <a
                        href={publicUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white"
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                        Otwórz
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void openCoverPicker(gallery)}
                      disabled={isLoading}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white disabled:opacity-40"
                    >
                      <Image size={14} aria-hidden="true" />
                      {gallery.coverPhoto ? 'Zmień okładkę' : 'Ustaw okładkę'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void setGalleryActive(gallery, !gallery.active)}
                      disabled={isLoading}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] transition-colors hover:bg-black hover:text-white disabled:opacity-40"
                    >
                      {gallery.active ? <Archive size={14} /> : <RotateCcw size={14} />}
                      {gallery.active ? 'Archiwizuj' : 'Przywróć'}
                    </button>
                    {!gallery.active && (
                      <button
                        type="button"
                        onClick={() => void deleteGallery(gallery)}
                        disabled={isLoading}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-red-800/20 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.14em] text-red-800 transition-colors hover:bg-red-800 hover:text-white disabled:opacity-40"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        Usuń
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {browserGallery && (
        <div
          className="fixed inset-0 z-[10000] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={
            browserGallery.isBestOf
              ? 'Przeglądaj Best Of'
              : `Przeglądaj galerię ${browserGallery.title} jako administrator`
          }
        >
          <div className="flex max-h-[95dvh] w-full max-w-6xl flex-col rounded-t-3xl bg-[#f3f2ed] sm:rounded-3xl">
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-black/[0.08] p-5 sm:p-7">
              <div className="min-w-0">
                <p className="font-sans text-[9px] font-bold uppercase tracking-[0.22em] text-black/38">
                  {browserGallery.isBestOf ? 'Biblioteka najlepszych kadrów' : browserGallery.title}
                </p>
                <h2 className="mt-1 font-serif text-3xl font-black uppercase tracking-[-0.04em] sm:text-4xl">
                  {browserGallery.isBestOf ? 'Best Of' : 'Przeglądaj galerię'}
                </h2>
                {!browserGallery.isBestOf && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <div
                      className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 font-sans text-[8px] font-bold uppercase tracking-[0.14em] ${
                        browserGallery.publicationConsent === 'granted'
                          ? 'bg-emerald-700/10 text-emerald-800'
                          : 'bg-red-700/10 text-red-800'
                      }`}
                    >
                      {browserGallery.publicationConsent === 'granted' ? (
                        <ShieldCheck size={13} aria-hidden="true" />
                      ) : (
                        <ShieldX size={13} aria-hidden="true" />
                      )}
                      {browserGallery.publicationConsent === 'granted'
                        ? 'Możesz dodawać zdjęcia do Best Of'
                        : browserGallery.publicationConsent === 'denied'
                          ? 'Brak zgody — dodawanie do Best Of zablokowane'
                          : 'Zgoda nieustawiona — dodawanie do Best Of zablokowane'}
                    </div>
                    {browserGallery.kind === 'weddings' && (
                      <button
                        type="button"
                        onClick={() => setShowBrowserFavoritesOnly((current) => !current)}
                        className={`inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 font-sans text-[8px] font-bold uppercase tracking-[0.13em] ${
                          showBrowserFavoritesOnly
                            ? 'bg-black text-white'
                            : 'border border-black/10 text-black/60'
                        }`}
                      >
                        {showBrowserFavoritesOnly ? <Image size={12} /> : <Heart size={12} />}
                        {showBrowserFavoritesOnly ? 'Pokaż wszystkie' : 'Tylko zaznaczone'}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setBrowserGallery(null)}
                disabled={isBrowserLoading}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-black/10 disabled:opacity-35"
                aria-label="Zamknij przeglądanie galerii"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div
              data-lenis-prevent
              className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain p-4 sm:p-7"
            >
              {isBrowserLoading && browserPhotos.length === 0 && (
                <div className="flex min-h-56 items-center justify-center" role="status">
                  <Loader2 size={26} className="animate-spin text-black/35" aria-hidden="true" />
                  <span className="sr-only">Wczytuję zdjęcia</span>
                </div>
              )}

              {!isBrowserLoading && displayedBrowserPhotos.length === 0 && !browserError && (
                <div className="flex min-h-56 flex-col items-center justify-center text-center">
                  <Image size={30} className="text-black/25" aria-hidden="true" />
                  <p className="mt-4 font-serif text-2xl font-black uppercase">
                    {browserGallery.isBestOf
                      ? 'Best Of jest jeszcze puste'
                      : showBrowserFavoritesOnly
                        ? 'Klienci nie zaznaczyli jeszcze zdjęć'
                        : 'W galerii nie ma jeszcze zdjęć'}
                  </p>
                </div>
              )}

              {displayedBrowserPhotos.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
                  {displayedBrowserPhotos.map((photo, index) => {
                    const selected = selectedBrowserPhotos.has(photo.name);
                    const canSelect =
                      !browserGallery.isBestOf &&
                      browserGallery.publicationConsent === 'granted';

                    return (
                      <div
                        key={photo.id}
                        className={`group relative aspect-[4/5] overflow-hidden rounded-xl border-2 bg-black/[0.06] transition ${
                          selected ? 'border-black' : 'border-transparent'
                        }`}
                      >
                        <img
                          src={photo.thumbnailUrl}
                          alt={`Zdjęcie ${index + 1}`}
                          loading={index < 8 ? 'eager' : 'lazy'}
                          className={`h-full w-full object-cover transition duration-500 group-hover:scale-[1.02] ${
                            selected ? 'opacity-75' : ''
                          }`}
                        />
                        {canSelect && (
                          <button
                            type="button"
                            onClick={() => toggleBrowserPhoto(photo.name)}
                            className="absolute inset-0 z-10"
                            aria-label={`${selected ? 'Odznacz' : 'Zaznacz'} zdjęcie ${index + 1}`}
                            aria-pressed={selected}
                          />
                        )}
                        {canSelect && (
                          <span
                            className={`pointer-events-none absolute right-2 top-2 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full border-2 shadow-sm ${
                              selected
                                ? 'border-black bg-black text-white'
                                : 'border-white bg-black/20 text-transparent'
                            }`}
                          >
                            <Check size={16} strokeWidth={3} aria-hidden="true" />
                          </span>
                        )}
                        <a
                          href={photo.downloadUrl}
                          download={photo.name}
                          className="absolute bottom-2 right-2 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-black shadow-md transition-transform hover:scale-105"
                          aria-label={`Pobierz zdjęcie ${index + 1}`}
                          title="Pobierz zdjęcie"
                        >
                          <Download size={15} aria-hidden="true" />
                        </a>
                        {photo.favoriteCount > 0 && (
                          <span
                            className="pointer-events-none absolute bottom-2 left-2 z-20 inline-flex h-9 items-center gap-1.5 rounded-full bg-black px-3 font-sans text-[10px] font-bold text-white shadow-md"
                            title={`${photo.favoriteCount} oznaczeń do druku`}
                          >
                            <Heart size={14} fill="currentColor" aria-hidden="true" />
                            {photo.favoriteCount}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {browserError && (
                <p className="mt-4 rounded-xl border border-red-700/15 bg-red-700/[0.06] p-4 font-sans text-xs text-[#a62020]" role="alert">
                  {browserError}
                </p>
              )}
              {!browserError &&
                browserGallery.fullResolutionFolder &&
                favoritePhotoCount > favoriteOriginalCount && (
                  <p className="mt-4 rounded-xl border border-amber-700/15 bg-amber-500/[0.08] p-4 font-sans text-xs leading-5 text-amber-900">
                    Brakuje {favoritePhotoCount - favoriteOriginalCount} oryginalnych plików dla
                    zdjęć wybranych przez klientów. Sprawdź nazwy w obu folderach.
                  </p>
                )}
            </div>

            <div className="shrink-0 border-t border-black/[0.08] p-4 sm:p-6">
              {browserGallery.isBestOf ? (
                <div className="flex items-center justify-between gap-3">
                  <p className="font-sans text-[9px] font-bold uppercase tracking-[0.16em] text-black/45">
                    {formatPhotoCount(browserPhotos.length)} w Best Of
                  </p>
                  <button
                    type="button"
                    onClick={() => setBrowserGallery(null)}
                    className="min-h-11 rounded-full bg-black px-6 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-white"
                  >
                    Zamknij
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center justify-between gap-3 sm:justify-start">
                    <p className="font-sans text-[9px] font-bold uppercase tracking-[0.16em] text-black/50">
                      Wybrano {selectedBrowserPhotos.size}
                    </p>
                    {browserGallery.publicationConsent === 'granted' && browserPhotos.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedBrowserPhotos(
                            selectedBrowserPhotos.size === browserPhotos.length
                              ? new Set()
                              : new Set(browserPhotos.map((photo) => photo.name))
                          )
                        }
                        className="min-h-10 rounded-full border border-black/10 px-4 font-sans text-[8px] font-bold uppercase tracking-[0.13em]"
                      >
                        {selectedBrowserPhotos.size === browserPhotos.length
                          ? 'Odznacz wszystkie'
                          : 'Zaznacz wszystkie'}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    {browserGallery.kind === 'weddings' && browserGallery.fullResolutionFolder && (
                      <button
                        type="button"
                        onClick={() => void downloadFavoriteFullResolutionPhotos()}
                        disabled={
                          isDownloadingBrowserFullResolution || !favoriteOriginalCount
                        }
                        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-black/15 px-5 font-sans text-[8px] font-bold uppercase tracking-[0.14em] disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        {isDownloadingBrowserFullResolution ? (
                          <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Download size={15} aria-hidden="true" />
                        )}
                        {isDownloadingBrowserFullResolution
                          ? browserDownloadProgress || 'Przygotowuję…'
                          : `Pobierz zaznaczone w pełnej (${favoriteOriginalCount})`}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void addSelectedToBestOf()}
                      disabled={
                        isBrowserLoading ||
                        !selectedBrowserPhotos.size ||
                        browserGallery.publicationConsent !== 'granted'
                      }
                      className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-black px-6 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-white disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      {isBrowserLoading ? (
                        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles size={15} aria-hidden="true" />
                      )}
                      Dodaj wybrane do Best Of
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {coverGallery && (
        <div
          className="fixed inset-0 z-[10000] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Ustaw okładkę galerii ${coverGallery.title}`}
        >
          <div className="flex max-h-[95dvh] w-full max-w-7xl flex-col rounded-t-3xl bg-[#f3f2ed] sm:rounded-3xl">
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-black/[0.08] p-5 sm:p-7">
              <div>
                <p className="font-sans text-[9px] font-bold uppercase tracking-[0.22em] text-black/38">
                  {coverGallery.title}
                </p>
                <h2 className="mt-1 font-serif text-3xl font-black uppercase tracking-[-0.04em]">
                  Ustaw okładkę
                </h2>
                <p className="mt-2 font-sans text-[10px] uppercase tracking-[0.14em] text-black/45">
                  {allowPortraitCover ? 'Wybierz zdjęcie z galerii sesji' : 'Wyświetlamy tylko zdjęcia poziome'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCoverGallery(null)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-black/10"
                aria-label="Zamknij wybór okładki"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div
              data-lenis-prevent
              className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain p-4 sm:p-7"
            >
              {isCoverLoading && coverPhotos.length === 0 && (
                <div className="flex min-h-56 items-center justify-center" role="status">
                  <Loader2 size={26} className="animate-spin text-black/35" aria-hidden="true" />
                  <span className="sr-only">Wczytuję zdjęcia</span>
                </div>
              )}

              {!isCoverLoading && coverPhotos.length === 0 && !coverError && (
                <div className="flex min-h-56 flex-col items-center justify-center text-center">
                  <Image size={30} className="text-black/25" aria-hidden="true" />
                  <p className="mt-4 font-serif text-2xl font-black uppercase">
                    W galerii nie ma jeszcze zdjęć
                  </p>
                </div>
              )}

              {coverPhotos.length > 0 && (
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(360px,0.95fr)_minmax(0,1.25fr)] lg:gap-7">
                  <div className="lg:sticky lg:top-0">
                    <p className="mb-3 font-sans text-[9px] font-bold uppercase tracking-[0.2em] text-black/40">
                      Podgląd gotowej okładki
                    </p>
                    <div className="relative aspect-video overflow-hidden rounded-2xl bg-[#111] text-white shadow-xl shadow-black/10">
                      {coverCandidate ? (
                        <>
                          <img
                            src={coverCandidate.largeUrl || coverCandidate.thumbnailUrl}
                            alt="Podgląd wybranej okładki"
                            className="absolute inset-0 h-full w-full object-cover"
                            style={{ objectPosition: '50% 24%' }}
                          />
                          <div
                            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/10 via-black/25 to-[#111111]"
                            aria-hidden="true"
                          />
                          <div
                            className="pointer-events-none absolute inset-0 opacity-[0.07]"
                            style={{ backgroundImage: 'url(/noise.svg)' }}
                            aria-hidden="true"
                          />
                        </>
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center px-8 text-center font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-white/38">
                          Kliknij zdjęcie, aby zobaczyć podgląd
                        </div>
                      )}

                      <div className="absolute inset-x-0 top-5 z-10 flex flex-col items-center leading-none sm:top-6">
                        <span className="font-serif text-xl font-black uppercase tracking-[-0.04em] sm:text-2xl">
                          Sobotki
                        </span>
                        <span className="-mt-0.5 font-playfair text-xs italic lowercase text-white/70 sm:text-sm">
                          {allowPortraitCover ? 'sesje' : coverGallery.kind}
                        </span>
                      </div>

                      <div className="absolute inset-x-0 bottom-0 z-10 px-5 pb-5 text-center sm:px-8 sm:pb-7">
                        <p className="font-sans text-[7px] font-bold uppercase tracking-[0.28em] text-white/48 sm:text-[8px]">
                          {coverGallery.kind === 'weddings'
                            ? 'Wasza galeria ślubna'
                            : 'Wasza galeria'}
                        </p>
                        <p
                          className="mt-2 whitespace-nowrap font-serif font-black uppercase leading-none tracking-[-0.06em]"
                          style={{
                            fontSize: `clamp(0.7rem, ${Math.min(
                              2.7,
                              36 / Math.max(coverGallery.title.length, 1)
                            )}vw, 2.15rem)`,
                          }}
                        >
                          {coverGallery.title}
                        </p>
                        {coverGallery.date && (
                          <p className="mt-3 font-playfair text-xs italic text-white/62 sm:text-sm">
                            {coverGallery.date}
                          </p>
                        )}
                        <p className="mx-auto mt-3 hidden max-w-sm font-sans text-[9px] leading-4 text-white/68 sm:block">
                          {allowPortraitCover
                            ? 'Obejrzyj zdjęcia z sesji i pobierz wybraną wersję.'
                            : coverGallery.kind === 'weddings'
                            ? 'Wasza historia w kadrach. Oglądajcie, wybierajcie i pobierajcie zdjęcia z dnia ślubu.'
                            : 'Znajdźcie swój kadr. Nowe zdjęcia pojawiają się tutaj automatycznie.'}
                        </p>
                      </div>
                    </div>
                    <p className="mt-3 font-sans text-[10px] leading-4 text-black/42">
                      Podgląd pokazuje zdjęcie razem z gradientem, logo i tekstami widocznymi w galerii.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                    {coverPhotos.map((photo, index) => {
                      const selected = selectedCoverPhoto === photo.name;
                      const orientation = coverPhotoOrientations[photo.name] || 'loading';
                      const canSelect = canUseCoverPhoto(orientation, allowPortraitCover);
                      const isHidden = orientation === 'error' || (orientation === 'portrait' && !allowPortraitCover);

                      return (
                        <button
                          key={photo.id}
                          type="button"
                          onClick={() => setSelectedCoverPhoto(photo.name)}
                          disabled={!canSelect}
                          className={`group relative aspect-video overflow-hidden rounded-xl border-2 bg-black/[0.06] transition ${
                            isHidden ? 'hidden' : ''
                          } ${
                            selected ? 'border-black' : 'border-transparent hover:border-black/30'
                          }`}
                          aria-label={`Wybierz zdjęcie ${index + 1} jako okładkę`}
                          aria-pressed={selected}
                        >
                          <img
                            src={photo.thumbnailUrl}
                            alt={`Zdjęcie ${index + 1}`}
                            loading={index < 8 ? 'eager' : 'lazy'}
                            onLoad={(event) =>
                              registerCoverPhotoOrientation(
                                photo.name,
                                event.currentTarget.naturalWidth,
                                event.currentTarget.naturalHeight
                              )
                            }
                            onError={() =>
                              setCoverPhotoOrientations((current) => ({
                                ...current,
                                [photo.name]: 'error',
                              }))
                            }
                            className={`h-full w-full object-contain transition duration-300 ${
                              canSelect ? 'opacity-100' : 'opacity-0'
                            }`}
                          />
                          {orientation === 'loading' && (
                            <span className="absolute inset-0 flex items-center justify-center">
                              <Loader2
                                size={20}
                                className="animate-spin text-black/25"
                                aria-hidden="true"
                              />
                            </span>
                          )}
                          {selected && (
                            <span className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black text-white">
                              <Check size={16} aria-hidden="true" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {!isCoverLoading &&
                coverPhotos.length > 0 &&
                Object.values(coverPhotoOrientations).every(
                  (orientation) => orientation !== 'loading'
                ) &&
                !Object.values(coverPhotoOrientations).some((orientation) => canUseCoverPhoto(orientation, allowPortraitCover)) &&
                !coverError && (
                  <div className="flex min-h-56 flex-col items-center justify-center text-center">
                    <Image size={30} className="text-black/25" aria-hidden="true" />
                    <p className="mt-4 font-serif text-2xl font-black uppercase">
                      {allowPortraitCover ? 'Brak dostępnych zdjęć' : 'Brak poziomych zdjęć'}
                    </p>
                    <p className="mt-2 max-w-sm font-sans text-sm text-black/50">
                      {allowPortraitCover
                        ? 'Sprawdź, czy zdjęcia w folderze do social mediów są dostępne.'
                        : 'Dodaj do galerii zdjęcie poziome, aby ustawić je jako okładkę.'}
                    </p>
                  </div>
                )}

              {coverError && (
                <p className="mt-4 font-sans text-xs text-[#a62020]" role="alert">
                  {coverError}
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-black/[0.08] p-4 sm:p-6">
              <button
                type="button"
                onClick={() => void saveCoverPhoto('')}
                disabled={isCoverLoading || !coverGallery.coverPhoto}
                className="min-h-11 rounded-full border border-black/10 px-5 font-sans text-[9px] font-bold uppercase tracking-[0.16em] disabled:opacity-30"
              >
                Usuń okładkę
              </button>
              <button
                type="button"
                onClick={() => void saveCoverPhoto(selectedCoverPhoto)}
                disabled={
                  isCoverLoading ||
                  !selectedCoverPhoto ||
                  !canUseCoverPhoto(coverPhotoOrientations[selectedCoverPhoto], allowPortraitCover)
                }
                className="inline-flex min-h-12 items-center gap-2 rounded-full bg-black px-6 font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-white disabled:opacity-30"
              >
                {isCoverLoading && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                Ustaw wybrane zdjęcie
              </button>
            </div>
          </div>
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-[10000] flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label={form.originalSlug ? 'Edytuj galerię' : 'Nowa galeria'}>
          <div className="flex max-h-[95dvh] min-h-0 w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-[#f3f2ed] sm:rounded-3xl">
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-black/10 px-5 py-4 sm:px-7">
              <div>
                <p className="font-sans text-[9px] font-bold uppercase tracking-[0.22em] text-black/38">
                  {form.originalSlug ? 'Edycja' : 'Nowe wydarzenie'}
                </p>
                <h2 className="mt-1 font-serif text-3xl font-black uppercase tracking-[-0.04em]">
                  {form.originalSlug ? 'Edytuj galerię' : 'Utwórz galerię'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-black/10"
                aria-label="Zamknij formularz"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <form
              id="gallery-edit-form"
              onSubmit={saveGallery}
              data-lenis-prevent
              className="min-h-0 flex-1 touch-pan-y space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7"
            >
              {isSessions ? (
                <>
                  <label className="block font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/55">
                    Nazwa sesji
                    <input
                      type="text"
                      value={form.title}
                      onChange={(event) => {
                        const title = event.target.value;
                        setForm((current) => ({ ...current, title }));
                      }}
                      placeholder="np. Sesja wizerunkowa Ani"
                      required
                      maxLength={100}
                      className="mt-2 min-h-[52px] w-full rounded-xl border border-black/12 bg-white/50 px-4 font-sans text-sm font-normal normal-case tracking-normal outline-none focus:border-black/40"
                    />
                  </label>
                  <p className="font-sans text-xs leading-5 text-black/55">
                    Na liście są foldery z „SESJA” w nazwie. Zdjęcia wyświetlane w galerii umieść
                    bezpośrednio w folderze do social mediów.
                  </p>
                  {editedGallery && !editedGallery.folder && (
                    <p className="font-sans text-xs leading-5 text-black/55">
                      Galeria korzysta z zapisanych linków. Jeśli chcesz zmienić źródło zdjęć, wybierz oba foldery.
                    </p>
                  )}
                  {(['fullResolutionFolder', 'folder'] as const).map((field) => {
                    const isFull = field === 'fullResolutionFolder';
                    const otherFolder = isFull ? form.folder : form.fullResolutionFolder;
                    return (
                      <label key={field} className="block font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/55">
                        {isFull ? 'Dropbox · pełna rozdzielczość' : 'Dropbox · wersja do social mediów'}
                        <select
                          value={form[field]}
                          onChange={(event) => {
                            const value = event.target.value;
                            setForm((current) => ({ ...current, [field]: value }));
                          }}
                          required={!keepSessionLinks}
                          className="mt-2 min-h-[52px] w-full rounded-xl border border-black/12 bg-white/50 px-4 font-sans text-sm font-normal normal-case tracking-normal outline-none focus:border-black/40"
                        >
                          <option value="" disabled>Wybierz folder</option>
                          {visibleFolders.filter(({ path }) => path !== otherFolder).map(({ path, name }) => (
                            <option key={path} value={path}>{name}</option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                </>
              ) : (
              <>
              <label className="block font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                Nazwa galerii
                <input
                  type="text"
                  value={form.title}
                  onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                  placeholder="np. Ania & Marek"
                  required
                  maxLength={100}
                  className="mt-2 min-h-[52px] w-full rounded-xl border border-black/12 bg-white/50 px-4 font-sans text-base font-normal normal-case tracking-normal outline-none focus:border-black/40"
                />
              </label>

              <label className="block font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                Data lub krótki podpis
                <input
                  type="text"
                  value={form.date}
                  onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))}
                  placeholder="np. 24 sierpnia 2026"
                  maxLength={100}
                  className="mt-2 min-h-[52px] w-full rounded-xl border border-black/12 bg-white/50 px-4 font-sans text-base font-normal normal-case tracking-normal outline-none focus:border-black/40"
                />
              </label>

              <fieldset>
                <legend className="font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                  Zgoda na publikację wizerunku
                </legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label
                    className={`flex min-h-[64px] cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors ${
                      form.publicationConsent === 'granted'
                        ? 'border-emerald-700 bg-emerald-700/[0.07]'
                        : 'border-black/12 bg-white/50 hover:border-black/30'
                    }`}
                  >
                    <input
                      type="radio"
                      name="publicationConsent"
                      value="granted"
                      checked={form.publicationConsent === 'granted'}
                      onChange={() =>
                        setForm((current) => ({
                          ...current,
                          publicationConsent: 'granted',
                        }))
                      }
                      required
                      className="sr-only"
                    />
                    <ShieldCheck size={20} className="shrink-0 text-emerald-800" aria-hidden="true" />
                    <span className="font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-black/70">
                      Zgoda na publikację
                    </span>
                  </label>
                  <label
                    className={`flex min-h-[64px] cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors ${
                      form.publicationConsent === 'denied'
                        ? 'border-red-700 bg-red-700/[0.06]'
                        : 'border-black/12 bg-white/50 hover:border-black/30'
                    }`}
                  >
                    <input
                      type="radio"
                      name="publicationConsent"
                      value="denied"
                      checked={form.publicationConsent === 'denied'}
                      onChange={() =>
                        setForm((current) => ({
                          ...current,
                          publicationConsent: 'denied',
                        }))
                      }
                      required
                      className="sr-only"
                    />
                    <ShieldX size={20} className="shrink-0 text-red-800" aria-hidden="true" />
                    <span className="font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-black/70">
                      Brak zgody na publikację
                    </span>
                  </label>
                </div>
                {!form.publicationConsent && (
                  <p className="mt-2 font-sans text-[10px] leading-4 text-amber-800">
                    Wybierz jedną opcję. Bez wyraźnej zgody zdjęć nie można dodać do Best Of.
                  </p>
                )}
              </fieldset>

              <label className="block font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                Folder zdjęć do galerii
                <select
                  value={form.folder}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      folder: event.target.value,
                      fullResolutionFolder:
                        current.fullResolutionFolder === event.target.value
                          ? ''
                          : current.fullResolutionFolder,
                    }))
                  }
                  required
                  className="mt-2 min-h-[52px] w-full rounded-xl border border-black/12 bg-white/50 px-4 font-sans text-sm font-normal normal-case tracking-normal outline-none focus:border-black/40"
                >
                  <option value="" disabled>Wybierz folder</option>
                  {visibleFolders.map((folder) => (
                    <option key={folder.path} value={folder.path}>{folder.name}</option>
                  ))}
                </select>
              </label>

              {mode === 'weddings' && (
                <label className="block font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                  Folder zdjęć w pełnej rozdzielczości
                  <select
                    value={form.fullResolutionFolder}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        fullResolutionFolder: event.target.value,
                      }))
                    }
                    className="mt-2 min-h-[52px] w-full rounded-xl border border-black/12 bg-white/50 px-4 font-sans text-sm font-normal normal-case tracking-normal outline-none focus:border-black/40"
                  >
                    <option value="">Dodam później</option>
                    {visibleFolders
                      .filter((folder) => folder.path !== form.folder)
                      .map((folder) => (
                        <option key={folder.path} value={folder.path}>
                          {folder.name}
                        </option>
                      ))}
                  </select>
                  <span className="mt-2 block font-sans text-[10px] font-normal normal-case tracking-normal text-black/38">
                    Pliki zostaną automatycznie połączone po identycznych nazwach. Jeśli pominiesz
                    ten folder, panel przypomni o jego dodaniu.
                  </span>
                </label>
              )}

              {mode === 'weddings' && (
                <label className="block rounded-2xl border border-black/10 bg-white/35 p-4 font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span>PIN pary młodej — wybór do druku</span>
                    {editedGallery?.selectionPinConfigured && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700/10 px-2.5 py-1.5 text-emerald-800">
                        <Check size={12} aria-hidden="true" /> PIN ustawiony
                      </span>
                    )}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={form.selectionPin}
                    onChange={(event) => setForm((current) => ({ ...current, selectionPin: event.target.value.replace(/\D/g, '') }))}
                    placeholder={editedGallery?.selectionPinConfigured ? 'Wpisz nowy PIN, jeśli chcesz go zmienić' : 'Wpisz 6 cyfr'}
                    className="mt-3 min-h-12 w-full rounded-xl border border-black/12 bg-white/60 px-4 font-sans text-base tracking-[0.3em] outline-none placeholder:text-xs placeholder:normal-case placeholder:tracking-normal focus:border-black/40"
                  />
                  <span className="mt-2 block text-[11px] font-normal normal-case leading-5 tracking-normal">
                    Przekaż PIN tylko parze. Po odblokowaniu oboje korzystają ze wspólnej listy zdjęć.
                    {editedGallery?.selectionPinConfigured
                      ? ' Zostaw pole puste, aby zachować obecny PIN.'
                      : ' Ustaw PIN, aby uruchomić wybieranie zdjęć. Goście mogą oglądać i pobierać zdjęcia bez kodu.'}
                  </span>
                </label>
              )}

              {mode === 'weddings' && (
                <fieldset className="rounded-2xl border border-black/10 bg-white/35 p-4">
                  <legend className="px-2 font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">Filmy — opcjonalnie</legend>
                  <p className="mb-5 font-sans text-xs leading-5 text-black/45">
                    Możesz dodać oba filmy, jeden albo zostawić wszystkie pola puste. Filmy są początkowo dostępne tylko po PIN-ie; para może udostępnić je gościom w galerii. Zmiana linków ponownie ukrywa filmy przed gośćmi.
                  </p>
                  <div className="space-y-6">
                    {(['creative','family'] as const).map((key) => (
                      <div key={key} className="space-y-3">
                        <h3 className="font-playfair text-xl italic">Film {key === 'creative' ? 'Kreatywny' : 'Rodzinny'}</h3>
                        {(['youtubeUrl','downloadUrl'] as const).map((field) => (
                          <label key={field} className="block font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-black/48">
                            {field === 'youtubeUrl' ? 'Link do YouTube' : 'Link do pobrania z Dropboxa'}
                            <input type="url" value={form.videos[key][field]} placeholder={field === 'youtubeUrl' ? 'https://www.youtube.com/watch?v=…' : 'https://www.dropbox.com/scl/fi/…'} maxLength={2048}
                              onChange={(event) => setForm((current) => ({...current,videos:{...current.videos,[key]:{...current.videos[key],[field]:event.target.value}}}))}
                              className="mt-2 min-h-12 w-full rounded-xl border border-black/12 bg-white/60 px-4 font-sans text-sm font-normal normal-case tracking-normal outline-none focus:border-black/40" />
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                </fieldset>
              )}

              {mode === 'weddings' && form.originalSlug && (
                <fieldset className="rounded-2xl border border-black/10 bg-white/35 p-4">
                  <legend className="px-2 font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                    Kolejność i nazwy segmentów
                  </legend>
                  <p className="mb-4 font-sans text-[10px] leading-4 text-black/42">
                    Użyj strzałek, aby zmienić kolejność segmentów w galerii. Możesz też zmienić ich nazwy.
                  </p>
                  {editedGallerySegments.length > 0 ? (
                    <div className="space-y-3">
                      {editedGallerySegments.map((segment, index) => (
                        <div key={segment.key} className="flex items-end gap-2">
                          <label className="min-w-0 flex-1">
                            <span className="mb-1 block font-sans text-[9px] font-bold uppercase tracking-[0.12em] text-black/45">
                              {index + 1}. {segment.label} · {segment.photoCount} zdjęć
                            </span>
                            <input
                              type="text"
                              value={form.segmentLabels[segment.key] ?? segment.label}
                              onChange={(event) =>
                                setForm((current) => ({
                                  ...current,
                                  segmentLabels: {
                                    ...current.segmentLabels,
                                    [segment.key]: event.target.value,
                                  },
                                }))
                              }
                              maxLength={60}
                              className="min-h-[46px] w-full rounded-xl border border-black/12 bg-white/65 px-4 font-sans text-sm outline-none focus:border-black/40"
                            />
                          </label>
                          {([-1, 1] as const).map((direction) => {
                            const earlier = direction === -1;
                            const label = `Przesuń ${segment.label} ${earlier ? 'wyżej' : 'niżej'}`;
                            return (
                              <button
                                key={direction}
                                type="button"
                                onClick={() => moveSegment(index, direction)}
                                disabled={earlier ? index === 0 : index === editedGallerySegments.length - 1}
                                aria-label={label}
                                title={label}
                                className="inline-flex h-[46px] w-11 shrink-0 items-center justify-center rounded-xl border border-black/12 hover:bg-black/5 disabled:opacity-25"
                              >
                                {earlier ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="font-sans text-[10px] text-black/38">
                      Nie wykryto jeszcze segmentów. Sprawdź, czy nazwy plików zawierają np.
                      „Przygotowania”, „Kościół”, „Mini Sesja” lub „Wesele”.
                    </p>
                  )}
                </fieldset>
              )}

              <label className="block font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-black/48">
                Adres galerii
                <div className="mt-2 flex min-h-[52px] items-center rounded-xl border border-black/12 bg-white/50 pl-4 focus-within:border-black/40">
                  <span className="shrink-0 font-sans text-xs font-normal normal-case tracking-normal text-black/35">/galeria/</span>
                  <input
                    type="text"
                    value={form.slug}
                    onChange={(event) => {
                      setSlugTouched(true);
                      setForm((current) => ({ ...current, slug: slugify(event.target.value) }));
                    }}
                    required
                    maxLength={96}
                    className="min-h-[52px] min-w-0 flex-1 bg-transparent pr-4 font-sans text-sm font-normal normal-case tracking-normal outline-none"
                  />
                </div>
                <span className="mt-2 block font-sans text-[10px] font-normal normal-case tracking-normal text-black/35">
                  Losowy fragment utrudnia odgadnięcie adresu osobom bez QR. Nie używaj tutaj nazwisk.
                </span>
              </label>
              </>
              )}
            </form>

            <div className="shrink-0 space-y-2 border-t border-black/10 px-5 py-3 sm:px-7">
              {error && <p className="font-sans text-xs text-[#a62020]" role="alert">{error}</p>}

              <button
                type="submit"
                form="gallery-edit-form"
                disabled={
                  isLoading ||
                  (isSessions
                    ? !form.title.trim() || (!keepSessionLinks && (!form.fullResolutionFolder || !form.folder))
                    : !form.title || !form.folder || !form.slug || !form.publicationConsent)
                }
                className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-black px-6 font-sans text-[9px] font-bold uppercase tracking-[0.2em] text-white disabled:cursor-wait disabled:opacity-35"
              >
                {isLoading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                {form.originalSlug ? 'Zapisz zmiany' : mode === 'portraits' ? 'Utwórz galerię i QR' : 'Utwórz galerię'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
