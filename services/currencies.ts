// Countries and currencies offered in Settings. Choosing one sets AppSettings.currencyEn (ISO 4217 code) and
// AppSettings.currencyAr (short Arabic label); every screen, receipt and report already reads those two fields,
// so the whole system follows the choice. Pure data + lookups (unit tested in currencies.test.ts).

export interface CurrencyInfo {
  /** ISO 4217 code, stored in settings.currencyEn */
  code: string;
  /** short Arabic label / symbol, stored in settings.currencyAr */
  symbolAr: string;
  nameAr: string;
  nameEn: string;
}

export interface CountryInfo {
  /** ISO 3166-1 alpha-2, stored in settings.countryCode */
  code: string;
  nameAr: string;
  nameEn: string;
  currency: string;
}

const c = (code: string, symbolAr: string, nameAr: string, nameEn: string): CurrencyInfo => ({ code, symbolAr, nameAr, nameEn });

export const CURRENCIES: readonly CurrencyInfo[] = [
  c('SAR', 'ر.س', 'ريال سعودي', 'Saudi Riyal'),
  c('AED', 'د.إ', 'درهم إماراتي', 'UAE Dirham'),
  c('KWD', 'د.ك', 'دينار كويتي', 'Kuwaiti Dinar'),
  c('QAR', 'ر.ق', 'ريال قطري', 'Qatari Riyal'),
  c('BHD', 'د.ب', 'دينار بحريني', 'Bahraini Dinar'),
  c('OMR', 'ر.ع', 'ريال عماني', 'Omani Rial'),
  c('EGP', 'ج.م', 'جنيه مصري', 'Egyptian Pound'),
  c('JOD', 'د.أ', 'دينار أردني', 'Jordanian Dinar'),
  c('LBP', 'ل.ل', 'ليرة لبنانية', 'Lebanese Pound'),
  c('SYP', 'ل.س', 'ليرة سورية', 'Syrian Pound'),
  c('IQD', 'د.ع', 'دينار عراقي', 'Iraqi Dinar'),
  c('YER', 'ر.ي', 'ريال يمني', 'Yemeni Rial'),
  c('LYD', 'د.ل', 'دينار ليبي', 'Libyan Dinar'),
  c('TND', 'د.ت', 'دينار تونسي', 'Tunisian Dinar'),
  c('DZD', 'د.ج', 'دينار جزائري', 'Algerian Dinar'),
  c('MAD', 'د.م', 'درهم مغربي', 'Moroccan Dirham'),
  c('SDG', 'ج.س', 'جنيه سوداني', 'Sudanese Pound'),
  c('MRU', 'أ.م', 'أوقية موريتانية', 'Mauritanian Ouguiya'),
  c('SOS', 'ش.ص', 'شلن صومالي', 'Somali Shilling'),
  c('DJF', 'ف.ج', 'فرنك جيبوتي', 'Djiboutian Franc'),
  c('KMF', 'ف.ق', 'فرنك قمري', 'Comorian Franc'),
  c('ILS', 'ش.ج', 'شيكل إسرائيلي', 'Israeli Shekel'),
  c('USD', '$', 'دولار أمريكي', 'US Dollar'),
  c('EUR', '€', 'يورو', 'Euro'),
  c('GBP', '£', 'جنيه إسترليني', 'British Pound'),
  c('TRY', 'ل.ت', 'ليرة تركية', 'Turkish Lira'),
  c('IRR', 'ر.إ', 'ريال إيراني', 'Iranian Rial'),
  c('PKR', 'ر.ب', 'روبية باكستانية', 'Pakistani Rupee'),
  c('INR', '₹', 'روبية هندية', 'Indian Rupee'),
  c('BDT', '৳', 'تاكا بنغلاديشية', 'Bangladeshi Taka'),
  c('CNY', '¥', 'يوان صيني', 'Chinese Yuan'),
  c('JPY', '¥', 'ين ياباني', 'Japanese Yen'),
  c('CHF', 'ف.س', 'فرنك سويسري', 'Swiss Franc'),
  c('CAD', 'CA$', 'دولار كندي', 'Canadian Dollar'),
  c('AUD', 'A$', 'دولار أسترالي', 'Australian Dollar'),
  c('MYR', 'ر.م', 'رينغيت ماليزي', 'Malaysian Ringgit'),
  c('IDR', 'Rp', 'روبية إندونيسية', 'Indonesian Rupiah'),
  c('ZAR', 'R', 'راند جنوب أفريقي', 'South African Rand'),
  c('NGN', '₦', 'نايرا نيجيرية', 'Nigerian Naira'),
  c('RUB', '₽', 'روبل روسي', 'Russian Ruble'),
];

const k = (code: string, nameAr: string, nameEn: string, currency: string): CountryInfo => ({ code, nameAr, nameEn, currency });

