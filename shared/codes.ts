/**
 * Compute EAN-13 check digit for a 12-digit numeric prefix.
 */
export function computeEan13CheckDigit(twelveDigits: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(twelveDigits[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Generate a valid 13-digit EAN-13 barcode (prefix 200-299 internal store / IMS range).
 */
export function generateEan13Barcode(): string {
  const prefix = '290'; // Internal / warehouse-issued EAN-13 range
  const body = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10)).join('');
  const twelve = prefix + body;
  return twelve + computeEan13CheckDigit(twelve);
}

/**
 * Generate a structured SKU like SKU-ELE-482910.
 */
export function generateSku(categoryName?: string | null): string {
  const cleanCat = (categoryName ?? 'GEN')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 3)
    .padEnd(3, 'X');
  const randomDigits = Math.floor(100000 + Math.random() * 900000);
  return `SKU-${cleanCat}-${randomDigits}`;
}
