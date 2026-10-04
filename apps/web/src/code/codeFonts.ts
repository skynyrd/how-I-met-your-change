/**
 * A font face that arrives after a step's code is on screen re-lays out
 * every line of that code (on a 250-block step, one ~300 ms task). The
 * normal face loads with the page; highlighting adds italic (comments,
 * parameters) and bold (keywords, emphasized lines) only when the first
 * tokens land. So the code font's faces are asked for up front — at start
 * and whenever the theme changes — while the page is still small.
 */

let warmed = "";

export function warmCodeFaces() {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  const css = getComputedStyle(document.documentElement);
  const family = css.getPropertyValue("--font-mono").trim();
  const bold = css.getPropertyValue("--syn-bold").trim() || "600";
  const key = `${family}|${bold}`;
  if (!family || key === warmed) return;
  warmed = key;
  for (const face of ["400", "italic 400", bold, "600"])
    document.fonts.load(`${face} 1em ${family}`).catch(() => {});
}

let watching = false;

/** Warms the faces now and again after every theme change. */
export function keepCodeFacesWarm() {
  if (watching || typeof document === "undefined" || typeof MutationObserver === "undefined")
    return;
  watching = true;
  // after the theme stylesheet is in (main.tsx installs it right after the imports)
  setTimeout(warmCodeFaces, 0);
  new MutationObserver(warmCodeFaces).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
}
