// The "get the guide by email" mailto button. No imports, so the email renderer can use it too.
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// The consent is in the subject: every mail program fills the subject from the button, while some
// (kosher mail, some phone apps) drop the prefilled body. Sending this subject is the consent.
export const GUIDE_MAIL_SUBJECT = 'בקשה לקבלת המדריך ועדכונים במייל';
// Buttons sent before the consent moved into the subject; still handled, consent taken from the body.
export const GUIDE_MAIL_SUBJECT_OLD = 'בקשה לקבלת המדריך לעמותה מנצחת';
// A short subject for a short link to pass around (forums, kosher mail): mailto:...?subject=madrich-<code>.
// Easy to type by hand too. The consent is the notice written next to the link.
export const GUIDE_MAIL_SHORT = 'madrich';
export const shortGuideMailto = (to: string, code?: string | null) => `mailto:${to}?subject=${GUIDE_MAIL_SHORT}${code ? `-${code}` : ''}`;
export const shortSubjectCode = (subject: string) => {
  const m = subject.trim().match(/^madrich(?:[-\s]+([a-z0-9][a-z0-9-]{1,29}))?\s*$/i);
  return m ? { code: (m[1] || '').toLowerCase() || null } : null;
};

// The short link as a friendly Hebrew link, for pasting into an email or a forum post. Pasted as a real
// link, the mail program keeps it clickable, so the whole subject (with the promotion code) goes out,
// not just the address.
export const GUIDE_LINK_LABEL = 'לקבלת המדריך במייל – לחצו כאן';
export const GUIDE_LINK_NOTICE = 'בשליחת המייל תקבלו את המדריך ותצטרפו לרשימת התפוצה. אפשר להסיר בכל עת.';
export const GUIDE_LINK_CONSENT = 'אני מבקש/ת את המדריך ומאשר/ת לקבל דיוור מיהושע כהן. ידוע לי שאפשר להסיר בכל עת.';
const shortSubject = (code?: string | null) => `${GUIDE_MAIL_SHORT}${code ? `-${code}` : ''}`;
export const shortGuideMailtoFull = (to: string, code?: string | null) =>
  `${shortGuideMailto(to, code)}&body=${encodeURIComponent(`${GUIDE_LINK_CONSENT}\r\n\r\nשמי: `)}`;

export function shortLinkHtml(to: string, code?: string | null) {
  const font = 'font-family:Arial,Helvetica,sans-serif;line-height:1.5;';
  return `<p dir="rtl" style="margin:0 0 6px;${font}font-size:16px;">למי שאין דפדפן: <a href="${esc(shortGuideMailtoFull(to, code))}" style="font-weight:700;color:#0A1E3C;">${GUIDE_LINK_LABEL}</a></p>` +
    `<p dir="rtl" style="margin:0 0 6px;${font}font-size:14px;">ייפתח מייל מוכן, רק לשלוח. אם הקישור לא נפתח: שלחו מייל אל ${esc(to)} עם הנושא <b dir="ltr">${shortSubject(code)}</b></p>` +
    `<p dir="rtl" style="margin:0;${font}font-size:13px;color:#64748b;">${GUIDE_LINK_NOTICE}</p>`;
}

// The same in plain text, for where the HTML can't be pasted.
export const shortLinkText = (to: string, code?: string | null) =>
  `למי שאין דפדפן: ${GUIDE_LINK_LABEL}\n${shortGuideMailto(to, code)}\nאם הקישור לא נפתח: שלחו מייל אל ${to} עם הנושא ${shortSubject(code)}\n${GUIDE_LINK_NOTICE}`;

// The words both share, for the Gmail search.
export const GUIDE_MAIL_SEARCH = 'בקשה לקבלת המדריך';
export const GUIDE_MAIL_CONSENT = 'ומאשר/ת קבלת עדכונים במייל. אפשר להסיר בכל עת.';
// Shown right under the button, so the person knows what sending means before they send.
export const GUIDE_MAIL_NOTICE = 'בשליחת המייל אני מאשר/ת לקבל את המדריך ועדכונים במייל. אפשר להסיר בכל עת.';
export const GUIDE_MAIL_LABEL = 'טופל – מדריך';
export const GUIDE_MAIL_BUTTON = 'אין לך דפדפן? קבל את המדריך במייל';

const mailBody = () => `שלום, אני מבקש/ת לקבל את המדריך לעמותה מנצחת ${GUIDE_MAIL_CONSENT}\r\n\r\nשמי: `;

