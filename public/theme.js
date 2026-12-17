// Paint the persisted appearance & iOS-aligned theme preset before first paint.
// Mirrors ThemeProvider + AccentProvider cookies and updates favicon without FOUC.
try {
  var validPresets = {
    violet: 1,
    ocean: 1,
    forest: 1,
    paper: 1,
    graphite: 1,
    scarlet: 1,
    tangerine: 1,
    lime: 1,
    jade: 1,
    cyan: 1,
    indigo: 1,
    iris: 1,
    sakura: 1,
    cocoa: 1,
    slate: 1,
  };
  var legacyMap = {
    neutral: "violet",
    blue: "ocean",
    green: "forest",
    rose: "sakura",
    orange: "tangerine",
  };
  var themeMatch = document.cookie.match(/(?:^|;\s*)vite-ui-theme=([^;]+)/);
  var mode = themeMatch ? decodeURIComponent(themeMatch[1]) : "system";
  var dark =
    mode === "dark" ||
    (mode !== "light" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  var root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(dark ? "dark" : "light");

  var accentMatch = document.cookie.match(/(?:^|;\s*)vite-ui-accent=([^;]+)/);
  var rawAccent = accentMatch
    ? decodeURIComponent(accentMatch[1]).trim().toLowerCase()
    : "violet";
  var accent = validPresets[rawAccent]
    ? rawAccent
    : legacyMap[rawAccent] || "violet";
  root.dataset.accent = accent;

  if (document.head) {
    var iconHref =
      "/icons/themes/" + accent + "-" + (dark ? "dark" : "light") + ".png?v=4";
    var icons = document.head.querySelectorAll(
      'link[rel="icon"], link[rel="alternate icon"], link[rel="shortcut icon"]'
    );
    for (var i = 0; i < icons.length; i++) icons[i].remove();
    var iconLink = document.createElement("link");
    iconLink.rel = "icon";
    iconLink.type = "image/png";
    iconLink.sizes = "128x128";
    iconLink.href = iconHref;
    iconLink.setAttribute("data-dynamic-favicon", "1");
    document.head.appendChild(iconLink);

    var touch = document.head.querySelector('link[rel="apple-touch-icon"]');
    if (touch) touch.setAttribute("href", iconHref);

    var metas = document.head.querySelectorAll('meta[name="theme-color"]');
    if (metas.length > 0) {
      metas[0].removeAttribute("media");
      metas[0].setAttribute("content", dark ? "#0f1519" : "#ffffff");
      for (var j = 1; j < metas.length; j++) metas[j].remove();
    }
  }
} catch {
  // Default to the light BrandViolet theme when storage is unavailable.
}
