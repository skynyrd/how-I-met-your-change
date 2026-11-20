import {
  type FontFaceInfo,
  firstFamily,
  fontFaceInfo,
  inlineFontRule,
  pickFontFaces,
} from "@himyc/schema";

export { inlineFontRule };

/**
 * The current theme's fonts as `@font-face` rules with the WOFF2 files inlined
 * (Latin subset only). Fonts over the budget are left out and fall back to
 * system fonts. `himyc export` does the same via @himyc/export houseFontCss.
 */
export async function themeFontCss(budget = 1_200_000): Promise<string> {
  const style = getComputedStyle(document.documentElement);
  const families = ["--font-serif", "--font-sans", "--font-mono"]
    .map((v) => firstFamily(style.getPropertyValue(v)))
    .filter(Boolean);
  const faces: FontFaceInfo[] = [];
  const base = new Map<string, string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue; // not readable (another origin)
    }
    for (const r of Array.from(list)) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      const face = fontFaceInfo(r.cssText);
      if (!face) continue;
      faces.push(face);
      base.set(face.cssText, sheet.href ?? location.href);
    }
  }
  const out: string[] = [];
  let used = 0;
  for (const face of pickFontFaces(faces, families)) {
    const url = new URL(face.woff2!, base.get(face.cssText)).href;
    const data = await dataUrl(url).catch(() => null);
    if (!data || used + data.length > budget) continue;
    used += data.length;
    out.push(inlineFontRule(face.cssText, data));
  }
  return out.join("\n");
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