export function guideMailto(to: string, code?: string | null) {
  const subject = code ? `${GUIDE_MAIL_SUBJECT} [${code}]` : GUIDE_MAIL_SUBJECT;
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(mailBody())}`;
}

// What a reader of the plain-text version (or a client that drops buttons) needs to do it by hand.
export function guideMailText(to: string, code?: string | null) {
  const subject = code ? `${GUIDE_MAIL_SUBJECT} [${code}]` : GUIDE_MAIL_SUBJECT;
  return `אין לך דפדפן? אפשר לקבל את המדריך במייל: שלחו מייל אל ${to} עם הנושא "${subject}", ותקבלו את המדריך בתשובה. בשליחת המייל עם הנושא הזה אתם מאשרים לקבל את המדריך ועדכונים במייל. אפשר להסיר בכל עת.`;
}

// A button that works in every mail program: a table cell with inline styles, no CSS classes or scripts.
export function guideMailButtonHtml(to: string, code?: string | null, opts: { bg?: string; color?: string; align?: 'right' | 'center' | 'left'; label?: string } = {}) {
  const bg = /^#[0-9a-f]{6}$/i.test(opts.bg || '') ? opts.bg! : '#0A1E3C';
  const fg = /^#[0-9a-f]{6}$/i.test(opts.color || '') ? opts.color! : '#5CE1E6';
  const align = opts.align || 'center';
  const href = esc(guideMailto(to, code));
  const label = esc(opts.label || GUIDE_MAIL_BUTTON);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${align}" dir="rtl" style="margin:0 auto;"><tr><td align="center" bgcolor="${bg}" style="border-radius:10px;background:${bg};">` +
    `<a href="${href}" style="display:block;padding:14px 26px;font-family:Arial,Helvetica,sans-serif;font-size:17px;font-weight:700;line-height:1.3;color:${fg};text-decoration:none;border-radius:10px;">${label}</a>` +
    `</td></tr></table>` +
    `<p dir="rtl" style="margin:8px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#64748b;text-align:${align};">לחיצה תפתח מייל מוכן. רק לשלוח, והמדריך יגיע אליך בתשובה.<br>${esc(GUIDE_MAIL_NOTICE)}</p>`;
}


// ── Asking for consent afterwards ───────────────────────────────────────────
// Someone who got the guide without agreeing to updates (wrote freely, or an old button) is asked
// in the guide email itself. A click opens a ready reply; just answering "מאשר" works as well.
export const CONSENT_REPLY_SUBJECT = 'אישור קבלת עדכונים במייל';
const consentReplyBody = () => 'אני מאשר/ת לקבל עדכונים במייל. אפשר להסיר בכל עת.';

export const consentMailto = (to: string) =>
  `mailto:${to}?subject=${encodeURIComponent(CONSENT_REPLY_SUBJECT)}&body=${encodeURIComponent(consentReplyBody())}`;

export function consentAskHtml(to: string) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl"><tr><td style="background:#F0FDFF;border:2px solid #5CE1E6;border-radius:14px;padding:20px 22px;font-family:Arial,Helvetica,sans-serif;text-align:center;">` +
    `<p style="margin:0 0 6px;font-size:19px;font-weight:700;color:#0A1E3C;">רוצה לקבל גם עדכונים וטיפים לעמותה?</p>` +
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#334155;">המדריך כבר אצלך. כדי לקבל ממני גם עדכונים במייל, צריך את האישור שלך:</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td align="center" bgcolor="#0A1E3C" style="border-radius:10px;background:#0A1E3C;">` +
    `<a href="${esc(consentMailto(to))}" style="display:block;padding:13px 26px;font-size:17px;font-weight:700;color:#5CE1E6;text-decoration:none;border-radius:10px;">כן, אני מאשר/ת לקבל עדכונים</a></td></tr></table>` +
    `<p style="margin:14px 0 0;font-size:14px;line-height:1.5;color:#334155;">או פשוט <b>השב/י למייל הזה במילה "מאשר"</b>. אפשר להסיר בכל עת.</p>` +
    `</td></tr></table>`;
}

export const consentAskText = (to: string) =>
  `רוצה לקבל גם עדכונים וטיפים לעמותה? השב/י למייל הזה במילה "מאשר", או שלח/י מייל אל ${to} עם הנושא "${CONSENT_REPLY_SUBJECT}". אפשר להסיר בכל עת.`;
