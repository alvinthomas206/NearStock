const checkoutCode = /^NSC1\.[a-f0-9]{48}$/;
const barcode = /^71\d{58}$/;

export function encodeCheckoutBarcode(code: string): string {
  if (!checkoutCode.test(code)) throw new Error('Invalid checkout code.');
  return '71' + BigInt('0x' + code.slice(5)).toString().padStart(58, '0');
}

export function normalizeCheckoutCode(value: string): string | null {
  const code = value.trim();
  if (checkoutCode.test(code)) return code;
  if (!barcode.test(code)) return null;
  const hex = BigInt(code.slice(2)).toString(16);
  return hex.length <= 48 ? 'NSC1.' + hex.padStart(48, '0') : null;
}
