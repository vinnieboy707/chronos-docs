/**
 * Standard field catalogue: what the vault can hold and how forms name it.
 *
 * Ported from the Rotation Engine's `docfill/fields.py`. Each entry has a
 * key, a human label, a `sensitive` flag (masked in previews, stricter
 * matching) and alias phrases the matcher compares with form field names and
 * tooltips. Some keys are *derived*: computed from stored ones (for example
 * `city_state_zip`) unless the user stores an override.
 *
 * Browser-safe: no Node APIs. Never logs values.
 */

/** Vault contents as plain text: vault key -> stored value. */
export type VaultData = Record<string, string>;

/** One catalogue entry. */
export interface FieldDef {
  readonly key: string;
  readonly label: string;
  readonly sensitive: boolean;
  readonly aliases: readonly string[];
  readonly derived: boolean;
}

function f(
  key: string,
  label: string,
  aliases: readonly string[],
  opts: { sensitive?: boolean; derived?: boolean } = {},
): FieldDef {
  return Object.freeze({
    key,
    label,
    sensitive: opts.sensitive ?? false,
    aliases: Object.freeze([...aliases]),
    derived: opts.derived ?? false,
  });
}

const DEFS: readonly FieldDef[] = [
  f("full_name", "Full name", [
    "name", "full name", "legal name", "full legal name", "applicant name", "printed name",
    "print name", "your name", "name of applicant", "insured name",
  ]),
  f("first_name", "First name", ["first name", "given name", "fname", "first"]),
  f("middle_name", "Middle name", ["middle name"]),
  f("middle_initial", "Middle initial", ["middle initial", "mi", "m i"]),
  f("last_name", "Last name", ["last name", "surname", "family name", "lname"]),
  f("date_of_birth", "Date of birth", ["date of birth", "dob", "birth date", "birthdate", "birthday"]),
  f("email", "Email", ["email", "email address"]),
  f("phone", "Phone", [
    "phone", "phone number", "telephone", "telephone number", "daytime phone",
    "daytime phone number", "home phone", "home phone number", "mobile", "mobile number",
    "cell phone",
  ]),
  f("street_address", "Street address", [
    "address", "street address", "street", "number and street", "mailing address",
    "address line 1", "home street address",
  ]),
  f("apt_unit", "Apt / unit", [
    "apt", "apartment", "unit", "suite", "apt number", "apartment number", "address line 2",
  ]),
  f("city", "City", ["city", "town", "city or town"]),
  f("state", "State", ["state"]),
  f("zip", "ZIP code", ["zip", "zip code", "postal code", "zipcode", "postcode"]),
  f("city_state_zip", "City, state, ZIP", [
    "city state zip", "city state zip code", "city town or post office state and zip code",
    "city state and zip code",
  ], { derived: true }),
  f("full_address", "Full address", [
    "full address", "home address", "residence address", "residential address", "current address",
  ], { derived: true }),
  f("business_name", "Business name", [
    "business name", "company name", "name of business", "trade name", "dba", "entity name",
    "legal business name",
  ]),
  f("business_address", "Business address", [
    "business address", "company address", "business street address",
  ]),
  f("ein", "Employer identification number", [
    "ein", "fein", "employer identification number", "federal tax id", "tax id",
    "federal employer identification number",
  ], { sensitive: true }),
  f("ssn", "Social security number", [
    "ssn", "social security number", "social security no", "ss number", "social security",
  ], { sensitive: true }),
  f("drivers_license", "Driver's license number", [
    "drivers license", "driver license", "drivers license number", "driver license number",
    "dl number",
  ], { sensitive: true }),
  f("employer", "Employer", ["employer", "employer name", "current employer", "name of employer"]),
  f("job_title", "Job title", ["job title", "occupation", "position", "job"]),
  f("annual_income", "Annual income", [
    "annual income", "yearly income", "gross income", "annual salary", "income", "salary",
  ]),
  f("vehicle_make_model", "Vehicle make and model", [
    "vehicle make model", "make and model", "vehicle make and model", "make model",
  ]),
  f("vehicle_year", "Vehicle year", ["vehicle year", "model year", "year of vehicle"]),
  f("vin_last4", "VIN (last 4)", ["vin last 4", "last 4 vin", "vin last four", "last four of vin"]),
  f("signature_date", "Signature date", [
    "date", "date signed", "signature date", "todays date", "today date",
  ], { derived: true }),
];

