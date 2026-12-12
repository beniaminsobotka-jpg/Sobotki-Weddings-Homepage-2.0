import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { motion, useReducedMotion, useSpring } from 'framer-motion';
import { ArrowLeft, ArrowRight, ArrowUpRight, Pause, Play } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { GlassButton } from '../components/liquid-glass/glass-button';
import { GlassCard } from '../components/liquid-glass/glass-card';
import { GlassLayer } from '../components/liquid-glass/glass-layer';
import { sweepFrom, sweepPage, warmSweep } from '../components/liquid-glass/glass-sweep';
import { Seo } from '../components/Seo';
import { PortraitHeroBackdrop, portraitScenes } from './PortraitHeroBackdrop';
import { WeddingOfferForm } from './WeddingOfferForm';
import './portraits-offer.css';

const classic = '/media/portraits-wedding-styles/classic-1-840.webp';
const formScenes = portraitScenes([[39, 9], [77, 79], [76, 35], [71, 4]]);
// Only the moving refraction is downsampled; the photos, text and UI stay at display resolution.
const sweepPixels = () => Math.min(1_200_000, innerWidth * innerHeight * 1.25 ** 2);
const prints = [
  classic,
  '/media/portraits-best-of/009.webp',
  '/media/portraits-best-of/098.webp',
  '/media/portraits-best-of/035.webp',
  '/media/portraits-best-of/010.webp',
];
// Repeat the same arc, with one extra print at each end for the edges of the mask.
const reel = [prints[prints.length - 1], ...prints, ...prints, prints[0]];

function PortraitFan() {
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const rotateY = useSpring(0, { stiffness: 70, damping: 20 });
  const rotateX = useSpring(0, { stiffness: 70, damping: 20 });

  return (
    <button
      type="button"
      className="offer-fan"
      disabled={!!reduced}
      data-paused={paused}
      aria-label={paused ? 'Wznów karuzelę zdjęć' : 'Wstrzymaj karuzelę zdjęć'}
      onClick={() => setPaused(!paused)}
      onPointerMove={(event) => {
        if (reduced || paused || event.pointerType === 'touch') return;
        const bounds = event.currentTarget.getBoundingClientRect();
        rotateY.set(12 * ((event.clientX - bounds.left) / bounds.width - 0.5));
        rotateX.set(-9 * ((event.clientY - bounds.top) / bounds.height - 0.5));
      }}
      onPointerLeave={() => { rotateX.set(0); rotateY.set(0); }}
    >
      <motion.span className="offer-fan__stack" style={{ rotateX, rotateY }}>
        <span className="offer-fan__reel" style={{ '--count': prints.length } as CSSProperties}>
          {reel.map((src, index) => (
            <span className="offer-fan__print" key={index}
              style={{ '--slot': index - 3 } as CSSProperties}>
              <img src={src} alt="" draggable={false} decoding="async" />
            </span>
          ))}
        </span>
      </motion.span>
      {!reduced && (
        <span className="offer-fan__control" aria-hidden="true">
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </span>
      )}
    </button>
  );
}

