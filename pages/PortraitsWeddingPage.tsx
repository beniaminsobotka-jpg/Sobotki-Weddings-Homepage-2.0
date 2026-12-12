import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Camera, Check, Download, Printer, Users, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { GlassButton } from '../components/liquid-glass/glass-button';
import { GlassCard } from '../components/liquid-glass/glass-card';
import { GlassTabs } from '../components/liquid-glass/glass-tabs';
import { Seo } from '../components/Seo';
import { WeddingOfferForm } from './WeddingOfferForm';
import { WeddingGalleryShuffle } from './WeddingGalleryShuffle';
import { PortraitStylePicker } from './PortraitStylePicker';
import { WeddingGuestbook } from './WeddingGuestbook';
import './portraits-wedding.css';

const portraits = [
  ['/uploads/2026/03/NataliaxMateusz_Fotostacja_-123.avif', 'Uśmiechnięta panna młoda w ramionach pana młodego'],
  ['/media/portraits-best-of/029.webp', 'Saksofonista w kręgu światła'],
  ['/media/portraits-best-of/019.webp', 'Para gości patrzy sobie w oczy'],
  ['/media/portraits-best-of/071.webp', 'Goście weselni zasłaniają oczy plasterkami cytrusów'],
  ['/media/portraits-best-of/098.webp', 'Sylwetki pary młodej pod światło'],
];

const benefits = [
  { icon: Users, title: 'Fotograf, nie automat', text: 'Rozmawiamy z gośćmi i podpowiadamy, jak stanąć i co zrobić z rękami.' },
  { icon: Camera, title: 'Studyjne światło', text: 'Przywozimy oświetlenie i tło. Wystarczy nam kawałek miejsca na sali.' },
  { icon: Printer, title: 'Odbitki na miejscu', text: 'Obrabiamy zdjęcia na bieżąco. Goście zabierają ze sobą odbitki 10 × 15 cm.' },
  { icon: Download, title: 'Galeria online', text: 'Jeszcze tego samego dnia udostępniamy cyfrowe zdjęcia na Dysku Google.' },
];

const comparison = [
  {
    title: 'Fotobudka',
    icon: X,
    card: 'border-white/5 bg-[#0a0a0a] text-gray-400',
    heading: 'text-gray-500',
    badge: 'bg-white/5 text-[#ff0000]',
    marker: 'text-gray-600',
    items: [
      'Niska jakość drukowanych zdjęć',
      'Nie pasuje do eleganckiej oprawy wesela',
      'Brak dostępu do zdjęć w chmurze w wersji cyfrowej',
      'Starsze pokolenie rzadko korzysta z tej atrakcji',
      'Pamiątka, która cieszy tylko chwilę',
    ],
  },
  {
    title: 'Fotostacja',
    icon: Check,
    card: 'border-white/10 bg-black/40 text-gray-300 shadow-2xl',
    heading: 'text-white',
    badge: 'bg-[#ff0000] text-white',
    marker: 'text-[#ff0000]',
    items: [
      'Bardzo wysoka jakość drukowanych zdjęć',
      'Klasa, szyk i elegancja',
      'Wszystkie zdjęcia na dysku Google jeszcze tego samego dnia',
      'Odpowiednie dla wszystkich pokoleń',
      'Pamiątka na całe życie',
    ],
  },
];

function jump(id: string) {
  const section = document.getElementById(id);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  section?.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth' });
}

function WeddingHero() {
  const [frame, setFrame] = useState(0);
  const target = useRef(0);
  async function step(direction: number) {
    const next = (target.current + direction + portraits.length) % portraits.length;
    target.current = next;
    const image = new Image();
    image.src = portraits[next][0];
    try {
      await image.decode();
      if (target.current === next) setFrame(next);
    } catch { /* Leave the last loaded frame in place. */ }
  }

  return (
    <section className="pw-hero">
      <div className="pw-hero__image" data-frame={frame}>
        <img key={frame} src={portraits[frame][0]} alt={portraits[frame][1]} fetchPriority="high" />
      </div>
      <div className="pw-hero__copy">
        <div className="pw-label pw-signature">Sobotki Portraits</div>
        <h1 className="pw-heading">Portrety <em>na weselu</em></h1>
        <p>Profesjonalny fotograf, studyjne światło i czarno-białe portrety Waszych gości. Odbitki wręczamy jeszcze na przyjęciu.</p>
        <div className="pw-actions">
          <GlassButton material="tinted" className="pw-cta bg-[#ff0000] text-white" icon={<ArrowUpRight />}
            onClick={() => jump('wedding-offer-form')}>Otrzymaj ofertę</GlassButton>
          <button type="button" className="pw-cta pw-frost" onClick={() => jump('style-fotostacji')}>
            Zobacz style <ArrowDown size={16} />
          </button>
        </div>
      </div>
      <div className="pw-hero__foot">
        <button className="pw-label" onClick={() => jump('studio-portretowe')}><ArrowDown size={16}/> Jak to działa?</button>
        <div className="pw-pager pw-frost">
          <button type="button" aria-label="Poprzedni portret" onClick={() => step(-1)}><ArrowLeft /></button>
          <span aria-live="polite">0{frame + 1} <i>/</i> 0{portraits.length}</span>
          <button type="button" aria-label="Następny portret" onClick={() => step(1)}><ArrowRight /></button>
        </div>
      </div>
    </section>
  );
}

