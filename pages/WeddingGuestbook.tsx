import { useEffect, useRef, useState } from 'react';
import { useInView, useMotionValueEvent, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { createGuestbook } from './guestbookScene';

const turns = 6;
const pageUrl = (page: number, size: number) =>
  `/uploads/2026/03/Rozkladowka_www_${page + 1}-${size}x${size}.jpg.webp`;

// Hold each spread briefly so a reader can stop on the page, even on a trackpad.
function position(progress: number) {
  const raw = Math.max(0, Math.min(1, progress)) * turns;
  const t = Math.max(0, Math.min(1, (raw % 1 - .12) / .76));
  return Math.floor(raw) + t * t * (3 - 2 * t);
}

export function WeddingGuestbook() {
  const section = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof createGuestbook> | null>(null);
  const [spread, setSpread] = useState(0);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);
  const reduced = useReducedMotion();
  const flat = reduced || fallback;
  const near = useInView(section, { margin: '700px 0px' });
  const { scrollYProgress } = useScroll({ target: section, offset: ['start start', 'end end'] });
  const scroll = useSpring(scrollYProgress, { stiffness: 150, damping: 25, restDelta: .0002 });
  const progress = useTransform(scroll, position);
  useMotionValueEvent(progress, 'change', (current) => {
    if (flat || !near) return;
    setSpread(Math.round(current));
    scene.current?.draw(current);
  });

  useEffect(() => {
    if (!near || flat) return;
    const node = canvas.current!;
    let active = true;
    const failed = () => { if (active) setFallback(true); };
    node.addEventListener('webglcontextlost', failed);
    import('./guestbookScene').then(({ createGuestbook }) => {
      if (!active) return;
      const size = window.innerWidth < 750 ? 768 : 1024;
      const pages = Array.from({ length: 14 }, (_, i) => pageUrl(i, size));
      scene.current = createGuestbook(node, pages, () => setReady(true), failed);
      const current = progress.get();
      setSpread(Math.round(current));
      scene.current.draw(current);
    }).catch(failed);
    return () => {
      active = false;
      node.removeEventListener('webglcontextlost', failed);
      scene.current?.dispose();
      scene.current = null;
      setReady(false);
    };
  }, [near, flat, progress]);

  function go(next: number) {
    if (flat) {
      setSpread(next);
      return;
    }
    const bounds = section.current!.getBoundingClientRect();
    const top = window.scrollY + bounds.top + (bounds.height - window.innerHeight) * next / turns;
    const lenis = (window as Window & { lenis?: { scrollTo: (top: number) => void } }).lenis;
    if (lenis) lenis.scrollTo(top);
    else window.scrollTo({ top, behavior: 'smooth' });
  }

  return (
    <section ref={section} className="pw-book" id="ksiega-gosci" data-flat={!!flat} aria-label="Księga gości">
      <div className="pw-book__stage">
        <h2 className="pw-heading">Księga <em>gości</em></h2>
        <p>Portrety z wesela i kilka słów od najbliższych.</p>
        <div className="pw-book__album">
          {!flat && <canvas ref={canvas} aria-hidden="true" style={{ opacity: ready ? 1 : 0 }} />}
          {(flat || !ready) && <div className="pw-book__flat">
            {[0, 1].map(side => <img key={side} src={pageUrl(spread * 2 + side, 1024)}
              loading="lazy" alt={`Portret i wpis w księdze gości, strona ${spread * 2 + side + 1}`} />)}
          </div>}
        </div>
        <div className="pw-pager pw-frost">
          <button type="button" disabled={!spread} aria-label="Poprzednia rozkładówka" onClick={() => go(spread - 1)}><ArrowLeft /></button>
          <span aria-live="polite">0{spread + 1} <i>/</i> 07</span>
          <button type="button" disabled={spread === turns} aria-label="Następna rozkładówka" onClick={() => go(spread + 1)}><ArrowRight /></button>
        </div>
        {!flat && <small className="pw-label">Przewiń, aby przewrócić kartkę</small>}
      </div>
    </section>
  );
}
