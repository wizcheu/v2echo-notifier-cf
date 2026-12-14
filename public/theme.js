// Paint the persisted theme before the app loads to avoid a flash.
// Mirrors the shadcn-admin ThemeProvider cookie and falls back to the OS.
try {
  var match = document.cookie.match(/(?:^|;\s*)vite-ui-theme=([^;]+)/);
  var mode = match ? decodeURIComponent(match[1]) : "system";
  var dark =
    mode === "dark" ||
    (mode !== "light" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  if (dark) document.documentElement.dataset.theme = "dark";
  if (document.head) {
    var iconHref = dark ? "/favicon-dark.png?v=3" : "/favicon-light.png?v=3";
    var icons = document.head.querySelectorAll(
      'link[rel="icon"], link[rel="alternate icon"], link[rel="shortcut icon"]'
    );
    for (var i = 0; i < icons.length; i++) icons[i].remove();
    var iconLink = document.createElement("link");
    iconLink.rel = "icon";
    iconLink.type = "image/png";
    iconLink.href = iconHref;
    iconLink.setAttribute("data-dynamic-favicon", "1");
    document.head.appendChild(iconLink);
  }
  var accentMatch = document.cookie.match(/(?:^|;\s*)vite-ui-accent=([^;]+)/);
  var accent = accentMatch ? decodeURIComponent(accentMatch[1]) : "neutral";
  if (accent && accent !== "neutral")
    document.documentElement.dataset.accent = accent;
} catch {
  // Default to the light theme when storage is unavailable.
}
