import { useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { MapPin } from 'lucide-react';
import { INDIA_LOCATIONS } from '../data/indiaLocations';
import type { LatLng } from '../types';

interface PlaceSearchInputProps {
  label: string;
  value: LatLng;
  onChange: (place: LatLng) => void;
  placeholder?: string;
}

export function PlaceSearchInput({
  label,
  value,
  onChange,
  placeholder = 'Search any city, station, or address in India',
}: PlaceSearchInputProps) {
  const placesLib = useMapsLibrary('places');
  const [query, setQuery] = useState(value.label);
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setQuery(value.label);
  }, [value.label]);

  useEffect(() => {
    const handleOutside = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!placesLib || !open || query.trim().length < 2) {
      setSuggestions([]);
      return;
    }

    let cancelled = false;
    const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
    if (!sessionTokenRef.current) {
      sessionTokenRef.current = new AutocompleteSessionToken();
    }

    const timer = setTimeout(() => {
      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: query,
        includedRegionCodes: ['in'],
        sessionToken: sessionTokenRef.current!,
      })
        .then((res: { suggestions: google.maps.places.AutocompleteSuggestion[] }) => {
          if (!cancelled) {
            setSuggestions(res.suggestions.slice(0, 6));
          }
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('QUOTA')) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          if (!cancelled) setSuggestions([]);
        });
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [placesLib, query, open]);

  const handleSelectPrediction = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location'] });
      const loc = place.location;
      if (loc) {
        const labelText = place.displayName || place.formattedAddress || suggestion.placePrediction.text.text;
        onChange({
          lat: loc.lat(),
          lng: loc.lng(),
          label: labelText,
        });
        setQuery(labelText);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('QUOTA')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
    } finally {
      sessionTokenRef.current = null;
      setSuggestions([]);
      setOpen(false);
    }
  };

  const q = query.trim().toLowerCase();
  const filteredIndiaLocations = INDIA_LOCATIONS.filter(
    (loc) =>
      !q ||
      loc.label.toLowerCase().includes(q) ||
      loc.city.toLowerCase().includes(q) ||
      loc.state.toLowerCase().includes(q)
  ).slice(0, 7);

  return (
    <div ref={containerRef} className="relative">
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      <div className="relative flex items-center">
        <MapPin className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
        <input
          type="text"
          value={query}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition-colors focus:border-[#0F2A5F]"
        />
      </div>

      {open && (suggestions.length > 0 || filteredIndiaLocations.length > 0) && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {suggestions.map((s, idx) => (
            <button
              key={`gmp-${idx}`}
              type="button"
              onClick={() => void handleSelectPrediction(s)}
              className="flex w-full items-center gap-2 border-b border-slate-100 px-3 py-2.5 text-left text-xs text-slate-800 hover:bg-slate-50 last:border-b-0"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#0F2A5F]" />
              <span className="truncate">{s.placePrediction?.text.text}</span>
            </button>
          ))}
          {suggestions.length === 0 &&
            filteredIndiaLocations.map((loc) => (
              <button
                key={`${loc.state}-${loc.label}`}
                type="button"
                onClick={() => {
                  onChange({ lat: loc.lat, lng: loc.lng, label: loc.label });
                  setQuery(loc.label);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5 text-left text-xs text-slate-800 hover:bg-slate-50 last:border-b-0"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span className="truncate">{loc.label}</span>
                </span>
                <span className="shrink-0 text-[11px] text-slate-400">{loc.state}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
