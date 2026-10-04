/**
 * The current theme's fonts for an offline page (D16.2): its serif, sans and
 * mono, Latin subset only, as `@font-face` rules with the WOFF2 files inlined.
 * Fonts that don't fit the budget are left out; the page then falls back to
 * system fonts for them.
 */
export async function themeFontCss(budget = 1_200_000): Promise<string> {
  const style = getComputedStyle(document.documentElement);
  const families = new Set(
    ["--font-serif", "--font-sans", "--font-mono"]
      .map((v) => firstFamily(style.getPropertyValue(v)))
      .filter(Boolean),
  );
  const rules: { css: string; url: string; italic: boolean }[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue; // not readable (another origin)
    }
    for (const r of Array.from(list)) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      const family = firstFamily(r.style.getPropertyValue("font-family"));
      if (!families.has(family) || !coversLatin(r.style.getPropertyValue("unicode-range")))
        continue;
      const src = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(r.style.getPropertyValue("src"))?.[1];
      if (!src || !/\.woff2(\?|#|$)/.test(src)) continue;
      rules.push({
        css: r.cssText,
        url: new URL(src, sheet.href ?? location.href).href,
        italic: /italic|oblique/.test(r.style.getPropertyValue("font-style")),
      });
    }
  }
  // upright styles first: they carry most of the text
  rules.sort((a, b) => Number(a.italic) - Number(b.italic));
  const out: string[] = [];
  let used = 0;
  for (const r of rules) {
    const data = await dataUrl(r.url).catch(() => null);
    if (!data || used + data.length > budget) continue;
    used += data.length;
    out.push(inlineFontRule(r.css, data));
  }
  return out.join("\n");
}

/**
 * The rule with its WOFF2 file inlined and every other source dropped: a
 * fallback such as `url(/assets/x.woff) format("woff")` would point outside
 * the file (and break the page's CSP).
 */
export function inlineFontRule(cssText: string, dataUrl: string): string {
  return cssText.replace(/src\s*:[^;}]*/, (src) => {
    const format = /url\([^)]*\)\s*(format\([^)]*\))?/.exec(src)?.[1] ?? 'format("woff2")';
    return `src: url(${dataUrl}) ${format}`;
  });
}

function firstFamily(value: string): string {
  return (value.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

/** Does a unicode-range include basic Latin letters? (No range means all of Unicode.) */
function coversLatin(range: string): boolean {
  if (!range.trim()) return true;
  return range.split(",").some((part) => {
    const m = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(part.trim());
    if (!m) return false;
    const lo = Number.parseInt(m[1]!.replace(/\?/g, "0"), 16);
    const hi = m[2] ? Number.parseInt(m[2], 16) : Number.parseInt(m[1]!.replace(/\?/g, "F"), 16);
    return lo <= 0x41 && hi >= 0x7a;
  });
}

async function dataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}`);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;,]*/, "data:font/woff2"));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
