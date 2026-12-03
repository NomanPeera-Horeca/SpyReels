/**
 * Phone typing and checks for the help chat's "Talk to a person" form
 * (Figma page 21). Shared by the app and the public site. Pure.
 */
import { AsYouType, getCountryCallingCode, parsePhoneNumberFromString, validatePhoneNumberLength, type CountryCode } from "libphonenumber-js";
import { allPhoneCountries } from "./phoneCountries";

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

