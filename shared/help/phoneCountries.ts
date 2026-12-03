/**
 * Country picker for the phone field (Figma page 21, approved 2026-12-02):
 * flag + name + dial code for every country (libphonenumber), common ones
 * first, search by name or code, and a best guess of the visitor's country.
 */
import { getCountries, getCountryCallingCode, type CountryCode } from "libphonenumber-js";

export type PhoneCountry = { code: CountryCode; name: string; dial: string; flag: string };

/** Shown first in the list (most of our visitors). */
export const COMMON_COUNTRIES: CountryCode[] = ["US", "GB", "IN", "AE", "PK", "CA", "AU"];

/** 🇮🇳 from "IN". Pure. */
export function flagOf(code: string): string {
  return code
    .toUpperCase()
    .replace(/./g, c => String.fromCodePoint(127397 + c.charCodeAt(0)));
}

let cache: PhoneCountry[] | null = null;
export function allPhoneCountries(): PhoneCountry[] {
  if (cache) return cache;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    names = null;
  }
  cache = getCountries()
    .map(code => ({ code, name: names?.of(code) ?? code, dial: `+${getCountryCallingCode(code)}`, flag: flagOf(code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return cache;
}

/** Search by name ("ind"), dial code ("+91" / "91") or ISO code ("in"). Pure over the list. */
export function searchPhoneCountries(query: string, list = allPhoneCountries()): PhoneCountry[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  const digits = q.replace(/[^\d]/g, "");
  return list
    .filter(c => c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q || (digits && c.dial.slice(1).startsWith(digits)))
    .sort((a, b) => {
      const ap = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bp = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return ap - bp || a.name.localeCompare(b.name);
    });
}

const TZ_COUNTRY: Record<string, CountryCode> = {
  "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Asia/Karachi": "PK", "Asia/Dubai": "AE", "Asia/Dhaka": "BD",
  "Europe/London": "GB", "Australia/Sydney": "AU", "Australia/Melbourne": "AU", "America/Toronto": "CA", "America/Vancouver": "CA",
  "Asia/Riyadh": "SA", "Asia/Singapore": "SG", "Asia/Manila": "PH", "Asia/Jakarta": "ID", "Africa/Lagos": "NG", "Africa/Nairobi": "KE",
  "Europe/Berlin": "DE", "Europe/Paris": "FR", "Europe/Madrid": "ES", "Europe/Rome": "IT", "America/Sao_Paulo": "BR", "America/Mexico_City": "MX",
};

/**
 * Best guess of the visitor's country: time zone first (where they are),
 * then the browser language's region ("en-IN"), else US. Pure.
 */
export function guessPhoneCountry(timeZone: string | undefined, languages: readonly string[]): CountryCode {
  const valid = new Set<string>(getCountries());
  if (timeZone && TZ_COUNTRY[timeZone]) return TZ_COUNTRY[timeZone];
  if (timeZone?.startsWith("America/") && !languages.some(l => /-(CA|MX|BR|AR|CO|CL|PE)$/i.test(l))) return "US";
  for (const l of languages) {
    const region = l.split("-")[1]?.toUpperCase();
    if (region && valid.has(region)) return region as CountryCode;
  }
  return "US";
}

export function browserPhoneCountry(): CountryCode {
  try {
    return guessPhoneCountry(Intl.DateTimeFormat().resolvedOptions().timeZone, typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : []);
  } catch {
    return "US";
  }
}
