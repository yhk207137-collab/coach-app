// Copying that works in more browsers. The modern clipboard API is tried first; where it is missing or
// refused (older phones, some in-app browsers), the text is selected on the page and copied the old way.

function copyBySelection(fill: (el: HTMLElement) => void) {
  const el = document.createElement('div');
  el.contentEditable = 'true';
  el.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;white-space:pre-wrap;';
  fill(el);
  document.body.appendChild(el);
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  sel?.removeAllRanges();
  el.remove();
  return ok;
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyBySelection((el) => { el.textContent = text; });
  }
}

// Copies a link as a real link (HTML), so pasted into an email or a forum it stays clickable.
export async function copyRich(html: string, text: string) {
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('no rich clipboard');
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
    })]);
    return true;
  } catch {
    // Selecting rendered HTML and copying it keeps the link clickable too.
    return copyBySelection((el) => { el.innerHTML = html; });
  }
}