/** Catalogue keyed by vault key, in catalogue order. */
export const CATALOGUE: ReadonlyMap<string, FieldDef> = new Map(DEFS.map((d) => [d.key, d]));

/** Keys the catalogue marks sensitive (SSN, EIN, driver's license). */
export const SENSITIVE_KEYS: ReadonlySet<string> = new Set(
  DEFS.filter((d) => d.sensitive).map((d) => d.key),
);

/** Options for custom (non-catalogue) vault keys. */
export interface KeyInfo {
  /** Labels for custom vault keys (key -> label). */
  labels?: Readonly<Record<string, string>>;
  /** Custom vault keys the user marked sensitive. */
  sensitiveKeys?: Iterable<string>;
}

/** Catalogue entry for `key`, or undefined. */
export function getDef(key: string): FieldDef | undefined {
  return CATALOGUE.get(key);
}

function capitalize(text: string): string {
  // Python's str.capitalize(): first char upper, rest lower.
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

/** Label from the custom labels if given, else the catalogue, else the key. */
export function labelFor(key: string, info?: KeyInfo): string {
  const custom = info?.labels?.[key];
  if (custom) return custom;
  const d = CATALOGUE.get(key);
  return d ? d.label : capitalize(key.replace(/_/g, " "));
}

/** Sensitive if the catalogue says so or the user marked the custom key sensitive. */
export function isSensitive(key: string, info?: KeyInfo): boolean {
  const d = CATALOGUE.get(key);
  if (d?.sensitive) return true;
  if (!info?.sensitiveKeys) return false;
  for (const k of info.sensitiveKeys) if (k === key) return true;
  return false;
}

type Getter = (key: string) => string | undefined;

function join(parts: Array<string | undefined>, sep = " "): string {
  return parts
    .filter((p): p is string => !!p && p.trim() !== "")
    .map((p) => p.trim())
    .join(sep);
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** `MM/DD/YYYY` in the local time zone of the given date. */
export function formatSignatureDate(today: Date): string {
  return `${pad2(today.getMonth() + 1)}/${pad2(today.getDate())}/${today.getFullYear()}`;
}

function derive(key: string, get: Getter, today: Date): string | undefined {
  switch (key) {
    case "full_name": {
      const name = join([get("first_name"), get("middle_name") || get("middle_initial"), get("last_name")]);
      return name || undefined;
    }
    case "middle_initial": {
      const middle = get("middle_name");
      const trimmed = middle ? middle.trim() : "";
      if (!trimmed) return undefined;
      const first = Array.from(trimmed)[0] ?? "";
      return first.toUpperCase();
    }
    case "city_state_zip": {
      const city = get("city");
      const state = get("state");
      if (!(city && state)) return undefined;
      return join([`${city.trim()}, ${state.trim()}`, get("zip")]);
    }
    case "full_address": {
      const street = get("street_address");
      const csz = resolveWith(get, "city_state_zip", today);
      if (!(street && csz)) return undefined;
      return join([join([street, get("apt_unit")]), csz], ", ");
    }
    case "signature_date":
      return formatSignatureDate(today);
    default:
      return undefined;
  }
}

function resolveWith(get: Getter, key: string, today: Date): string | undefined {
  const stored = get(key);
  if (stored) return stored;
  return derive(key, get, today);
}

function getterFor(vault: VaultData): Getter {
  return (k) => (Object.prototype.hasOwnProperty.call(vault, k) ? vault[k] : undefined);
}

/** Stored value for `key` or, if absent/empty, the derived value (or undefined). */
export function resolve(vault: VaultData, key: string, today: Date = new Date()): string | undefined {
  return resolveWith(getterFor(vault), key, today);
}

/** Every catalogue or vault key that currently has a value, sorted. */
export function availableKeys(vault: VaultData, today: Date = new Date()): string[] {
  const keys = new Set<string>([...CATALOGUE.keys(), ...Object.keys(vault)]);
  return [...keys].filter((k) => !!resolve(vault, k, today)).sort();
}

/**
 * All values the vault can supply, including derived keys
 * (`full_name`, `middle_initial`, `city_state_zip`, `full_address`,
 * `signature_date` = `today` as MM/DD/YYYY unless stored).
 * Stored non-empty values always win over derived ones.
 */
export function resolveValues(vault: VaultData, today: Date): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of availableKeys(vault, today)) {
    const value = resolve(vault, key, today);
    if (value) out[key] = value;
  }
  return out;
}
