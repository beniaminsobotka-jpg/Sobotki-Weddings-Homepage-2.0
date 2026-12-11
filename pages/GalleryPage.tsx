import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useTransform,
} from 'framer-motion';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Images,
  RefreshCw,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { GalleryVideos } from '../components/GalleryVideos';

type GalleryPhoto = {
  id: string;
  name: string;
  rev: string;
  modifiedAt: string;
  size: number;
  previewUrl: string;
  thumbnailUrl: string;
  largeUrl: string;
  downloadUrl: string;
  segmentKey: string;
};

type GallerySegment = {
  key: string;
  label: string;
  photoCount: number;
};

type GalleryKind = 'portraits' | 'weddings' | 'sessions';

type GalleryData = {
  gallery: {
    slug: string;
    title: string;
    date: string;
    kind: GalleryKind;
    photosOnly?: boolean;
    fullResolutionAvailable: boolean;
    coverPreviewUrl: string;
    coverUrl: string;
    segments: GallerySegment[];
  };
  photos: GalleryPhoto[];
  refreshAfterMs: number;
  generatedAt: string;
};

type NativeFaceDetector = {
  detect: (source: HTMLImageElement) => Promise<
    Array<{
      boundingBox: { x: number; y: number; width: number; height: number };
    }>
  >;
};

type NativeFaceDetectorConstructor = new (options?: {
  fastMode?: boolean;
  maxDetectedFaces?: number;
}) => NativeFaceDetector;

declare global {
  interface Window {
    __SOBOTKI_GALLERY_BOOTSTRAP__?: GalleryData['gallery'];
  }
}

const DEFAULT_REFRESH_INTERVAL = 10_000;
const WEDDING_GALLERY_BATCH_SIZE = 80;
const MAX_ZIP_PART_BYTES = 40 * 1024 * 1024;
const MAX_ZIP_PART_PHOTOS = 80;
const DEFAULT_COVER_FOCUS = { x: 50, y: 24 };

const clampCoverFocus = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

const splitPhotosIntoZipParts = <Photo extends { name: string; size: number }>(
  photos: Photo[]
) => {
  const parts: Photo[][] = [];
  let currentPart: Photo[] = [];
  let currentSize = 0;

  photos.forEach((photo) => {
    const photoSize = Math.max(0, Number(photo.size) || 0);
    const exceedsPhotoLimit = currentPart.length >= MAX_ZIP_PART_PHOTOS;
    const exceedsSizeLimit =
      currentPart.length > 0 && currentSize + photoSize > MAX_ZIP_PART_BYTES;

    if (exceedsPhotoLimit || exceedsSizeLimit) {
      parts.push(currentPart);
      currentPart = [];
      currentSize = 0;
    }

    currentPart.push(photo);
    currentSize += photoSize;
  });

  if (currentPart.length > 0) {
    parts.push(currentPart);
  }

  return parts;
};

const hasCompleteZipEndRecord = async (archive: Blob) => {
  if (archive.size < 22) {
    return false;
  }

  const maxEndRecordSize = 65_557;
  const tail = new Uint8Array(
    await archive.slice(Math.max(0, archive.size - maxEndRecordSize)).arrayBuffer()
  );

  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (
      tail[index] === 0x50 &&
      tail[index + 1] === 0x4b &&
      tail[index + 2] === 0x05 &&
      tail[index + 3] === 0x06
    ) {
      return true;
    }
  }

  return false;
};

const getGalleryBootstrap = (slug: string) => {
  if (typeof window === 'undefined') {
    return null;
  }

  const gallery = window.__SOBOTKI_GALLERY_BOOTSTRAP__;

  return gallery?.slug === slug ? gallery : null;
};

const GalleryBrand = ({
  light = true,
  kind = 'portraits',
}: {
  light?: boolean;
  kind?: GalleryKind;
}) => (
  <Link
    to={kind === 'portraits' ? '/portraits' : '/'}
    aria-label={kind === 'sessions' ? 'Sobotki Sesje' : kind === 'weddings' ? 'Sobotki Weddings' : 'Sobotki Portraits'}
    className={`inline-flex flex-col items-center leading-none transition-opacity hover:opacity-75 ${
      light ? 'text-white' : 'text-brand-black'
    }`}
  >
    <span className="font-serif text-2xl font-black uppercase tracking-[-0.04em] sm:text-3xl">
      Sobotki
    </span>
    <span
      className={`-mt-0.5 font-playfair text-sm italic lowercase sm:text-base ${
        light ? 'text-white/70' : 'text-black/48'
      }`}
    >
      {kind === 'sessions' ? 'sesje' : kind}
    </span>
  </Link>
);

const getMasonryColumnCount = () => {
  if (typeof window === 'undefined') return 2;
  if (window.matchMedia('(min-width: 1024px)').matches) return 4;
  if (window.matchMedia('(min-width: 640px)').matches) return 3;
  return 2;
};

const GalleryMasonry = ({
  tiles,
  columnCount,
}: {
  tiles: React.ReactElement[];
  columnCount: number;
}) => {
  const gridRef = useRef<HTMLDivElement>(null);
  const tileOrder = JSON.stringify(tiles.map((tile) => tile.key));

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;

    const items = Array.from(grid.children) as HTMLElement[];
    let frame = 0;
    const arrange = () => {
      const width = grid.clientWidth;
      if (!width || !items.length) return;

      const gap = Number.parseFloat(window.getComputedStyle(grid).columnGap) || 0;
      const columnWidth = (width - gap * (columnCount - 1)) / columnCount;
      for (const item of items) item.style.width = `${columnWidth}px`;

      // Read every height after setting widths, before moving any of the photos.
      const heights = items.map((item) => item.getBoundingClientRect().height);
      const columnBottoms = Array<number>(columnCount).fill(0);

      items.forEach((item, index) => {
        const shortest = Math.min(...columnBottoms);
        // Prefer the left column when heights are equal to within a pixel.
        const column = columnBottoms.findIndex((bottom) => bottom < shortest + 1);
        item.style.left = `${column * (columnWidth + gap)}px`;
        item.style.top = `${columnBottoms[column]}px`;
        columnBottoms[column] += heights[index] + gap;
      });

      grid.style.height = `${Math.max(...columnBottoms) - gap}px`;
    };

    arrange();
    const observer = new ResizeObserver(() => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        arrange();
      });
    });
    observer.observe(grid);
    items.forEach((item) => observer.observe(item));

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [columnCount, tileOrder]);

  return (
    <div ref={gridRef} className="relative gap-2 sm:gap-4">
      {tiles}
    </div>
  );
};

const ProgressiveThumbnail = ({
  photo,
  alt,
  eager,
  selected,
  reserveSpace,
}: {
  photo: GalleryPhoto;
  alt: string;
  eager: boolean;
  selected: boolean;
  reserveSpace: boolean;
}) => {
  const [thumbnailLoaded, setThumbnailLoaded] = useState(false);

  return (
    <span className="relative block w-full overflow-hidden bg-black/[0.06]">
      <img
        src={photo.previewUrl || photo.thumbnailUrl}
        alt={alt}
        style={reserveSpace ? { aspectRatio: 'auto 3 / 2' } : undefined}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        className={`block h-auto w-full ${
          selected ? 'opacity-75' : 'opacity-100 group-hover:opacity-90'
        }`}
      />
      <img
        src={photo.thumbnailUrl}
        alt=""
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        onLoad={() => setThumbnailLoaded(true)}
        className={`pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-150 ease-out ${
          thumbnailLoaded ? 'opacity-100' : 'opacity-0'
        } ${selected ? '!opacity-75' : 'group-hover:opacity-90'}`}
        aria-hidden="true"
      />
    </span>
  );
};

const ProgressiveLightboxImage = ({ photo, alt }: { photo: GalleryPhoto; alt: string }) => {
  const [largeLoaded, setLargeLoaded] = useState(false);

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
      <motion.img
        initial={{ opacity: 0, scale: 0.99 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.22 }}
        src={photo.thumbnailUrl}
        alt={alt}
        className="max-h-full max-w-full select-none object-contain"
        draggable={false}
      />
      <img
        src={photo.largeUrl}
        alt=""
        onLoad={() => setLargeLoaded(true)}
        className={`pointer-events-none absolute max-h-full max-w-full select-none object-contain transition-opacity duration-200 ease-out ${
          largeLoaded ? 'opacity-100' : 'opacity-0'
        }`}
        draggable={false}
        aria-hidden="true"
      />
      {!largeLoaded && (
        <span
          className="pointer-events-none absolute bottom-5 left-1/2 h-1 w-20 -translate-x-1/2 overflow-hidden rounded-full bg-white/15"
          aria-hidden="true"
        >
          <motion.span
            className="block h-full w-1/2 rounded-full bg-white/65"
            animate={{ x: ['-110%', '210%'] }}
            transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
          />
        </span>
      )}
    </div>
  );
};

