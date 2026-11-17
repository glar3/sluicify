// Sets the theme before first paint (no flash). Preference: light | dark | system.
// A separate file, not inline in index.html: the server's CSP only allows scripts from our own origin.
(function () {
  var pref = "system";
  try { pref = localStorage.getItem("sluicify-theme") || "system"; } catch {}
  var dark = pref === "dark" || (pref !== "light" && !window.matchMedia("(prefers-color-scheme: light)").matches);
  var root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", dark ? "#070b0c" : "#f5f7f8");
})();
