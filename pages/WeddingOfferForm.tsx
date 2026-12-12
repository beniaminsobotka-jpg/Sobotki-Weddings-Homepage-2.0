import React, { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { GlassButton } from '../components/liquid-glass/glass-button';
import { GlassSelect } from '../components/liquid-glass/glass-select';
import { subscribeToBrevo } from '../utils/brevo';
import { clearSavedOffer, readSavedOffer, saveOffer } from '../utils/savedOffer';

export function WeddingOfferForm() {
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('Coś poszło nie tak. Spróbuj ponownie.');
  const [formData, setFormData] = useState({
    fullname: '',
    email: '',
    date: '',
    location: '',
    guests: '',
    source: '',
    notes: '',
  });

  // A couple who already sent the form gets straight back to their offer instead.
  const [savedOffer, setSavedOffer] = useState(() => readSavedOffer());

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.source) {
      setErrorMessage('Wybierz, skąd dowiedziałeś/aś się o naszej usłudze.');
      setStatus('error');
      return;
    }
    setStatus('loading');
    setErrorMessage('Coś poszło nie tak. Spróbuj ponownie.');

    try {
      const distanceResponse = await fetch(`/api/travel-distance?venue=${encodeURIComponent(formData.location)}`, {
        headers: { Accept: 'application/json' },
      });
      const distanceData = await distanceResponse.json().catch(() => ({}));

      if (!distanceResponse.ok) {
        throw new Error(distanceData.error || 'Nie udało się sprawdzić odległości do miejsca przyjęcia.');
      }

      if (distanceData.overLimit) {
        setErrorMessage(distanceData.message || 'Przepraszamy, ta lokalizacja jest poza naszym zasięgiem.');
        setStatus('error');
        return;
      }

      const leadResponse = await subscribeToBrevo({
        formType: 'portraits_wedding',
        email: formData.email,
        fullName: formData.fullname,
        phone: '',
        weddingDate: formData.date,
        venue: formData.location,
        serviceType: 'Fotostacja ślubna',
        message: formData.notes,
        guestCount: formData.guests,
        source: formData.source,
        distanceKm: distanceData.distanceKm,
        pricingTier: distanceData.tier,
        pricingQuote: distanceData.pricingQuote,
        // Every enquiry now opens the Classic / Editorial choice before an offer.
        portraitPilot: 'editorial-p1',
      });

      setStatus('success');

      try {
        localStorage.setItem('sobotki_lead_portraits', JSON.stringify({
          name: formData.fullname,
          email: formData.email,
          weddingDate: formData.date,
          venue: formData.location,
          guestsCount: formData.guests,
          howDidYouHear: formData.source,
          notes: formData.notes,
          distanceKm: distanceData.distanceKm,
          pricingTier: distanceData.tier,
          packagePrices: distanceData.prices,
          resolvedLocation: distanceData.resolvedLocation,
        }));
      } catch {
        // In-app browsers may block storage. The lead is already accepted.
      }

      saveOffer(leadResponse.offerPath);
      window.location.href = leadResponse.offerPath || '/oferta-portrety/';
    } catch (error) {
      if (error instanceof Error) {
        setErrorMessage(error.message);
      }
      setStatus('error');
    }
  };

  return (
    <>
      {savedOffer && status !== 'success' ? (
        <div className="py-8 text-center">
          <Sparkles size={28} className="mx-auto text-[#FF0000] mb-6" strokeWidth={1} />
          <h3 className="font-serif text-3xl md:text-4xl text-white mb-4 uppercase">Wasza oferta czeka</h3>
          <p className="font-sans text-sm md:text-base text-gray-300 mb-8 max-w-sm mx-auto leading-relaxed">
            Formularz został już wysłany. Waszą ofertę z wyborem Fotostacji Klasycznej i Edytorialnej otworzycie jednym kliknięciem.
          </p>
          <GlassButton
            asChild
            material="tinted"
            size="lg"
            className="!h-auto bg-[#FF0000] px-9 py-4 font-sans text-[11px] font-bold uppercase tracking-[0.22em] text-white"
          >
            <a href={savedOffer.path}>
              Przejdź do oferty →
            </a>
          </GlassButton>
          <button
            type="button"
            onClick={() => {
              clearSavedOffer();
              setSavedOffer(null);
            }}
            className="mt-6 block w-full font-sans text-[11px] uppercase tracking-[0.18em] text-gray-400 underline-offset-4 transition-colors hover:text-white hover:underline"
          >
            Wyślij nowe zapytanie
          </button>
        </div>
      ) : status === 'success' ? (
        <div className="py-10 text-center">
          <div role="status" aria-live="polite">
          <Sparkles size={28} className="mx-auto text-[#FF0000] mb-6" strokeWidth={1} />
          <h3 className="font-serif text-3xl text-white mb-4 uppercase">Wiadomość wysłana</h3>
          <p className="font-sans text-sm md:text-base text-gray-300 mb-8 max-w-sm mx-auto leading-relaxed">
            Dziękujemy. Wrócimy do Was z ofertą najszybciej jak to możliwe.
          </p>
          </div>
          <GlassButton
            type="button"
            material="tinted"
            size="md"
            onClick={() => setStatus('idle')}
            className="bg-white px-8 font-sans text-[10px] font-bold uppercase tracking-[0.22em] text-black"
          >
            Wyślij ponownie
          </GlassButton>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="grid gap-6">
          <div className="grid gap-6 md:grid-cols-2">
            <label className="grid gap-2">
              <span className="font-sans text-[10px] font-bold uppercase tracking-[0.24em] text-gray-500 pl-2">Imię i nazwisko</span>
              <input
                required
                name="fullname"
                value={formData.fullname}
                onChange={handleChange}
                placeholder="Wasze imiona i nazwisko"
                autoComplete="name"
                className="rounded-xl border border-white/10 bg-[#1a1a1a] px-5 py-4 font-sans text-sm text-white placeholder-gray-600 focus:outline-none focus:border-white/30 focus:bg-[#222] transition-colors"
              />
            </label>
            <label className="grid gap-2">
              <span className="font-sans text-[10px] font-bold uppercase tracking-[0.24em] text-gray-500 pl-2">Adres e-mail</span>
              <input
                required
                name="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="kontakt@waszadres.pl"
                type="email"
                autoComplete="email"
                className="rounded-xl border border-white/10 bg-[#1a1a1a] px-5 py-4 font-sans text-sm text-white placeholder-gray-600 focus:outline-none focus:border-white/30 focus:bg-[#222] transition-colors"
              />
            </label>
          </div>

          <div className="grid gap-6 md:grid-cols-2 items-start">
            <label className="grid gap-2">
              <span className="font-sans text-[10px] font-bold uppercase tracking-[0.24em] text-gray-500 pl-2">Data ślubu</span>
              <input
                name="date"
                value={formData.date}
                onChange={handleChange}
                type="date"
                className="rounded-xl border border-white/10 bg-[#1a1a1a] px-5 py-4 font-sans text-sm text-white placeholder-gray-600 focus:outline-none focus:border-white/30 focus:bg-[#222] transition-colors [color-scheme:dark]"
              />
            </label>
            <label className="grid gap-2">
              <span className="font-sans text-[10px] font-bold uppercase tracking-[0.24em] text-gray-500 pl-2">Miejsce Przyjęcia</span>
              <input
                required
                name="location"
                value={formData.location}
                onChange={handleChange}
                placeholder="Miasto, sala, plener..."
                autoComplete="address-level2"
                className="rounded-xl border border-white/10 bg-[#1a1a1a] px-5 py-4 font-sans text-sm text-white placeholder-gray-600 focus:outline-none focus:border-white/30 focus:bg-[#222] transition-colors"
              />
              <span className="pl-2 font-sans text-[11px] leading-relaxed text-[#FF0000]">
                Uwaga, standardowo dojeżdżamy do 300 km od Gliwic (woj. śląskie)
              </span>
            </label>
          </div>

          <label className="grid gap-2">
            <span className="font-sans text-[10px] font-bold uppercase tracking-[0.24em] text-gray-500 pl-2">Liczba gości *</span>
            <input
              name="guests"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              required
              value={formData.guests}
              onChange={handleChange}
              placeholder="Np. 100"
              className="rounded-xl border border-white/10 bg-[#1a1a1a] px-5 py-4 font-sans text-sm text-white placeholder-gray-600 focus:outline-none focus:border-white/30 focus:bg-[#222] transition-colors"
            />
          </label>

          <GlassSelect
            name="source"
            label={
              <span className="font-sans text-[10px] font-bold uppercase tracking-[0.24em] text-gray-400 pl-2">
                Skąd dowiedziałeś/aś się o naszej usłudze? *
              </span>
            }
            placeholder="Wybierz opcję..."
            value={formData.source || null}
            onValueChange={(next) => setFormData((prev) => ({ ...prev, source: next ?? '' }))}
            className="!w-full"
            options={[
              { value: 'Instagram', label: 'Instagram' },
              { value: 'Reklama na Instagramie', label: 'Reklama na Instagramie' },
              { value: 'TikTok', label: 'TikTok' },
              { value: 'Polecenie od znajomych', label: 'Polecenie od znajomych' },
              { value: 'Strona WWW', label: 'Strona WWW' },
              { value: 'Inne', label: 'Inne' },
            ]}
          />

          <label className="grid gap-2">
            <span className="font-sans text-[10px] font-bold uppercase tracking-[0.24em] text-gray-500 pl-2">Dodatkowe wiadomości i uwagi</span>
            <textarea
              name="notes"
              value={formData.notes}
              onChange={handleChange}
              rows={4}
              placeholder="Napiszcie, jaki klimat planujecie albo jak wygląda Wasz dzień."
              className="resize-none rounded-xl border border-white/10 bg-[#1a1a1a] px-5 py-4 font-sans text-sm text-white placeholder-gray-600 focus:outline-none focus:border-white/30 focus:bg-[#222] transition-colors"
            />
          </label>

          {status === 'error' && (
            <p className="font-sans text-sm text-[#FF0000] text-center" role="alert">{errorMessage}</p>
          )}

          <GlassButton
            type="submit"
            material="tinted"
            size="lg"
            disabled={status === 'loading'}
            className="mt-4 !h-auto w-full bg-white px-8 py-4 font-sans text-[10px] font-bold uppercase tracking-[0.22em] text-black sm:w-auto sm:justify-self-start"
          >
            {status === 'loading' ? (
              <span className="flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" />
                Odblokowuję ofertę...
              </span>
            ) : (
              'Pokaż ofertę'
            )}
          </GlassButton>
        </form>
      )}
    </>
  );
}
