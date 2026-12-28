/* Loads in <head> so the saved theme is applied before first paint. */
(function () {
  "use strict";
  const KEY = "mosaic.theme";
  const root = document.documentElement;
  let theme = "dark";
  try { theme = localStorage.getItem(KEY) === "light" ? "light" : "dark"; } catch (error) { /* storage unavailable */ }

  function apply(next, announce) {
    theme = next;
    root.dataset.theme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", next === "light" ? "#f2f2f2" : "#101010");
    const button = document.getElementById("theme-toggle");
    if (button) {
      button.textContent = next === "light" ? "☾" : "☀";
      button.setAttribute("aria-label", next === "light" ? "Switch to dark mode" : "Switch to light mode");
      button.title = next === "light" ? "Switch to dark mode" : "Switch to light mode";
    }
    if (announce) document.dispatchEvent(new CustomEvent("mosaic-theme", { detail: next }));
  }

  apply(theme, false);
  window.MosaicTheme = {
    get: () => theme,
    set(next) { try { localStorage.setItem(KEY, next); } catch (error) { /* ignore */ } apply(next, true); },
    toggle() { this.set(theme === "dark" ? "light" : "dark"); }
  };
  document.addEventListener("DOMContentLoaded", () => {
    apply(theme, false);
    const button = document.getElementById("theme-toggle");
    if (button && !button.dataset.bound) {
      button.dataset.bound = "1";
      button.addEventListener("click", () => window.MosaicTheme.toggle());
    }
  });
})();