export function PortraitsWeddingPage() {
  useEffect(() => {
    if (window.location.hash === '#wedding-offer-form') {
      document.getElementById('wedding-offer-form')?.scrollIntoView({ block: 'start' });
    }
  }, []);

  return (
    <div className="pw">
      <Seo page="portraitsWedding" />
      <WeddingHero />
      <section id="studio-portretowe" className="pw-paper">
        <div className="pw-wrap">
          <div className="pw-label pw-signature">Fotostacja ślubna</div>
          <h2 className="pw-heading">Małe studio <em>wśród gości</em></h2>
          <div className="pw-benefits">
            {benefits.map(({ icon: Icon, title, text }) => (
              <div key={title}>
                <Icon size={27} strokeWidth={1.4} />
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div id="style-fotostacji" className="pw-styles">
        <PortraitStylePicker glass={{ Tabs: GlassTabs, Button: GlassButton }} />
      </div>
      <WeddingGuestbook />

      <section className="pw-compare glass-noir grid gap-10 rounded-[30px] px-6 py-12 md:px-10 md:py-14 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-[0.4em] text-gray-500">Fotobudka vs Fotostacja</span>
          <h2 className="mt-5 font-serif text-3xl uppercase leading-none md:text-5xl">
            Podobna obietnica,<br />
            <span className="font-playfair-italic lowercase text-[#ff0000]">zupełnie inny efekt</span>
          </h2>
          <p className="mt-6 max-w-xl text-sm text-gray-400 md:text-base">
            Na pierwszy rzut oka obie usługi mają natychmiastowy wydruk. W praktyce to dwa różne
            światy: jeden robi szybki gadżet, drugi buduje wspomnienie z klasą.
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          {comparison.map(({ title, icon: Icon, items, card, heading, badge, marker }) => (
            <div key={title} className={`rounded-[24px] border p-5 sm:p-7 ${card}`}>
              <h3 className={`mb-6 flex items-center gap-3 font-serif text-2xl ${heading}`}>
                <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${badge}`}><Icon size={14} aria-hidden="true" /></span>
                {title}
              </h3>
              <ul className="space-y-4 text-sm leading-relaxed">
                {items.map(item => (
                  <li key={item} className="flex items-start gap-3">
                    <Icon size={14} className={`mt-1 shrink-0 ${marker}`} aria-hidden="true" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="pw-wrap pw-gallery">
        <h2 className="pw-heading">Kadry, które <em>zostają</em></h2>
        <WeddingGalleryShuffle />
      </section>

      <section className="pw-enquiry">
        <img className="pw-enquiry__back" src="/uploads/2024/11/Marta-x-Alfred_-124-1024x683.webp" alt="" loading="lazy" />
        <div className="pw-wrap">
          <div className="pw-pricing">
            <div className="pw-label pw-signature">Oferta fotostacji ślubnej</div>
            <h2 className="pw-heading">Pakiety <em>i wycena</em></h2>
            <p className="pw-price">od 3 200 zł <span>za standardowe przyjęcie</span></p>
            <ul>
              {['3 godziny pracy fotografa', 'Do 200 zdjęć w pakiecie podstawowym', 'Galeria online w dniu wesela'].map(item =>
                <li key={item}><Check size={17} />{item}</li>)}
            </ul>
            <p>Na kameralne przyjęcia do 60 osób przygotowujemy indywidualną, niższą wycenę. Na większe wesela proponujemy rozszerzone pakiety.</p>
          </div>
          <GlassCard nativeFrost tint={.5} blur={18} className="pw-form pw-frost">
            <span id="wedding-offer-form" aria-hidden="true" />
            <h3>Opowiedzcie o swoim dniu</h3>
            <p>Wypełnijcie formularz, żeby zobaczyć ofertę na Wasze przyjęcie.</p>
            <WeddingOfferForm />
          </GlassCard>
        </div>
      </section>
      <div className="pw-more pw-wrap">
        <Link className="pw-label" to="/portraits"><ArrowLeft size={17} />Wszystkie usługi</Link>
        <Link className="pw-label" to="/portraits/event">Fotostacja eventowa<ArrowUpRight size={17} /></Link>
      </div>
    </div>
  );
}