export const COUNTRIES: readonly CountryInfo[] = [
  k('SA', 'المملكة العربية السعودية', 'Saudi Arabia', 'SAR'),
  k('AE', 'الإمارات العربية المتحدة', 'United Arab Emirates', 'AED'),
  k('KW', 'الكويت', 'Kuwait', 'KWD'),
  k('QA', 'قطر', 'Qatar', 'QAR'),
  k('BH', 'البحرين', 'Bahrain', 'BHD'),
  k('OM', 'سلطنة عمان', 'Oman', 'OMR'),
  k('EG', 'مصر', 'Egypt', 'EGP'),
  k('JO', 'الأردن', 'Jordan', 'JOD'),
  k('LB', 'لبنان', 'Lebanon', 'LBP'),
  k('SY', 'سوريا', 'Syria', 'SYP'),
  k('IQ', 'العراق', 'Iraq', 'IQD'),
  k('YE', 'اليمن', 'Yemen', 'YER'),
  k('PS', 'فلسطين', 'Palestine', 'ILS'),
  k('LY', 'ليبيا', 'Libya', 'LYD'),
  k('TN', 'تونس', 'Tunisia', 'TND'),
  k('DZ', 'الجزائر', 'Algeria', 'DZD'),
  k('MA', 'المغرب', 'Morocco', 'MAD'),
  k('SD', 'السودان', 'Sudan', 'SDG'),
  k('MR', 'موريتانيا', 'Mauritania', 'MRU'),
  k('SO', 'الصومال', 'Somalia', 'SOS'),
  k('DJ', 'جيبوتي', 'Djibouti', 'DJF'),
  k('KM', 'جزر القمر', 'Comoros', 'KMF'),
  k('TR', 'تركيا', 'Türkiye', 'TRY'),
  k('IR', 'إيران', 'Iran', 'IRR'),
  k('PK', 'باكستان', 'Pakistan', 'PKR'),
  k('IN', 'الهند', 'India', 'INR'),
  k('BD', 'بنغلاديش', 'Bangladesh', 'BDT'),
  k('CN', 'الصين', 'China', 'CNY'),
  k('JP', 'اليابان', 'Japan', 'JPY'),
  k('MY', 'ماليزيا', 'Malaysia', 'MYR'),
  k('ID', 'إندونيسيا', 'Indonesia', 'IDR'),
  k('ZA', 'جنوب أفريقيا', 'South Africa', 'ZAR'),
  k('NG', 'نيجيريا', 'Nigeria', 'NGN'),
  k('RU', 'روسيا', 'Russia', 'RUB'),
  k('US', 'الولايات المتحدة', 'United States', 'USD'),
  k('CA', 'كندا', 'Canada', 'CAD'),
  k('AU', 'أستراليا', 'Australia', 'AUD'),
  k('GB', 'المملكة المتحدة', 'United Kingdom', 'GBP'),
  k('CH', 'سويسرا', 'Switzerland', 'CHF'),
  k('DE', 'ألمانيا', 'Germany', 'EUR'),
  k('FR', 'فرنسا', 'France', 'EUR'),
  k('IT', 'إيطاليا', 'Italy', 'EUR'),
  k('ES', 'إسبانيا', 'Spain', 'EUR'),
  k('NL', 'هولندا', 'Netherlands', 'EUR'),
  k('BE', 'بلجيكا', 'Belgium', 'EUR'),
  k('GR', 'اليونان', 'Greece', 'EUR'),
];

export const DEFAULT_COUNTRY_CODE = 'SA';

export const findCurrency = (code?: string | null): CurrencyInfo | undefined =>
  CURRENCIES.find((x) => x.code === (code ?? '').toUpperCase());

export const findCountry = (code?: string | null): CountryInfo | undefined =>
  COUNTRIES.find((x) => x.code === (code ?? '').toUpperCase());

/** The currency fields to store in settings for a currency code (undefined when the code is unknown). */
export function currencyFields(code: string): { currencyEn: string; currencyAr: string } | undefined {
  const cur = findCurrency(code);
  return cur ? { currencyEn: cur.code, currencyAr: cur.symbolAr } : undefined;
}

/** Settings patch for choosing a country: its code plus its currency. Unknown country ⇒ undefined. */
export function applyCountry(countryCode: string): { countryCode: string; currencyEn: string; currencyAr: string } | undefined {
  const country = findCountry(countryCode);
  const fields = country && currencyFields(country.currency);
  return country && fields ? { countryCode: country.code, ...fields } : undefined;
}

/**
 * Country shown as selected: the stored one when it still matches the stored currency, otherwise the first country
 * using that currency (settings saved before countryCode existed), otherwise none.
 */
export function selectedCountryCode(s: { countryCode?: string; currencyEn?: string }): string {
  const stored = findCountry(s.countryCode);
  if (stored && stored.currency === (s.currencyEn ?? '').toUpperCase()) return stored.code;
  return COUNTRIES.find((x) => x.currency === (s.currencyEn ?? '').toUpperCase())?.code ?? '';
}

/** Settings patch for choosing a currency by itself: keeps the country when it already uses it, else picks the first that does. */
export function applyCurrency(code: string, currentCountryCode?: string): { countryCode: string; currencyEn: string; currencyAr: string } | undefined {
  const fields = currencyFields(code);
  if (!fields) return undefined;
  const keep = findCountry(currentCountryCode);
  const country = keep && keep.currency === fields.currencyEn ? keep : COUNTRIES.find((x) => x.currency === fields.currencyEn);
  return { countryCode: country?.code ?? '', ...fields };
}
