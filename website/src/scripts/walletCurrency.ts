/**
 * The currency the wallet shows its balance in. US dollars are the default and the currency every price is kept in; another currency
 * is a display choice kept on this device, converted with daily reference rates (open.er-api.com: free, no key, about 160 currencies).
 * If the rates cannot be read, the balance stays in US dollars rather than showing a guess.
 */
export const CURRENCIES: ReadonlyArray<readonly [code: string, name: string]> = [
  ['USD', 'US dollar'],
  ['EUR', 'Euro'],
  ['GBP', 'British pound'],
  ['NGN', 'Nigerian naira'],
  ['GHS', 'Ghanaian cedi'],
  ['KES', 'Kenyan shilling'],
  ['ZAR', 'South African rand'],
  ['CAD', 'Canadian dollar'],
  ['AUD', 'Australian dollar'],
  ['INR', 'Indian rupee'],
  ['JPY', 'Japanese yen'],
  ['CNY', 'Chinese yuan'],
  ['AED', 'UAE dirham'],
  ['BRL', 'Brazilian real'],
  ['MXN', 'Mexican peso'],
];

const KEY = 'aretia:currency';
const RATES_KEY = 'aretia:fxRates';
const RATES_MS = 12 * 60 * 60_000;
export const CURRENCY_EVENT = 'aretia:currency';

const known = (c: string): boolean => CURRENCIES.some(([k]) => k === c);

export function currency(): string {
  try {
    const c = localStorage.getItem(KEY) ?? 'USD';
    return known(c) ? c : 'USD';
  } catch {
    return 'USD';
  }
}

const REGION_CURRENCY: Record<string, string> = { BR: 'BRL', CA: 'CAD', MX: 'MXN', GB: 'GBP', NG: 'NGN', GH: 'GHS', KE: 'KES', ZA: 'ZAR', AU: 'AUD', IN: 'INR', JP: 'JPY', CN: 'CNY', AE: 'AED', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', PT: 'EUR', IE: 'EUR', BE: 'EUR', AT: 'EUR', FI: 'EUR', GR: 'EUR' };
const ZONE_REGION: [RegExp, string][] = [
  [/^America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Manaus|Belem|Cuiaba|Campo_Grande|Maceio|Porto_Velho|Rio_Branco|Boa_Vista|Araguaina|Santarem|Noronha)$/, 'BR'],
  [/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Moncton|Montreal|Whitehorse|Yellowknife|Iqaluit)$/, 'CA'],
  [/^America\/(Mexico_City|Monterrey|Tijuana|Cancun|Merida|Chihuahua|Hermosillo)$/, 'MX'],
  [/^Africa\/Lagos$/, 'NG'],
  [/^Africa\/Accra$/, 'GH'],
  [/^Africa\/Nairobi$/, 'KE'],
  [/^Africa\/Johannesburg$/, 'ZA'],
  [/^Europe\/London$/, 'GB'],
];

/** The currency this device's time zone, then its language, points to; US dollars when neither says. Only a hint: it never changes the setting. */
export function guessCurrency(zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '', language = typeof navigator === 'undefined' ? '' : navigator.language): string {
  const region = ZONE_REGION.find(([re]) => re.test(zone))?.[1] ?? /-([A-Z]{2})\b/.exec(language)?.[1] ?? '';
  return REGION_CURRENCY[region] ?? 'USD';
}

export function setCurrency(c: string): void {
  if (!known(c)) return;
  try {
    if (c === 'USD') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, c);
  } catch {
    // not kept
  }
  window.dispatchEvent(new Event(CURRENCY_EVENT));
  void loadRates();
}

let rates: Record<string, number> | null = null;
let loading: Promise<void> | null = null;

/** Reads the rates (kept for 12 hours on this device); tells the page when fresh ones arrive. */
export function loadRates(): Promise<void> {
  if (rates) return Promise.resolve();
  try {
    const kept = JSON.parse(localStorage.getItem(RATES_KEY) ?? 'null') as { at: number; rates: Record<string, number> } | null;
    if (kept && Date.now() - kept.at < RATES_MS && kept.rates) {
      rates = kept.rates;
      return Promise.resolve();
    }
  } catch {
    // read afresh
  }
  loading ??= fetch('https://open.er-api.com/v6/latest/USD')
    .then((r) => (r.ok ? r.json() : null))
    .then((b: { result?: string; rates?: Record<string, number> } | null) => {
      if (b?.result !== 'success' || !b.rates) return;
      rates = b.rates;
      try {
        localStorage.setItem(RATES_KEY, JSON.stringify({ at: Date.now(), rates }));
      } catch {
        // not kept
      }
      window.dispatchEvent(new Event(CURRENCY_EVENT));
    })
    .catch(() => undefined)
    .finally(() => (loading = null));
  return loading;
}

/** A US dollar amount in the chosen currency, or null when it cannot be converted (no rate yet). Pure apart from the settings read. */
export function formatFiat(usd: number, c = currency(), r = rates): string | null {
  const rate = c === 'USD' ? 1 : r?.[c];
  if (!rate || !Number.isFinite(usd)) return null;
  const v = usd * rate;
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: c, currencyDisplay: c === 'USD' ? 'narrowSymbol' : 'symbol', maximumFractionDigits: v >= 1000 ? 0 : 2, minimumFractionDigits: v >= 1000 ? 0 : 2 }).format(v);
}

/** The number in a shown US dollar amount such as "$1,234.56" or "$1.2K". Pure. */
export function parseUsd(text: string): number | null {
  const m = /\$\s*([\d,]+(?:\.\d+)?)\s*([KMB])?/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ''));
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? '').toUpperCase() as 'K' | 'M' | 'B'] ?? 1;
  return Number.isFinite(n) ? n * mult : null;
}