export default function PortraitsOfferPage() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const showForm = hash === '#formularz';
  const formTarget = { pathname, search, hash: '#formularz' };
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLAnchorElement>(null);
  const wasOpen = useRef(false);
  const onFormReady = useRef<(() => void) | null>(null);
  const firstFrame = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (showForm || reduced) return;
    const first = new Image();
    first.fetchPriority = 'low';
    first.src = matchMedia('(max-width: 639px)').matches ? formScenes[0].tall.src : formScenes[0].wide.src;
    firstFrame.current = first;
    void first.decode().catch(() => {});

    // Let the fan finish opening before the kit prepares shaders during idle time.
    let cancelWarmup: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      if (opener.current) cancelWarmup = warmSweep(opener.current, 'center', sweepPixels());
    }, 1300);
    return () => {
      clearTimeout(timer);
      cancelWarmup?.();
      firstFrame.current = null;
    };
  }, [showForm, reduced]);

  function openForm(event: MouseEvent<HTMLAnchorElement>) {
    if (reduced || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const control = event.currentTarget;
    const first = firstFrame.current;

    // Let the router handle unsupported browsers and modified clicks normally.
    const started = sweepPage({
      ...sweepFrom(control, 'center'),
      colors: ['#560309', '#ff0000', '#ff766b', '#fff8ef'],
      tune: {
        maxPixels: sweepPixels(),
        gather: 380,
        snap: 340,
        // Fade the rim and sparks with the wave instead of drawing a nearly invisible tail for 4s.
        wave: {
          travel: 1.65, rimFade: 1.75, hairlineLinger: 0.45, hairlineFade: 1.65,
          particleLife: 1.9, particleCount: 56,
        },
      },
      work: first && !first.complete
        ? Promise.race([first.decode().catch(() => {}), new Promise(resolve => setTimeout(resolve, 500))])
        : Promise.resolve(),
      // BrowserRouter navigates asynchronously. Capture the new view only after it mounts.
      change: () => {
        if (!control.isConnected) return;
        return new Promise<void>((resolve) => {
          onFormReady.current = resolve;
          navigate(formTarget);
        });
      },
    });
    if (started) event.preventDefault();
  }

  useEffect(() => {
    if (showForm) {
      heading.current?.focus({ preventScroll: true });
      onFormReady.current?.();
      onFormReady.current = null;
    } else if (wasOpen.current) opener.current?.focus({ preventScroll: true });
    wasOpen.current = showForm;
  }, [showForm]);

  return (
    <div className="portraits-offer font-sans">
      <Seo page="portraitsOffer" />
      {showForm ? (
        <section className="offer-enquiry">
          <PortraitHeroBackdrop scenes={formScenes} interval={4200} paused={paused || !!reduced} />
          {/* The sweep refracts the portrait. The browser reveals the actual form, not a second blurred copy. */}
          <GlassCard data-glass-skip="" nativeFrost blur={4} tint={0.6}
            className="offer-enquiry__card rounded-[28px] p-5 sm:p-8">
            <div className="flex items-center justify-between">
              <GlassButton asChild size="sm" material="tinted" className="bg-[#252525] text-white" icon={<ArrowLeft />} iconPosition="start">
                <Link replace to={{ pathname, search }}>Wróć</Link>
              </GlassButton>
              {!reduced && (
                <GlassButton size="sm" material="tinted" className="!size-9 !p-0 bg-[#252525] text-white" onClick={() => setPaused(!paused)}
                  aria-label={paused ? 'Wznów pokaz zdjęć' : 'Wstrzymaj pokaz zdjęć'}>
                  {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
                </GlassButton>
              )}
            </div>
            <h1 ref={heading} tabIndex={-1} className="my-6 text-center text-4xl tracking-tight outline-none sm:text-5xl">
              Oferta <em className="font-playfair">fotostacji</em>
            </h1>
            <WeddingOfferForm />
          </GlassCard>
        </section>
      ) : (
        <section className="offer-cover">
          <PortraitFan />
          <h1 className="offer-cover__logo">
            <span className="font-serif font-black uppercase">Sobotki</span>{' '}
            <span className="font-playfair-italic lowercase">Portraits</span>
          </h1>
          <p className="offer-cover__caption">Fotostacja ślubna</p>
          <div className="offer-cover__actions">
            <Link data-glass-host="" ref={opener} to={formTarget} onClick={openForm}>
              <GlassLayer material="tinted" optics={{ reflection: 1.65, rim: 1.45 }} />
              Wypełnij formularz o ofertę <ArrowRight size={20} aria-hidden />
            </Link>
            <Link data-glass-host="" to="/portraits/wedding">
              <GlassLayer tint={0.24} blur={6} optics={{
                tintColor: '#fafafa', bendMode: 'bezel', rimShine: 0.8, reflection: 1.3,
                borderColor: '#ffffff', borderAlpha: 0.28,
              }} />
              Poznaj, czym jest fotostacja <ArrowUpRight size={20} aria-hidden />
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
