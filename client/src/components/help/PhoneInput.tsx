/**
 * Phone field with country picker (Figma page 21, "Phone country" 1–4).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AsYouType, getCountryCallingCode, parsePhoneNumberFromString, validatePhoneNumberLength, type CountryCode } from "libphonenumber-js";
import { COMMON_COUNTRIES, allPhoneCountries, flagOf, searchPhoneCountries } from "./phoneCountries";

export type PhoneValue = { country: CountryCode; text: string };

/** Pasted "+44 7911…" → that country and the national part. Pure. */
export function applyPhoneTyping(prev: PhoneValue, typed: string): { value: PhoneValue; switched: boolean } {
  const t = typed.trimStart();
  if (t.startsWith("+")) {
    const parsed = parsePhoneNumberFromString(t);
    if (parsed) {
      // Same dial code as the picked country (e.g. +44 for UK vs Guernsey): keep the pick.
      const country = getCountryCallingCode(prev.country) === parsed.countryCallingCode ? prev.country : parsed.country;
      if (country) {
        const national = new AsYouType(country).input(parsed.nationalNumber);
        return { value: { country, text: national }, switched: country !== prev.country };
      }
    }
    return { value: { ...prev, text: t }, switched: false };
  }
  return { value: { ...prev, text: new AsYouType(prev.country).input(t) }, switched: false };
}

/** A friendly problem with the number for this country, or null. Pure. */
export function phoneProblem(value: PhoneValue): string | null {
  const digits = value.text.replace(/\D/g, "");
  if (!digits) return null;
  const name = allPhoneCountries().find(c => c.code === value.country)?.name ?? "this country";
  const len = validatePhoneNumberLength(value.text, value.country);
  if (len === "TOO_SHORT") return `That's too short for a number in ${name}.`;
  if (len === "TOO_LONG") return `That's too long for a number in ${name}.`;
  const parsed = parsePhoneNumberFromString(value.text, value.country);
  if (!parsed || !parsed.isValid()) return `That doesn't look like a number in ${name}. Check the country and the number.`;
  return null;
}

export function PhoneInput(props: {
  value: PhoneValue;
  onChange: (v: PhoneValue) => void;
  error?: string | null;
  autoNote?: string | null;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState<string | null>(props.autoNote ?? null);
  const boxRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const current = allPhoneCountries().find(c => c.code === props.value.country);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const results = useMemo(() => searchPhoneCountries(query), [query]);
  const common = useMemo(() => allPhoneCountries().filter(c => COMMON_COUNTRIES.includes(c.code)), []);

  const pick = (code: CountryCode) => {
    props.onChange({ country: code, text: props.value.text ? new AsYouType(code).input(props.value.text.replace(/\D/g, "")) : "" });
    setNote(null);
    setOpen(false);
    setQuery("");
  };

  return (
    <div className="relative" ref={boxRef}>
      <div className="flex gap-1.5">
        <button
          type="button"
          aria-label={`Country: ${current?.name ?? props.value.country} ${current?.dial ?? ""}. Change country`}
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
          className={`flex shrink-0 items-center gap-1.5 rounded-[10px] border bg-background px-2.5 text-[13px] font-medium text-foreground ${open ? "border-primary ring-1 ring-primary" : "border-border"}`}
        >
          <span aria-hidden className="text-base leading-none">{flagOf(props.value.country)}</span>
          <span>{current?.dial}</span>
          <span aria-hidden className="text-[10px] text-muted-foreground">▾</span>
        </button>
        <input
          id={props.id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="Your number"
          value={props.value.text}
          onChange={e => {
            const { value, switched } = applyPhoneTyping(props.value, e.target.value);
            props.onChange(value);
            if (switched) setNote(`Country changed to ${allPhoneCountries().find(c => c.code === value.country)?.name ?? value.country} to match your number.`);
          }}
          aria-invalid={Boolean(props.error)}
          className={`min-w-0 flex-1 rounded-[10px] border bg-background px-3 py-2 text-[13px] text-foreground outline-none focus:border-primary ${props.error ? "border-destructive" : "border-border"}`}
        />
      </div>
      {props.error ? (
        <p className="mt-1 text-[12px] font-medium text-destructive">{props.error}</p>
      ) : note ? (
        <p className="mt-1 text-[11px] text-muted-foreground">{note}</p>
      ) : null}
      {open ? (
        <div className="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-popover py-1.5 shadow-lg" role="listbox">
          <div className="px-2.5 pb-1.5">
            <input
              ref={searchRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search country or code"
              aria-label="Search country or code"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-[13px] outline-none focus:border-primary"
            />
          </div>
          {!query ? <p className="px-3 pb-0.5 pt-1 text-[11px] font-semibold text-muted-foreground">Common</p> : null}
          {(query ? results : [...common, ...allPhoneCountries().filter(c => !COMMON_COUNTRIES.includes(c.code))]).map((c, i) => (
            <div key={`${c.code}-${i}`}>
              {!query && i === common.length ? <p className="px-3 pb-0.5 pt-2 text-[11px] font-semibold text-muted-foreground">All countries</p> : null}
              <button
                type="button"
                role="option"
                aria-selected={c.code === props.value.country}
                onClick={() => pick(c.code)}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-muted ${c.code === props.value.country ? "bg-primary/[0.08] font-semibold" : ""}`}
              >
                <span aria-hidden>{c.flag}</span>
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="text-[12px] text-muted-foreground">{c.dial}</span>
                {c.code === props.value.country ? <span className="text-[12px] text-primary">✓</span> : null}
              </button>
            </div>
          ))}
          {query && results.length === 0 ? <p className="px-3 py-2 text-[12px] text-muted-foreground">No country matches “{query}”.</p> : null}
        </div>
      ) : null}
    </div>
  );
}
