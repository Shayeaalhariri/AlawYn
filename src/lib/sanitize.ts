const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
const EASTERN_ARABIC_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

/**
 * Normalizes Arabic/Persian numerals to ASCII digits and strips all non-numeric characters.
 */
export function normalizeAsciiDigits(raw: string | undefined | null): string {
  if (!raw) return '';
  let normalized = String(raw).trim();
  for (let i = 0; i < 10; i++) {
    normalized = normalized
      .replaceAll(ARABIC_INDIC_DIGITS[i], String(i))
      .replaceAll(EASTERN_ARABIC_DIGITS[i], String(i));
  }
  return normalized.replace(/[^\d+]/g, '');
}

/**
 * Extracts clean digits formatted for Yemen/international telephony links.
 * Strips leading `00`, adds Yemen `967` prefix for standard local mobile (`7XXXXXXXX`) or Aden landline (`02XXXXXX`) numbers.
 */
export function sanitizePhoneDigits(phone: string | undefined | null): string {
  const cleaned = normalizeAsciiDigits(phone);
  if (!cleaned) return '';

  let digits = cleaned.replace(/^\+/, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  digits = digits.replace(/\D/g, '');

  if (!digits || digits.length < 6 || digits.length > 15) {
    return '';
  }

  // Local Yemen mobile numbers (9 digits starting with 7, 07, or 96707)
  if (digits.length === 9 && digits.startsWith('7')) {
    digits = `967${digits}`;
  } else if (digits.length === 10 && digits.startsWith('07')) {
    digits = `967${digits.slice(1)}`;
  } else if (digits.length === 13 && digits.startsWith('96707')) {
    digits = `967${digits.slice(4)}`;
  }

  if (/^0+$/.test(digits) || /^(967)?[0-9]0{6,}$/.test(digits)) {
    return '';
  }

  return digits;
}

/**
 * Builds a strict `tel:` URI containing only validated phone digits, or `'#'` when invalid.
 */
export function sanitizeTelHref(phone: string | undefined | null): string {
  const cleaned = normalizeAsciiDigits(phone);
  if (!cleaned) return '#';

  const hasLeadingPlus = cleaned.startsWith('+');
  let digits = cleaned.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (digits.length < 6 || digits.length > 15) {
    return '#';
  }

  if (hasLeadingPlus || cleaned.startsWith('00') || digits.startsWith('967')) {
    return `tel:+${digits}`;
  }

  return `tel:${digits}`;
}

/**
 * Builds a strict `https://wa.me/...` URI with encoded query text, or `'#'` when invalid.
 */
export function sanitizeWhatsAppHref(
  phone: string | undefined | null,
  prefillMessage?: string
): string {
  const digits = sanitizePhoneDigits(phone);
  if (!digits) return '#';

  const base = `https://wa.me/${digits}`;
  if (prefillMessage && prefillMessage.trim()) {
    return `${base}?text=${encodeURIComponent(prefillMessage.trim())}`;
  }
  return base;
}

/**
 * Ensures external URLs only use http(s) protocols and blocks `javascript:` / `data:` schemes.
 */
export function sanitizeExternalHttpUrl(url: string | undefined | null): string {
  if (!url) return '#';
  const trimmed = url.trim();
  if (!trimmed) return '#';
  try {
    const parsed = new URL(trimmed, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}
