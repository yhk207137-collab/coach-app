// Links that open the phone's own apps: WhatsApp, calling, email.
export function phoneDigits(phone: string | null | undefined) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`;
  return digits.length >= 11 ? digits : '';
}

export function waLink(phone: string | null | undefined, text = '') {
  const digits = phoneDigits(phone);
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return digits ? `https://wa.me/${digits}${q}` : `https://wa.me/${q}`;
}

export const telLink = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