export const GalleryPage: React.FC = () => {
  const { slug = '' } = useParams();
  const bootstrapGallery = getGalleryBootstrap(slug);
  const [data, setData] = useState<GalleryData | null>(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<Set<string>>(
    () => new Set()
  );
  const [isDownloadingSelection, setIsDownloadingSelection] = useState(false);
  const [isDownloadingFullResolution, setIsDownloadingFullResolution] = useState(false);
  const [archiveSource, setArchiveSource] = useState<'social' | 'full'>('full');
  const [archiveNotice, setArchiveNotice] = useState('');
  const [downloadProgress, setDownloadProgress] = useState('');
  const [selectionError, setSelectionError] = useState('');
  const [fullResolutionDownloadError, setFullResolutionDownloadError] = useState('');
  const [fullResolutionDownloadProgress, setFullResolutionDownloadProgress] = useState('');
  const [visiblePhotoCount, setVisiblePhotoCount] = useState(WEDDING_GALLERY_BATCH_SIZE);
  const [favoriteCounts, setFavoriteCounts] = useState<Record<string, number>>({});
  const [favoritePhotoNames, setFavoritePhotoNames] = useState<Set<string>>(() => new Set());
  const [pendingFavoritePhotos, setPendingFavoritePhotos] = useState<Set<string>>(
    () => new Set()
  );
  const [favoriteError, setFavoriteError] = useState('');
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [coupleUnlocked, setCoupleUnlocked] = useState(false);
  const [selectionConfigured, setSelectionConfigured] = useState(false);
  const [showPinForm, setShowPinForm] = useState(false);
  const [selectionPin, setSelectionPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState('');
  const [activeSegmentKey, setActiveSegmentKey] = useState('all');
  const [loadedCoverUrl, setLoadedCoverUrl] = useState('');
  const [coverFocus, setCoverFocus] = useState(DEFAULT_COVER_FOCUS);
  const [masonryColumnCount, setMasonryColumnCount] = useState(getMasonryColumnCount);
  const [lightboxHeartBurst, setLightboxHeartBurst] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const lastLightboxTap = useRef<{ photoId: string; at: number } | null>(null);
  const lightboxIsDismissing = useRef(false);
  const galleryLoadMoreTrigger = useRef<HTMLDivElement | null>(null);
  const requestInProgress = useRef(false);
  const preloadedLargePhotos = useRef<Set<string>>(new Set());
  const favoriteMutationQueue = useRef<Promise<void>>(Promise.resolve());
  const lightboxDismissDistance =
    typeof window === 'undefined' ? 1000 : Math.max(700, window.innerHeight * 1.08);
  const lightboxY = useMotionValue(0);
  const lightboxOpacity = useTransform(
    lightboxY,
    (value) => Math.max(0, 1 - Math.abs(value) / (lightboxDismissDistance * 0.58))
  );
  const lightboxScale = useTransform(
    lightboxY,
    (value) => Math.max(0.975, 1 - Math.abs(value) / 9000)
  );

  const preloadLargePhoto = useCallback((photo: GalleryPhoto) => {
    if (preloadedLargePhotos.current.has(photo.largeUrl)) {
      return;
    }

    preloadedLargePhotos.current.add(photo.largeUrl);
    const image = new window.Image();
    image.src = photo.largeUrl;
  }, []);

  const loadGallery = useCallback(
    async (silent = false) => {
      if (!slug || requestInProgress.current) {
        return;
      }

      requestInProgress.current = true;

      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }

      try {
        const response = await fetch(`/api/gallery?slug=${encodeURIComponent(slug)}`, {
          headers: { Accept: 'application/json' },
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(payload?.error || 'Nie udało się wczytać galerii.');
        }

        setData(payload as GalleryData);
        setError('');
      } catch (loadError) {
        if (!silent || !data) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Nie udało się wczytać galerii.'
          );
        }
      } finally {
        requestInProgress.current = false;
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [data, slug]
  );

  useEffect(() => {
    void loadGallery(false);
  }, [slug]);

  useEffect(() => {
    const refreshInterval = Math.max(
      5_000,
      data?.refreshAfterMs || DEFAULT_REFRESH_INTERVAL
    );
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadGallery(true);
      }
    }, refreshInterval);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadGallery(true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [data?.refreshAfterMs, loadGallery]);

  useEffect(() => {
    const previousTitle = document.title;
    const robotsMeta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const previousRobots = robotsMeta?.content;
    const activeRobotsMeta = robotsMeta || document.createElement('meta');

    activeRobotsMeta.name = 'robots';
    activeRobotsMeta.content = 'noindex, nofollow, noarchive';

    if (!robotsMeta) {
      document.head.appendChild(activeRobotsMeta);
    }

    const displayedTitle = data?.gallery.title || bootstrapGallery?.title;

    const kind = data?.gallery.kind || bootstrapGallery?.kind;
    const galleryBrand = kind === 'sessions' ? 'Sobotki Sesje' : kind === 'weddings' ? 'Sobotki Weddings' : 'Sobotki Portraits';

    document.title = displayedTitle
      ? `${displayedTitle} — galeria ${galleryBrand}`
      : `Galeria — ${galleryBrand}`;

    return () => {
      document.title = previousTitle;

      if (robotsMeta && previousRobots) {
        robotsMeta.content = previousRobots;
      } else if (!robotsMeta) {
        activeRobotsMeta.remove();
      }
    };
  }, [bootstrapGallery?.kind, bootstrapGallery?.title, data?.gallery.kind, data?.gallery.title]);

  const photos = data?.photos || [];
  const displayedGallery = data?.gallery || bootstrapGallery;
  const isWeddingGallery = displayedGallery?.kind === 'weddings';
  const isSession = displayedGallery?.kind === 'sessions';
  const usesMasonry = isWeddingGallery || isSession;
  useEffect(() => {
    if (!usesMasonry) return;
    const updateColumnCount = () => setMasonryColumnCount(getMasonryColumnCount());
    updateColumnCount();
    window.addEventListener('resize', updateColumnCount);
    return () => window.removeEventListener('resize', updateColumnCount);
  }, [usesMasonry]);

  const supportsPrintSelection = isWeddingGallery && !displayedGallery?.photosOnly;
  const canFavorite = supportsPrintSelection && coupleUnlocked;
  const gallerySegments = displayedGallery?.segments || [];
  const segmentFilteredPhotos =
    isWeddingGallery && activeSegmentKey !== 'all'
      ? photos.filter((photo) => photo.segmentKey === activeSegmentKey)
      : photos;
  const visiblePhotos = usesMasonry
    ? segmentFilteredPhotos.slice(0, visiblePhotoCount)
    : segmentFilteredPhotos;
  const favoritePhotos = useMemo(
    () => segmentFilteredPhotos.filter((photo) => favoritePhotoNames.has(photo.name)),
    [favoritePhotoNames, segmentFilteredPhotos]
  );
  const displayedPhotos = showFavoritesOnly ? favoritePhotos : visiblePhotos;
  const displayedPhotoGroups = useMemo(() => {
    const segmentOrder = isWeddingGallery
      ? gallerySegments.filter((segment) =>
          displayedPhotos.some((photo) => photo.segmentKey === segment.key)
        )
      : [{ key: 'all', label: '', photoCount: displayedPhotos.length }];
    let globalIndex = 0;

    return segmentOrder.map((segment) => {
      const groupPhotos = isWeddingGallery
        ? displayedPhotos.filter((photo) => photo.segmentKey === segment.key)
        : displayedPhotos;
      const indexedPhotos = groupPhotos.map((photo) => ({
        photo,
        index: globalIndex++,
      }));

      return { ...segment, photos: indexedPhotos };
    });
  }, [displayedPhotos, gallerySegments, isWeddingGallery]);
  const navigationPhotos = showFavoritesOnly ? favoritePhotos : segmentFilteredPhotos;
  const selectedPhoto = selectedIndex === null ? null : photos[selectedIndex] || null;
  const selectedNavigationIndex = selectedPhoto
    ? navigationPhotos.findIndex((photo) => photo.id === selectedPhoto.id)
    : -1;
  const selectedZipPartCount = useMemo(
    () =>
      splitPhotosIntoZipParts(
        photos.filter((photo) => selectedPhotoIds.has(photo.id))
      ).length,
    [photos, selectedPhotoIds]
  );

  useEffect(() => {
    const availablePhotoIds = new Set(photos.map((photo) => photo.id));

    setSelectedPhotoIds((current) => {
      const next = new Set(
        [...current].filter((photoId) => availablePhotoIds.has(photoId))
      );

      return next.size === current.size ? current : next;
    });
  }, [photos]);

  useEffect(() => {
    setVisiblePhotoCount(WEDDING_GALLERY_BATCH_SIZE);
    setShowFavoritesOnly(false);
    setActiveSegmentKey('all');
    setCoupleUnlocked(false);
    setFavoriteCounts({});
    setFavoritePhotoNames(new Set());
    setShowPinForm(false);
  }, [slug]);

  useEffect(() => {
    if (
      activeSegmentKey !== 'all' &&
      !gallerySegments.some((segment) => segment.key === activeSegmentKey)
    ) {
      setActiveSegmentKey('all');
    }
  }, [activeSegmentKey, gallerySegments]);

  useEffect(() => {
    const trigger = galleryLoadMoreTrigger.current;

    if (
      !trigger ||
      !usesMasonry ||
      showFavoritesOnly ||
      visiblePhotos.length >= segmentFilteredPhotos.length
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) {
          return;
        }

        setVisiblePhotoCount((current) =>
          Math.min(segmentFilteredPhotos.length, current + WEDDING_GALLERY_BATCH_SIZE)
        );
      },
      { rootMargin: '1200px 0px' }
    );

    observer.observe(trigger);
    return () => observer.disconnect();
  }, [
    usesMasonry,
    segmentFilteredPhotos.length,
    showFavoritesOnly,
    visiblePhotos.length,
  ]);

  useEffect(() => {
    setCoverFocus(DEFAULT_COVER_FOCUS);

    if (!displayedGallery?.coverPreviewUrl || typeof window === 'undefined') {
      return;
    }

    const FaceDetector = (
      window as Window & { FaceDetector?: NativeFaceDetectorConstructor }
    ).FaceDetector;

    if (!FaceDetector) {
      return;
    }

    let cancelled = false;
    const image = new window.Image();
    image.decoding = 'async';

    image.onload = async () => {
      try {
        const detector = new FaceDetector({ fastMode: true, maxDetectedFaces: 6 });
        const detectedFaces = await detector.detect(image);

        if (cancelled || detectedFaces.length === 0) {
          return;
        }

        const mainFaces = [...detectedFaces]
          .sort(
            (first, second) =>
              second.boundingBox.width * second.boundingBox.height -
              first.boundingBox.width * first.boundingBox.height
          )
          .slice(0, 2);
        const left = Math.min(...mainFaces.map((face) => face.boundingBox.x));
        const right = Math.max(
          ...mainFaces.map((face) => face.boundingBox.x + face.boundingBox.width)
        );
        const top = Math.min(...mainFaces.map((face) => face.boundingBox.y));
        const bottom = Math.max(
          ...mainFaces.map((face) => face.boundingBox.y + face.boundingBox.height)
        );

        setCoverFocus({
          x: clampCoverFocus(((left + right) / 2 / image.naturalWidth) * 100, 18, 82),
          y: clampCoverFocus(
            ((top + bottom) / 2 / image.naturalHeight) * 100 - 10,
            12,
            42
          ),
        });
      } catch {
        // The upper-center fallback keeps faces away from the title when native detection is unavailable.
      }
    };

    image.src = displayedGallery.coverPreviewUrl;

    return () => {
      cancelled = true;
      image.onload = null;
    };
  }, [displayedGallery?.coverPreviewUrl, slug]);

  useEffect(() => {
    if (!slug || !supportsPrintSelection) {
      return;
    }

    let cancelled = false;

    const loadFavorites = async () => {
      try {
        const query = new URLSearchParams({ slug });
        const response = await fetch(`/api/gallery-favorites?${query.toString()}`, {
          headers: { Accept: 'application/json' },
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(payload?.error || 'Nie udało się wczytać wybranych zdjęć.');
        }

        if (!cancelled) {
          setFavoriteCounts(payload?.counts || {});
          setCoupleUnlocked(payload?.unlocked === true);
          setSelectionConfigured(payload?.configured === true || payload?.unlocked === true);
          setFavoritePhotoNames(new Set(Array.isArray(payload?.selected) ? payload.selected : []));
          setFavoriteError('');
        }
      } catch (loadError) {
        if (!cancelled) {
          setFavoriteError(
            loadError instanceof Error
              ? loadError.message
              : 'Nie udało się wczytać wybranych zdjęć.'
          );
        }
      }
    };

    void loadFavorites();

    return () => {
      cancelled = true;
    };
  }, [supportsPrintSelection, slug]);

  useEffect(() => {
    if (!isWeddingGallery || !coupleUnlocked || pendingFavoritePhotos.size > 0) return;
    let cancelled = false;
    const refreshSelection = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch(`/api/gallery-favorites?slug=${encodeURIComponent(slug)}`);
        const payload = await response.json();
        if (!response.ok || cancelled) return;
        setCoupleUnlocked(payload.unlocked === true);
        setFavoriteCounts(payload.counts || {});
        setFavoritePhotoNames(new Set(payload.selected || []));
        if (!payload.unlocked) setShowFavoritesOnly(false);
      } catch { /* Keep the last saved selection available during a brief connection loss. */ }
    };
    const timer = window.setInterval(() => void refreshSelection(), 15_000);
    window.addEventListener('focus', refreshSelection);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshSelection);
    };
  }, [coupleUnlocked, isWeddingGallery, pendingFavoritePhotos.size, slug]);

  const changeCoupleSession = async (unlock: boolean) => {
    setPinBusy(true);
    setPinError('');
    try {
      const response = await fetch('/api/gallery-favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, action: unlock ? 'unlock' : 'lock', pin: selectionPin }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Nie udało się odblokować wyboru.');
      setCoupleUnlocked(payload.unlocked === true);
      setFavoriteCounts(payload.counts || {});
      setFavoritePhotoNames(new Set(payload.selected || []));
      setShowFavoritesOnly(false);
      setShowPinForm(false);
      setSelectionPin('');
    } catch (error) {
      setPinError(error instanceof Error ? error.message : 'Spróbuj ponownie.');
    } finally {
      setPinBusy(false);
    }
  };

  const toggleFavorite = useCallback(
    async (photo: GalleryPhoto) => {
      if (!canFavorite || pendingFavoritePhotos.has(photo.name)) {
        return;
      }

      const wasFavorite = favoritePhotoNames.has(photo.name);
      const nextFavorite = !wasFavorite;
      setPendingFavoritePhotos((current) => new Set(current).add(photo.name));
      setFavoriteError('');
      setFavoritePhotoNames((current) => {
        const next = new Set(current);
        nextFavorite ? next.add(photo.name) : next.delete(photo.name);
        return next;
      });
      setFavoriteCounts((current) => ({
        ...current,
        [photo.name]: Math.max(0, (current[photo.name] || 0) + (nextFavorite ? 1 : -1)),
      }));

      if (showFavoritesOnly && wasFavorite && selectedPhoto?.id === photo.id) {
        setSelectedIndex(null);
      }

      const saveMutation = async () => {
        const response = await fetch('/api/gallery-favorites', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            slug,
            photoName: photo.name,
            liked: nextFavorite,
          }),
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(payload?.error || 'Nie udało się zapisać wyboru.');
        }

        setFavoriteCounts((current) => ({
          ...current,
          [photo.name]: Number(payload?.count) || 0,
        }));
      };

      const queuedMutation = favoriteMutationQueue.current
        .catch(() => undefined)
        .then(saveMutation);
      favoriteMutationQueue.current = queuedMutation.then(
        () => undefined,
        () => undefined
      );

      try {
        await queuedMutation;
      } catch (saveError) {
        setFavoritePhotoNames((current) => {
          const next = new Set(current);
          wasFavorite ? next.add(photo.name) : next.delete(photo.name);
          return next;
        });
        setFavoriteCounts((current) => ({
          ...current,
          [photo.name]: Math.max(0, (current[photo.name] || 0) + (nextFavorite ? -1 : 1)),
        }));
        setFavoriteError(
          saveError instanceof Error ? saveError.message : 'Nie udało się zapisać wyboru.'
        );
      } finally {
        setPendingFavoritePhotos((current) => {
          const next = new Set(current);
          next.delete(photo.name);
          return next;
        });
      }
    },
    [
      canFavorite,
      favoritePhotoNames,
      pendingFavoritePhotos,
      selectedPhoto,
      showFavoritesOnly,
      slug,
    ]
  );

  const addLightboxFavorite = useCallback(() => {
    if (!selectedPhoto || !canFavorite) {
      return;
    }

    setLightboxHeartBurst((current) => current + 1);

    if (
      !favoritePhotoNames.has(selectedPhoto.name) &&
      !pendingFavoritePhotos.has(selectedPhoto.name)
    ) {
      void toggleFavorite(selectedPhoto);
    }
  }, [canFavorite, favoritePhotoNames, pendingFavoritePhotos, selectedPhoto, toggleFavorite]);

  const togglePhotoSelection = useCallback((photoId: string) => {
    setSelectionError('');
    setSelectedPhotoIds((current) => {
      const next = new Set(current);

      if (next.has(photoId)) {
        next.delete(photoId);
      } else {
        next.add(photoId);
      }

      return next;
    });
  }, []);

  const closeSelectionMode = useCallback(() => {
    setIsSelectionMode(false);
    setSelectedPhotoIds(new Set());
    setDownloadProgress('');
    setSelectionError('');
  }, []);

  const downloadSelectedPhotos = useCallback(async () => {
    const selectedPhotos = photos.filter((photo) => selectedPhotoIds.has(photo.id));

    if (!selectedPhotos.length || isDownloadingSelection) {
      return;
    }

    setIsDownloadingSelection(true);
    setSelectionError('');

    try {
      const zipParts = splitPhotosIntoZipParts(selectedPhotos);

      for (let partIndex = 0; partIndex < zipParts.length; partIndex += 1) {
        const part = zipParts[partIndex];
        const names = part.map((photo) => photo.name);

        setDownloadProgress(
          zipParts.length > 1
            ? `Przygotowuję paczkę ${partIndex + 1} z ${zipParts.length}…`
            : 'Przygotowuję ZIP…'
        );

        const response = await fetch('/api/gallery-batch-download', {
          method: 'POST',
          headers: {
            Accept: 'application/zip, application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ slug, names }),
        });

        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(
            payload?.error || 'Nie udało się przygotować wybranych zdjęć.'
          );
        }

        const archive = await response.blob();

        if (!(await hasCompleteZipEndRecord(archive))) {
          throw new Error(
            'Pobieranie paczki zostało przerwane. Spróbuj ponownie za chwilę.'
          );
        }

        const downloadUrl = window.URL.createObjectURL(archive);
        const downloadLink = document.createElement('a');
        const partSuffix =
          zipParts.length > 1 ? `-czesc-${partIndex + 1}-z-${zipParts.length}` : '';

        downloadLink.href = downloadUrl;
        downloadLink.download = `sobotki-${slug}${partSuffix}-${names.length}-zdjec.zip`;
        document.body.appendChild(downloadLink);
        downloadLink.click();
        downloadLink.remove();
        window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 5_000);
      }

      closeSelectionMode();
    } catch (downloadError) {
      setSelectionError(
        downloadError instanceof Error
          ? downloadError.message
          : 'Nie udało się przygotować wybranych zdjęć.'
      );
    } finally {
      setIsDownloadingSelection(false);
      setDownloadProgress('');
    }
  }, [closeSelectionMode, isDownloadingSelection, photos, selectedPhotoIds, slug]);

  const downloadAllPhotos = useCallback(async (source: 'social' | 'full') => {
    if (isDownloadingFullResolution || (isWeddingGallery && !coupleUnlocked)) {
      return;
    }

    setIsDownloadingFullResolution(true);
    setArchiveSource(source);
    setArchiveNotice('');
    setFullResolutionDownloadError('');
    setFullResolutionDownloadProgress('Przygotowuję pobieranie…');

    try {
      const manifestResponse = await fetch(
        `/api/gallery-full-resolution-download?slug=${encodeURIComponent(slug)}&source=${source}&prepare=1`,
        { headers: { Accept: 'application/json' } }
      );
      const manifest = await manifestResponse.json().catch(() => null);

      if (!manifestResponse.ok) {
        throw new Error(
          manifest?.error || 'Nie udało się wczytać zdjęć w pełnej rozdzielczości.'
        );
      }

      setFullResolutionDownloadProgress('Rozpoczynam pobieranie…');
      const downloadLink = document.createElement('a');
      downloadLink.href = `/api/gallery-full-resolution-download?slug=${encodeURIComponent(
        slug
      )}&source=${source}`;
      downloadLink.download = `sobotki-${slug}-${source === 'social' ? 'social-media' : 'pelna-rozdzielczosc'}.zip`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      setArchiveNotice('Pobieranie zostało przekazane do przeglądarki. Przy dużej galerii rozpoczęcie może chwilę potrwać — postęp zobaczysz na liście pobieranych plików.');
    } catch (downloadError) {
      setFullResolutionDownloadError(
        downloadError instanceof Error
          ? downloadError.message
          : 'Nie udało się pobrać zdjęć w pełnej rozdzielczości.'
      );
    } finally {
      setIsDownloadingFullResolution(false);
      setFullResolutionDownloadProgress('');
    }
  }, [coupleUnlocked, isWeddingGallery, isDownloadingFullResolution, slug]);

  const showPrevious = useCallback(() => {
    if (!navigationPhotos.length) {
      return;
    }

    const currentPosition = selectedPhoto
      ? navigationPhotos.findIndex((photo) => photo.id === selectedPhoto.id)
      : 0;
    const targetPhoto =
      navigationPhotos[
        (Math.max(0, currentPosition) - 1 + navigationPhotos.length) % navigationPhotos.length
      ];
    setSelectedIndex(photos.findIndex((photo) => photo.id === targetPhoto.id));
  }, [navigationPhotos, photos, selectedPhoto]);

  const showNext = useCallback(() => {
    if (!navigationPhotos.length) {
      return;
    }

    const currentPosition = selectedPhoto
      ? navigationPhotos.findIndex((photo) => photo.id === selectedPhoto.id)
      : -1;
    const targetPhoto = navigationPhotos[(currentPosition + 1) % navigationPhotos.length];
    setSelectedIndex(photos.findIndex((photo) => photo.id === targetPhoto.id));
  }, [navigationPhotos, photos, selectedPhoto]);

  useEffect(() => {
    if (selectedIndex === null || navigationPhotos.length < 2 || selectedNavigationIndex < 0) {
      return;
    }

    preloadLargePhoto(navigationPhotos[(selectedNavigationIndex + 1) % navigationPhotos.length]);
    preloadLargePhoto(
      navigationPhotos[
        (selectedNavigationIndex - 1 + navigationPhotos.length) % navigationPhotos.length
      ]
    );
  }, [navigationPhotos, preloadLargePhoto, selectedIndex, selectedNavigationIndex]);

  useEffect(() => {
    lightboxIsDismissing.current = false;
    lastLightboxTap.current = null;
    setLightboxHeartBurst(0);
    lightboxY.set(0);
  }, [lightboxY, selectedPhoto?.id]);

  useEffect(() => {
    if (!selectedPhoto) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedIndex(null);
      } else if (event.key === 'ArrowLeft') {
        showPrevious();
      } else if (event.key === 'ArrowRight') {
        showNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedPhoto, showNext, showPrevious]);

  const galleryStatus = useMemo(() => {
    if (!data) {
      return '';
    }

    if (photos.length === 0) {
      return usesMasonry ? 'Galeria czeka na zdjęcia' : 'Czekamy na pierwsze zdjęcie';
    }

    if (usesMasonry) {
      const modulo100 = photos.length % 100;
      const modulo10 = photos.length % 10;
      const label =
        photos.length === 1
          ? 'zdjęcie'
          : (modulo100 < 12 || modulo100 > 14) && modulo10 >= 2 && modulo10 <= 4
            ? 'zdjęcia'
            : 'zdjęć';

      return `${photos.length} ${label} w galerii`;
    }

    if (photos.length === 1) {
      return '1 portret w galerii';
    }

    if (photos.length >= 2 && photos.length <= 4) {
      return `${photos.length} portrety w galerii`;
    }

    return `${photos.length} portretów w galerii`;
  }, [data, usesMasonry, photos.length]);
  return (
    <div className="min-h-screen bg-[#f3f2ed] text-brand-black">
      <header
        className={`relative flex flex-col overflow-hidden bg-[#111111] px-5 pt-7 text-white sm:px-8 sm:pt-9 ${
          displayedGallery?.coverUrl
            ? 'min-h-[72svh] pb-10 sm:min-h-[78svh] sm:pb-14'
            : 'pb-16 sm:pb-20'
        }`}
      >
        {displayedGallery?.coverUrl && (
          <>
            <img
              src={displayedGallery.coverPreviewUrl || displayedGallery.coverUrl}
              alt=""
              className="pointer-events-none absolute inset-0 h-full w-full object-cover transition-[object-position] duration-500 ease-in-out"
              style={{ objectPosition: `${coverFocus.x}% ${coverFocus.y}%` }}
              aria-hidden="true"
            />
            <img
              src={displayedGallery.coverUrl}
              alt=""
              onLoad={(event) => setLoadedCoverUrl(event.currentTarget.getAttribute('src') || '')}
              fetchPriority="high"
              className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-[opacity,object-position] duration-500 ease-in-out ${
                loadedCoverUrl === displayedGallery.coverUrl ? 'opacity-100' : 'opacity-0'
              }`}
              style={{ objectPosition: `${coverFocus.x}% ${coverFocus.y}%` }}
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/10 via-black/25 to-[#111111]"
              aria-hidden="true"
            />
          </>
        )}
        <div
          className={`pointer-events-none absolute inset-0 ${
            displayedGallery?.coverUrl ? 'opacity-[0.07]' : 'opacity-[0.035]'
          }`}
          style={{ backgroundImage: 'url(/noise.svg)' }}
          aria-hidden="true"
        />
        <div className="relative mx-auto flex max-w-[1500px] justify-center">
          <GalleryBrand kind={displayedGallery?.kind} />
        </div>

        <div
          className={`relative mx-auto max-w-3xl text-center ${
            displayedGallery?.coverUrl ? 'mt-auto pt-32' : 'mt-16 sm:mt-20'
          }`}
        >
          <p className="font-sans text-[10px] font-bold uppercase tracking-[0.32em] text-white/45 sm:text-xs">
            {isWeddingGallery ? 'Wasza galeria ślubna' : 'Wasza galeria'}
          </p>
          <h1 className="mt-5 text-balance font-serif text-[clamp(2.7rem,11vw,6.5rem)] font-black uppercase leading-[0.86] tracking-[-0.055em]">
            {displayedGallery?.title || '\u00a0'}
          </h1>
          {displayedGallery?.date && (
            <p className="mt-6 font-playfair text-lg italic text-white/58 sm:text-xl">
              {displayedGallery.date}
            </p>
          )}
          <p className="mx-auto mt-7 max-w-xl font-sans text-sm font-light leading-6 text-white/66 sm:text-base sm:leading-7">
            {isSession
              ? 'Obejrzyj zdjęcia z sesji i pobierz wybraną wersję.'
              : isWeddingGallery
              ? 'Wasza historia w kadrach. Oglądajcie, wybierajcie i pobierajcie zdjęcia z dnia ślubu.'
              : 'Znajdźcie swój kadr. Nowe zdjęcia pojawiają się tutaj automatycznie, chwilę po wykonaniu portretu.'}
          </p>
        </div>
      </header>

      <main
        className={`mx-auto max-w-[1500px] px-3 pt-7 sm:px-6 sm:pt-10 lg:px-8 ${
          isSelectionMode ? 'pb-36 sm:pb-40' : 'pb-20 sm:pb-28'
        }`}
      >
        {isWeddingGallery && (
          <section className="mx-auto mb-12 max-w-4xl px-3 py-8 sm:mb-16 sm:px-8 sm:py-12">
            <p className="mb-5 font-sans text-[9px] font-bold uppercase tracking-[0.25em] text-black/40">Zdjęcia są. Można wracać do imprezy.</p>
            <h2 className="font-playfair text-[clamp(1.7rem,4vw,3.2rem)] leading-[1.4] tracking-[-0.03em]">
              Hej, rozgośćcie się! <em>To był dobry dzień.</em> Są tu Wasi ludzie,
              wielkie uśmiechy i <strong className="font-semibold">ruchy na parkiecie</strong>,
              których pewnie nikt już nie pamięta.
            </h2>
            <div className="mt-7 space-y-4 font-sans text-sm font-light leading-7 text-black/60 sm:text-base sm:leading-8">
              <p>Zróbcie sobie coś dobrego do picia i przewijajcie bez pośpiechu. U góry możecie wybrać konkretną część dnia, a każde zdjęcie otworzyć na cały ekran i pobrać.</p>
              {!displayedGallery?.photosOnly && <p>Para młoda może odblokować serduszka PIN-em i wybrać zdjęcia do druku. To Wasza wspólna lista — goście jej nie widzą. Po wpisaniu PIN-u na końcu galerii znajdziecie też pobieranie wszystkich plików.</p>}
              <p>Wrzucacie zdjęcia do sieci? Oznaczcie <a href="https://www.instagram.com/sobotki.weddings/" target="_blank" rel="noopener noreferrer" className="font-medium text-black underline decoration-black/25 underline-offset-4">Sobotki Weddings</a>. Chętnie zobaczymy, które kadry wybraliście.</p>
            </div>
            {!displayedGallery?.photosOnly && <div className="mt-7 border-t border-black/10 pt-6">
              {coupleUnlocked ? (
                <div className="flex flex-wrap items-center gap-4">
                  <span className="font-sans text-xs text-black/60">♥ Wspólny wybór pary jest odblokowany</span>
                  <button type="button" disabled={pinBusy} onClick={() => void changeCoupleSession(false)} className="font-sans text-[10px] font-bold uppercase tracking-widest underline underline-offset-4">Zablokuj wybór</button>
                </div>
              ) : (
                <button type="button" onClick={() => setShowPinForm((current) => !current)} className="rounded-full border border-black/15 px-5 py-3 font-sans text-[10px] font-bold uppercase tracking-[0.16em] hover:bg-black hover:text-white">Wybierz zdjęcia do druku — dla pary</button>
              )}
              {showPinForm && !coupleUnlocked && (
                <form onSubmit={(event) => { event.preventDefault(); void changeCoupleSession(true); }} className="mt-4 max-w-sm">
                  <label className="block font-sans text-xs leading-5 text-black/60">
                    Wpiszcie 6-cyfrowy PIN przekazany przez nas razem z galerią.
                    <input type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" required maxLength={6} value={selectionPin} onChange={(event) => setSelectionPin(event.target.value.replace(/\D/g, ''))} className="mt-3 block min-h-12 w-full rounded-xl border border-black/15 bg-white/50 px-4 text-lg tracking-[0.4em]" aria-label="PIN do wyboru zdjęć" />
                  </label>
                  <button type="submit" disabled={pinBusy} className="mt-3 rounded-full bg-black px-6 py-3 font-sans text-[10px] font-bold uppercase tracking-widest text-white disabled:opacity-40">{pinBusy ? 'Sprawdzam…' : 'Odblokuj serduszka'}</button>
                  {!selectionConfigured && <p className="mt-3 font-sans text-xs text-black/50">Jeśli nie macie jeszcze PIN-u, napiszcie do nas.</p>}
                </form>
              )}
              {pinError && <p role="alert" className="mt-3 font-sans text-xs text-red-800">{pinError}</p>}
            </div>}
          </section>
        )}
        {isSession && displayedGallery?.fullResolutionAvailable && (
          <div className="mb-8 flex flex-wrap items-center gap-3 border-b border-black/10 px-1 pb-6">
            <a
              href={`/api/gallery-full-resolution-download?slug=${encodeURIComponent(slug || '')}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-black px-5 font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-white hover:bg-black/85"
            >
              <Download size={16} aria-hidden="true" />
              Pobierz pełną rozdzielczość
            </a>
            <a
              href={`/api/gallery-full-resolution-download?slug=${encodeURIComponent(slug || '')}&source=social`}
              className="inline-flex min-h-11 items-center rounded-full border border-black/15 px-5 font-sans text-[10px] font-bold uppercase tracking-[0.12em] hover:bg-black/5"
            >
              Wersja do social mediów
            </a>
          </div>
        )}
        <div
          className={`mb-7 flex justify-between gap-4 px-1 sm:mb-9 sm:flex-row sm:items-center ${
            isSelectionMode ? 'flex-col items-stretch' : 'items-center'
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/10 bg-white/45">
              <Images size={16} strokeWidth={1.7} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-black/55 sm:text-xs">
                {galleryStatus || (isSession ? 'Galeria sesji' : isWeddingGallery ? 'Galeria ślubna' : 'Galeria portretów')}
              </p>
              <p className="mt-0.5 font-sans text-[10px] text-black/35">
                Odświeżanie automatyczne
              </p>
            </div>
          </div>

          <div
            className={`flex shrink-0 items-center gap-2 ${
              isSelectionMode ? 'justify-between sm:justify-start' : ''
            }`}
          >
            {isSelectionMode ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionError('');
                    setSelectedPhotoIds(
                      selectedPhotoIds.size === photos.length
                        ? new Set()
                        : new Set(photos.map((photo) => photo.id))
                    );
                  }}
                  className="inline-flex min-h-11 items-center rounded-full border border-black/10 px-3 font-sans text-[9px] font-bold uppercase tracking-[0.13em] transition-colors hover:bg-black hover:text-white sm:px-4 sm:text-[10px]"
                >
                  {selectedPhotoIds.size === photos.length
                    ? 'Odznacz wszystkie'
                    : 'Zaznacz wszystkie'}
                </button>
                <button
                  type="button"
                  onClick={closeSelectionMode}
                  className="inline-flex min-h-11 items-center rounded-full px-3 font-sans text-[9px] font-bold uppercase tracking-[0.13em] text-black/50 transition-colors hover:bg-black/5 hover:text-black sm:px-4 sm:text-[10px]"
                >
                  Anuluj
                </button>
              </>
            ) : !isSession && (
              <button
                type="button"
                onClick={() => {
                  setIsSelectionMode(true);
                  setSelectionError('');
                }}
                disabled={!photos.length}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-black/10 px-3 font-sans text-[9px] font-bold uppercase tracking-[0.13em] transition-colors hover:bg-black hover:text-white disabled:cursor-not-allowed disabled:opacity-35 sm:px-4 sm:text-[10px] sm:tracking-[0.16em]"
              >
                <Check size={14} aria-hidden="true" />
                Wybierz zdjęcia
              </button>
            )}

            {!isSelectionMode && canFavorite && (
              <button
                type="button"
                onClick={() => setShowFavoritesOnly((current) => !current)}
                disabled={!favoritePhotoNames.size && !showFavoritesOnly}
                className={`hidden min-h-11 items-center gap-2 rounded-full border px-4 font-sans text-[9px] font-bold uppercase tracking-[0.14em] transition-colors disabled:cursor-not-allowed disabled:opacity-35 sm:inline-flex ${
                  showFavoritesOnly
                    ? 'border-black bg-black text-white'
                    : 'border-black/10 hover:bg-black hover:text-white'
                }`}
              >
                {showFavoritesOnly ? (
                  <Images size={14} aria-hidden="true" />
                ) : (
                  <Heart size={14} fill={favoritePhotoNames.size ? 'currentColor' : 'none'} aria-hidden="true" />
                )}
                {showFavoritesOnly
                  ? 'Pokaż wszystkie'
                  : `Wybrane do druku (${favoritePhotoNames.size})`}
              </button>
            )}

            {!isSelectionMode && (
              <button
                type="button"
                onClick={() => void loadGallery(true)}
                disabled={isRefreshing}
                className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-black/10 px-4 font-sans text-[10px] font-bold uppercase tracking-[0.16em] transition-colors hover:bg-black hover:text-white disabled:cursor-wait disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={isRefreshing ? 'animate-spin' : ''}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Odśwież</span>
              </button>
            )}
          </div>
        </div>

        {isWeddingGallery && gallerySegments.length > 0 && (
          <nav
            className="-mx-3 mb-7 overflow-x-auto px-3 pb-1 sm:-mx-6 sm:mb-9 sm:px-6 lg:-mx-8 lg:px-8"
            aria-label="Segmenty reportażu"
          >
            <div className="flex w-max min-w-full gap-2">
              {[
                { key: 'all', label: 'Wszystkie', photoCount: photos.length },
                ...gallerySegments,
              ].map((segment) => {
                const active = activeSegmentKey === segment.key;

                return (
                  <button
                    key={segment.key}
                    type="button"
                    onClick={() => {
                      setActiveSegmentKey(segment.key);
                      setVisiblePhotoCount(WEDDING_GALLERY_BATCH_SIZE);
                      setSelectedIndex(null);
                    }}
                    className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-full border px-4 font-sans text-[9px] font-bold uppercase tracking-[0.14em] transition-colors sm:min-h-11 sm:px-5 sm:text-[10px] ${
                      active
                        ? 'border-black bg-black text-white'
                        : 'border-black/10 bg-white/35 text-black/58 hover:border-black/30 hover:text-black'
                    }`}
                    aria-pressed={active}
                  >
                    {segment.label}
                    <span className={active ? 'text-white/55' : 'text-black/32'}>
                      {segment.photoCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {supportsPrintSelection && favoriteError && (
          <p
            className="mb-5 rounded-xl border border-red-700/15 bg-red-700/[0.06] px-4 py-3 font-sans text-xs text-red-800"
            role="alert"
          >
            {favoriteError}
          </p>
        )}

        {isLoading && !data && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, index) => (
              <div
                key={index}
                className={`animate-pulse bg-black/[0.07] ${index % 3 === 0 ? 'aspect-[3/4]' : 'aspect-[4/5]'}`}
                aria-hidden="true"
              />
            ))}
            <p className="sr-only" role="status">Wczytuję zdjęcia…</p>
          </div>
        )}

        {!isLoading && error && !data && (
          <div className="mx-auto flex min-h-[42vh] max-w-xl flex-col items-center justify-center px-6 text-center">
            <Camera size={36} strokeWidth={1.3} className="text-black/30" aria-hidden="true" />
            <h2 className="mt-6 font-serif text-3xl font-black uppercase tracking-[-0.04em]">
              Galeria jest niedostępna
            </h2>
            <p className="mt-4 font-sans text-sm leading-6 text-black/55">{error}</p>
            <button
              type="button"
              onClick={() => void loadGallery(false)}
              className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-full bg-black px-6 font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-white"
            >
              <RefreshCw size={14} aria-hidden="true" />
              Spróbuj ponownie
            </button>
          </div>
        )}

        {!isLoading && data && photos.length === 0 && (
          <div className="mx-auto flex min-h-[40vh] max-w-xl flex-col items-center justify-center px-6 text-center">
            <span className="inline-flex h-16 w-16 items-center justify-center rounded-full border border-black/10 bg-white/35">
              <Camera size={26} strokeWidth={1.4} aria-hidden="true" />
            </span>
            <h2 className="mt-6 font-serif text-3xl font-black uppercase tracking-[-0.04em]">
              {usesMasonry ? 'Zdjęcia pojawią się tutaj' : 'Pierwszy portret pojawi się za chwilę'}
            </h2>
            <p className="mt-4 font-sans text-sm leading-6 text-black/52">
              Nie musicie nic robić — galeria odświeży się sama.
            </p>
          </div>
        )}

        {showFavoritesOnly && displayedPhotos.length === 0 && (
          <div className="mx-auto flex min-h-[38vh] max-w-md flex-col items-center justify-center px-6 text-center">
            <Heart size={30} strokeWidth={1.4} className="text-black/25" aria-hidden="true" />
            <h2 className="mt-5 font-serif text-2xl font-black uppercase tracking-[-0.035em]">
              Brak wybranych zdjęć
            </h2>
            <p className="mt-3 font-sans text-sm leading-6 text-black/50">
              Dodaj serce przy zdjęciu albo wróć do całej galerii.
            </p>
            <button
              type="button"
              onClick={() => setShowFavoritesOnly(false)}
              className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-full bg-black px-6 font-sans text-[9px] font-bold uppercase tracking-[0.16em] text-white"
            >
              <Images size={14} aria-hidden="true" />
              Pokaż wszystkie zdjęcia
            </button>
          </div>
        )}

        {photos.length > 0 && displayedPhotos.length > 0 && (
          <div className="space-y-12 sm:space-y-16">
            {displayedPhotoGroups.map((group) => {
              const tiles = group.photos.map(({ photo, index }) => {
                const isSelected = selectedPhotoIds.has(photo.id);
                const photoIndex = photos.findIndex((item) => item.id === photo.id);

                return (
                  <motion.div
                    key={photo.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.45, delay: Math.min(index * 0.025, 0.35) }}
                    className={`group w-full overflow-hidden bg-black/[0.08] text-left ${
                      usesMasonry ? 'absolute' : 'relative mb-2 inline-block break-inside-avoid align-top sm:mb-4'
                    } ${
                      isSelected ? 'ring-4 ring-black ring-offset-2 ring-offset-[#f3f2ed]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isSelectionMode) {
                          togglePhotoSelection(photo.id);
                        } else {
                          preloadLargePhoto(photo);
                          setSelectedIndex(photoIndex);
                        }
                      }}
                      onPointerEnter={() => preloadLargePhoto(photo)}
                      onFocus={() => preloadLargePhoto(photo)}
                      className="block w-full text-left"
                      aria-label={
                        isSelectionMode
                          ? `${isSelected ? 'Odznacz' : 'Zaznacz'} zdjęcie ${index + 1}`
                          : `Otwórz zdjęcie ${index + 1} z ${displayedPhotos.length}`
                      }
                      aria-pressed={isSelectionMode ? isSelected : undefined}
                    >
                      <ProgressiveThumbnail
                        photo={photo}
                        alt={`Zdjęcie ${index + 1}`}
                        eager={index < 6}
                        selected={isSelected}
                        reserveSpace={usesMasonry}
                      />
                      {isSelectionMode && (
                        <span
                          className={`pointer-events-none absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-full border-2 shadow-sm transition-colors ${
                            isSelected
                              ? 'border-black bg-black text-white'
                              : 'border-white bg-black/25 text-transparent backdrop-blur-sm'
                          }`}
                          aria-hidden="true"
                        >
                          <Check size={18} strokeWidth={3} />
                        </span>
                      )}
                      <span className="pointer-events-none absolute inset-x-0 bottom-0 hidden bg-gradient-to-t from-black/60 to-transparent px-4 pb-3 pt-10 font-sans text-[9px] font-bold uppercase tracking-[0.18em] text-white opacity-0 transition-opacity group-hover:opacity-100 sm:block">
                        {isSelectionMode
                          ? isSelected
                            ? 'Odznacz zdjęcie'
                            : 'Zaznacz zdjęcie'
                          : 'Zobacz zdjęcie'}
                      </span>
                    </button>
                    {!isSelectionMode && canFavorite && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          void toggleFavorite(photo);
                        }}
                        disabled={pendingFavoritePhotos.has(photo.name)}
                        className={`absolute left-2 top-2 z-20 inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-full px-2 shadow-md backdrop-blur-md transition-all hover:scale-105 disabled:cursor-wait disabled:opacity-55 sm:left-3 sm:top-3 sm:h-8 sm:min-w-8 sm:px-2.5 ${
                          favoritePhotoNames.has(photo.name)
                            ? 'bg-black/65 text-white/85 hover:bg-black/80'
                            : 'bg-white/65 text-black/70 hover:bg-white/80'
                        }`}
                        aria-label={
                          favoritePhotoNames.has(photo.name)
                            ? 'Usuń zdjęcie z wybranych do druku'
                            : 'Wybierz zdjęcie do druku'
                        }
                        aria-pressed={favoritePhotoNames.has(photo.name)}
                      >
                        <motion.span
                          animate={
                            pendingFavoritePhotos.has(photo.name)
                              ? { scale: [1, 1.2, 0.96, 1] }
                              : { scale: 1 }
                          }
                          transition={{ duration: 0.18 }}
                          className="inline-flex"
                        >
                          <Heart
                            size={12}
                            fill={favoritePhotoNames.has(photo.name) ? 'currentColor' : 'none'}
                            aria-hidden="true"
                          />
                        </motion.span>
                        <AnimatePresence mode="popLayout" initial={false}>
                          {(favoriteCounts[photo.name] || 0) > 0 && (
                            <motion.span
                              key={`${photo.name}-${favoriteCounts[photo.name]}`}
                              initial={{ opacity: 0, y: 7, scale: 0.65 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{ opacity: 0, y: -7, scale: 0.65 }}
                              transition={{ type: 'spring', stiffness: 700, damping: 30 }}
                              className="font-sans text-[8px] font-bold tabular-nums sm:text-[9px]"
                            >
                              {favoriteCounts[photo.name]}
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </button>
                    )}
                  </motion.div>
                );
              });

              return (
                <section key={group.key} aria-labelledby={`segment-${group.key}`}>
                  {isWeddingGallery && (
                    <div className="mb-5 flex items-end justify-between gap-4 border-b border-black/10 pb-3 sm:mb-7">
                      <h2
                        id={`segment-${group.key}`}
                        className="font-serif text-2xl font-black uppercase tracking-[-0.04em] sm:text-3xl"
                      >
                        {group.label}
                      </h2>
                      <span className="pb-1 font-sans text-[9px] font-bold uppercase tracking-[0.16em] text-black/35">
                        {group.photoCount} zdjęć
                      </span>
                    </div>
                  )}
                  {usesMasonry ? (
                    <GalleryMasonry tiles={tiles} columnCount={masonryColumnCount} />
                  ) : (
                    <div className="columns-2 gap-2 sm:columns-3 sm:gap-4 lg:columns-4">
                      {tiles}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {!showFavoritesOnly &&
          usesMasonry &&
          visiblePhotos.length < segmentFilteredPhotos.length && (
          <div
            ref={galleryLoadMoreTrigger}
            className="h-px w-full"
            aria-hidden="true"
          />
        )}

        {coupleUnlocked && isWeddingGallery && photos.length > 0 && (
          <section className="mx-auto mt-14 max-w-4xl border-t border-black/10 px-4 pt-10 text-center sm:mt-20 sm:pt-14">
            <p className="font-sans text-[9px] font-bold uppercase tracking-[0.22em] text-black/38">
              Cała galeria w jednej paczce
            </p>
            <h2 className="mt-3 font-serif text-3xl font-black uppercase tracking-[-0.04em] sm:text-4xl">
              Pobierz wszystkie pliki
            </h2>
            <p className="mx-auto mt-3 max-w-lg font-sans text-sm leading-6 text-black/50">
              Wybierzcie wersję zdjęć, której potrzebujecie. Każda pobiera się jako osobny ZIP.
            </p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {(['social', 'full'] as const).map((source) => {
                const full = source === 'full';
                const available = !full || displayedGallery?.fullResolutionAvailable;
                const preparing = isDownloadingFullResolution && archiveSource === source;
                return (
                  <div key={source} className="flex flex-col rounded-2xl border border-black/10 bg-white/35 p-6 sm:p-7">
                    <h3 className="font-playfair text-2xl italic">{full ? 'Pełna rozdzielczość' : 'Do social mediów'}</h3>
                    <p className="mt-3 flex-1 font-sans text-sm leading-6 text-black/50">
                      {full
                        ? 'Oryginalne, duże pliki. Najlepsze do odbitek, albumów i większych wydruków.'
                        : 'Wszystkie zdjęcia w pomniejszonej rozdzielczości — najlepsze do publikacji w social mediach i wygodnego udostępniania.'}
                    </p>
                    {!available && <p className="mt-3 font-sans text-xs text-black/45">Pełne pliki są jeszcze przygotowywane.</p>}
                    <button
              type="button"
              onClick={() => void downloadAllPhotos(source)}
              disabled={isDownloadingFullResolution || !available}
              className="mt-6 inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-black px-7 py-4 font-sans text-[9px] font-bold uppercase tracking-[0.17em] text-white transition-opacity hover:opacity-85 disabled:cursor-wait disabled:opacity-45"
            >
              {preparing ? (
                <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size={15} aria-hidden="true" />
              )}
              {preparing
                ? fullResolutionDownloadProgress || 'Przygotowuję…'
                : full ? 'Pobierz oryginały — ZIP' : 'Pobierz do social mediów — ZIP'}
            </button>
                  </div>
                );
              })}
            </div>
            {archiveNotice && <p role="status" className="mx-auto mt-5 max-w-xl font-sans text-xs leading-5 text-black/50">{archiveNotice}</p>}
            {fullResolutionDownloadError && (
              <p className="mt-4 font-sans text-xs text-red-800" role="alert">
                {fullResolutionDownloadError}
              </p>
            )}
          </section>
        )}
        {isWeddingGallery && !displayedGallery?.photosOnly && <GalleryVideos key={`${slug}:${coupleUnlocked}`} slug={slug} coupleUnlocked={coupleUnlocked} />}
      </main>

      <footer className="border-t border-black/[0.08] px-6 py-9 text-center">
        <GalleryBrand light={false} kind={displayedGallery?.kind} />
        <p className="mt-4 font-sans text-[9px] uppercase tracking-[0.2em] text-black/35">
          {isSession ? 'Sesje zdjęciowe' : isWeddingGallery ? 'Reportaż ślubny' : 'Portrety tworzone na żywo'}
        </p>
      </footer>

      <AnimatePresence>
        {!isSelectionMode && canFavorite && photos.length > 0 && (
          <motion.button
            type="button"
            onClick={() => setShowFavoritesOnly((current) => !current)}
            disabled={!favoritePhotoNames.size && !showFavoritesOnly}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            className={`fixed bottom-3 left-1/2 z-[8000] inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-2 shadow-lg backdrop-blur-md transition-colors disabled:opacity-50 sm:hidden ${
              showFavoritesOnly
                ? 'border-black/10 bg-white/70 text-black/75'
                : 'border-white/10 bg-black/65 text-white/80'
            }`}
            aria-pressed={showFavoritesOnly}
            aria-label={showFavoritesOnly ? 'Wróć do wszystkich zdjęć' : 'Pokaż wybrane do druku'}
          >
            {showFavoritesOnly ? (
              <Images size={13} aria-hidden="true" />
            ) : (
              <Heart
                size={13}
                fill={favoritePhotoNames.size > 0 ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
            )}
            <span
              className={`font-sans text-[8px] font-bold uppercase tracking-[0.13em] ${
                showFavoritesOnly ? 'text-black/75' : 'text-white/80'
              }`}
            >
              {showFavoritesOnly ? 'Wszystkie zdjęcia' : 'Wybrane do druku'}
            </span>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={favoritePhotoNames.size}
                initial={{ opacity: 0, y: 6, scale: 0.7 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.7 }}
                transition={{ duration: 0.16 }}
                className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-white/75 px-1 font-sans text-[8px] font-black text-black/75"
              >
                {favoritePhotoNames.size}
              </motion.span>
            </AnimatePresence>
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isSelectionMode && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            className="fixed inset-x-3 bottom-3 z-[9000] mx-auto max-w-2xl rounded-2xl border border-white/10 bg-black px-4 py-3 text-white shadow-2xl sm:bottom-5 sm:flex sm:items-center sm:justify-between sm:gap-5 sm:rounded-full sm:px-5"
          >
            <div className="min-w-0">
              <p className="font-sans text-[10px] font-bold uppercase tracking-[0.17em] text-white/75">
                Wybrano {selectedPhotoIds.size} z {photos.length}
              </p>
              {!isDownloadingSelection && selectedZipPartCount > 1 && !selectionError && (
                <p className="mt-1 font-sans text-[10px] leading-4 text-white/55">
                  Zdjęcia zostaną pobrane w {selectedZipPartCount} bezpiecznych paczkach ZIP.
                </p>
              )}
              {selectionError && (
                <p className="mt-1 font-sans text-[11px] leading-4 text-red-300">
                  {selectionError}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void downloadSelectedPhotos()}
              disabled={!selectedPhotoIds.size || isDownloadingSelection}
              className="mt-3 inline-flex min-h-12 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-white px-5 font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-black transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-35 sm:mt-0 sm:w-auto"
            >
              {isDownloadingSelection ? (
                <RefreshCw size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size={16} aria-hidden="true" />
              )}
              {isDownloadingSelection
                ? downloadProgress || 'Przygotowuję ZIP…'
                : `Pobierz wybrane (${selectedPhotoIds.size})`}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedPhoto && selectedIndex !== null && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={`Zdjęcie ${selectedNavigationIndex + 1} z ${navigationPhotos.length}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="fixed inset-0 z-[10000] touch-none bg-black text-white"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setSelectedIndex(null);
              }
            }}
            onTouchStart={(event) => {
              if (lightboxIsDismissing.current) {
                return;
              }

              touchStartX.current = event.touches[0]?.clientX ?? null;
              touchStartY.current = event.touches[0]?.clientY ?? null;
            }}
            onTouchMove={(event) => {
              const startX = touchStartX.current;
              const startY = touchStartY.current;
              const currentTouch = event.touches[0];

              if (
                startX === null ||
                startY === null ||
                !currentTouch ||
                lightboxIsDismissing.current
              ) {
                return;
              }

              const distanceX = currentTouch.clientX - startX;
              const distanceY = currentTouch.clientY - startY;

              if (Math.abs(distanceY) > Math.abs(distanceX)) {
                event.preventDefault();
                lightboxY.set(distanceY * 0.9);
              }
            }}
            onTouchEnd={(event) => {
              const startX = touchStartX.current;
              const startY = touchStartY.current;
              const endX = event.changedTouches[0]?.clientX;
              const endY = event.changedTouches[0]?.clientY;
              touchStartX.current = null;
              touchStartY.current = null;

              if (
                startX === null ||
                startY === null ||
                endX === undefined ||
                endY === undefined
              ) {
                void animate(lightboxY, 0, {
                  type: 'spring',
                  stiffness: 430,
                  damping: 38,
                  mass: 0.65,
                });
                return;
              }

              const distanceX = endX - startX;
              const distanceY = endY - startY;
              const isPhotoTap =
                Math.abs(distanceX) < 14 &&
                Math.abs(distanceY) < 14 &&
                event.target instanceof Element &&
                Boolean(event.target.closest('[data-lightbox-photo-area="true"]'));

              if (isPhotoTap && selectedPhoto) {
                const now = window.performance.now();
                const previousTap = lastLightboxTap.current;

                if (
                  previousTap?.photoId === selectedPhoto.id &&
                  now - previousTap.at < 320
                ) {
                  lastLightboxTap.current = null;
                  addLightboxFavorite();
                } else {
                  lastLightboxTap.current = { photoId: selectedPhoto.id, at: now };
                }

                void animate(lightboxY, 0, {
                  type: 'spring',
                  stiffness: 430,
                  damping: 38,
                  mass: 0.65,
                });
                return;
              }

              lastLightboxTap.current = null;

              if (
                Math.abs(distanceY) > 90 &&
                Math.abs(distanceY) > Math.abs(distanceX) * 1.08
              ) {
                const direction = distanceY > 0 ? 1 : -1;
                const currentOffset = lightboxY.get();
                lightboxIsDismissing.current = true;

                void animate(
                  lightboxY,
                  [
                    currentOffset,
                    currentOffset + direction * 18,
                    direction * lightboxDismissDistance,
                  ],
                  {
                    duration: 0.3,
                    ease: 'easeInOut',
                    times: [0, 0.14, 1],
                  }
                ).then(() => setSelectedIndex(null));
                return;
              }

              void animate(lightboxY, 0, {
                type: 'spring',
                stiffness: 430,
                damping: 38,
                mass: 0.65,
              });

              if (Math.abs(distanceX) > 55 && Math.abs(distanceX) > Math.abs(distanceY)) {
                if (distanceX > 0) {
                  showPrevious();
                } else {
                  showNext();
                }
              }
            }}
            onTouchCancel={() => {
              touchStartX.current = null;
              touchStartY.current = null;
              void animate(lightboxY, 0, {
                type: 'spring',
                stiffness: 430,
                damping: 38,
                mass: 0.65,
              });
            }}
          >
            <motion.div
              className="absolute inset-0 flex flex-col bg-black text-white will-change-transform"
              style={{ y: lightboxY, opacity: lightboxOpacity, scale: lightboxScale }}
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setSelectedIndex(null);
                }
              }}
            >
              <div className="flex min-h-16 items-center justify-between border-b border-white/10 px-3 sm:px-5">
                <span className="px-2 font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-white/52">
                  {selectedNavigationIndex + 1} / {navigationPhotos.length}
                </span>
                <div className="flex items-center gap-1">
                {canFavorite && (
                <button
                  type="button"
                  onClick={() => void toggleFavorite(selectedPhoto)}
                  disabled={pendingFavoritePhotos.has(selectedPhoto.name)}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2 font-sans text-[8px] font-bold tabular-nums backdrop-blur-md transition-colors disabled:cursor-wait disabled:opacity-55 sm:min-h-9 sm:gap-1.5 sm:px-3 sm:text-[9px] ${
                    favoritePhotoNames.has(selectedPhoto.name)
                      ? 'bg-white/70 text-black/75 hover:bg-white/85'
                      : 'bg-white/10 text-white/60 hover:bg-white/15 hover:text-white/80'
                  }`}
                  aria-label={
                    favoritePhotoNames.has(selectedPhoto.name)
                      ? 'Usuń zdjęcie z wybranych do druku'
                      : 'Wybierz zdjęcie do druku'
                  }
                  aria-pressed={favoritePhotoNames.has(selectedPhoto.name)}
                >
                  <motion.span
                    animate={
                      pendingFavoritePhotos.has(selectedPhoto.name)
                        ? { scale: [1, 1.2, 0.96, 1] }
                        : { scale: 1 }
                    }
                    transition={{ duration: 0.18 }}
                    className="inline-flex"
                  >
                    <Heart
                      size={12}
                      fill={favoritePhotoNames.has(selectedPhoto.name) ? 'currentColor' : 'none'}
                      aria-hidden="true"
                    />
                  </motion.span>
                  <AnimatePresence mode="popLayout" initial={false}>
                    {(favoriteCounts[selectedPhoto.name] || 0) > 0 && (
                      <motion.span
                        key={`${selectedPhoto.name}-${favoriteCounts[selectedPhoto.name]}`}
                        initial={{ opacity: 0, y: 7, scale: 0.65 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -7, scale: 0.65 }}
                      >
                        {favoriteCounts[selectedPhoto.name]}
                      </motion.span>
                    )}
                  </AnimatePresence>
                  <span className="hidden sm:inline">Do druku</span>
                </button>
                )}
                {selectedPhoto.downloadUrl && (
                  <a
                    href={selectedPhoto.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 font-sans text-[10px] font-bold uppercase tracking-[0.15em] text-white/75 transition-colors hover:bg-white/10 hover:text-white sm:px-4"
                    aria-label="Pobierz zdjęcie w pełnej jakości"
                  >
                    <Download size={17} aria-hidden="true" />
                    <span className="hidden sm:inline">Pobierz</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedIndex(null)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white"
                  aria-label="Zamknij podgląd"
                >
                  <X size={21} aria-hidden="true" />
                </button>
                </div>
              </div>

              <div
                className="relative flex min-h-0 flex-1 items-center justify-center p-2 sm:p-6"
                data-lightbox-photo-area="true"
              >
              <ProgressiveLightboxImage
                key={selectedPhoto.id}
                photo={selectedPhoto}
                alt={`Zdjęcie ${selectedIndex + 1}`}
              />

              <AnimatePresence>
                {lightboxHeartBurst > 0 && (
                  <motion.div
                    key={`${selectedPhoto.id}-${lightboxHeartBurst}`}
                    initial={{ opacity: 0, scale: 0.42, y: 10 }}
                    animate={{
                      opacity: [0, 1, 1, 0],
                      scale: [0.42, 1.12, 1, 0.92],
                      y: [10, 0, 0, -10],
                    }}
                    exit={{ opacity: 0, scale: 0.88 }}
                    transition={{ duration: 0.58, ease: 'easeOut', times: [0, 0.22, 0.62, 1] }}
                    onAnimationComplete={() => setLightboxHeartBurst(0)}
                    className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
                    aria-hidden="true"
                  >
                    <Heart
                      size={72}
                      fill="currentColor"
                      strokeWidth={1.4}
                      className="text-white drop-shadow-[0_5px_18px_rgba(0,0,0,0.55)]"
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {navigationPhotos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={showPrevious}
                    className="absolute left-2 top-1/2 hidden h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-md transition-colors hover:bg-white hover:text-black sm:flex"
                    aria-label="Poprzednie zdjęcie"
                  >
                    <ChevronLeft size={24} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={showNext}
                    className="absolute right-2 top-1/2 hidden h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-md transition-colors hover:bg-white hover:text-black sm:flex"
                    aria-label="Następne zdjęcie"
                  >
                    <ChevronRight size={24} aria-hidden="true" />
                  </button>
                </>
              )}
              </div>

              <div className="border-t border-white/10 px-5 py-3 text-center font-sans text-[9px] uppercase tracking-[0.16em] text-white/35 sm:hidden">
                W bok: kolejne zdjęcie · w górę lub dół: zamknij
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
