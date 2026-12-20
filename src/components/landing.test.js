import { describe, it, expect } from "vitest";
import { landingMarkup, renderLanding } from "./landing.js";

describe("landingMarkup", () => {
  it("contains the Open files and Open folder buttons side by side, the OR divider and the drag & drop hint", () => {
    const html = landingMarkup();
    expect(html).toContain("landing-actions");
    expect(html).toContain("landing-open");
    expect(html).toContain("landing-open-folder");
    expect(html).toContain("Open files");
    expect(html).toContain("Open folder");
    expect(html).toContain("OR");
    expect(html).toContain("Drag &amp; Drop photos or folders here.");
  });

  it("gives both action buttons the same primary style", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    root.innerHTML = landingMarkup();
    const openBtn = root.querySelector(".landing-open");
    const folderBtn = root.querySelector(".landing-open-folder");
    expect(openBtn.textContent).toBe("Open files");
    expect(folderBtn.textContent).toBe("Open folder");
    // Both are buttons in the same actions row — same primary class group.
    expect(openBtn.parentElement.classList.contains("landing-actions")).toBe(true);
    expect(folderBtn.parentElement.classList.contains("landing-actions")).toBe(true);
  });

  it("puts both action buttons in one row, above the divider", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    root.innerHTML = landingMarkup();
    const actions = root.querySelector(".landing-actions");
    expect(actions).toBeTruthy();
    expect(actions.querySelector(".landing-open")).toBeTruthy();
    expect(actions.querySelector(".landing-open-folder")).toBeTruthy();
    // Both buttons live in the actions row, never next to the divider.
    expect(root.querySelector(".landing-divider").previousElementSibling).toBe(actions);
  });

  it("contains the landing icon", () => {
    expect(landingMarkup()).toContain("landing-icon");
  });
});

describe("landing hero variants", () => {
  it("renders exactly one dark and one light variant (CSS shows one per theme)", () => {
    const html = landingMarkup();
    const darkCount = (html.match(/data-icon="landing-hero-dark"/g) ?? []).length;
    const lightCount = (html.match(/data-icon="landing-hero-light"/g) ?? []).length;
    expect(darkCount).toBe(1);
    expect(lightCount).toBe(1);
  });

  it("is monochrome: no brand color, no pure white, exactly two grey fills per variant", () => {
    const html = landingMarkup();
    expect(html).not.toContain('data-icon="landing-hero"'); // no retired line-art hero
    expect(html).not.toContain("#D97706"); // no honey brand color anywhere
    expect(html).not.toContain("#FFFFFF"); // no pure white — greys only
    for (const name of ["landing-hero-dark", "landing-hero-light"]) {
      const variant = html.match(new RegExp(`data-icon="${name}"[\\s\\S]*?<\\/svg>`))?.[0] ?? "";
      expect(variant, name).toBeTruthy();
      // Exactly two distinct fill colors — the structural grey and the knockout.
      const fills = new Set([...variant.matchAll(/fill="(#[0-9A-Fa-f]{6})"/g)].map((m) => m[1].toUpperCase()));
      expect(fills.size, name).toBe(2);
      // No currentColor (like the app icon, fixed colors only).
      expect(variant).not.toContain("currentColor");
    }
  });

  it("keeps the original icon's composition: tilted photo + rail, no rounded tile", () => {
    const html = landingMarkup();
    // Same structure in both variants: a tilted photo and a rail with ties.
    expect(html).toContain('viewBox="0 0 1024 1024"');
    for (const name of ["landing-hero-dark", "landing-hero-light"]) {
      const variant = html.match(new RegExp(`data-icon="${name}"[\\s\\S]*?<\\/svg>`))?.[0] ?? "";
      expect(variant, name).toContain('transform="rotate(-8 512 440)"'); // tilted photo
      expect(variant, name).toContain('x="152" y="712" width="720" height="20"'); // rail bar
      expect(variant, name).toContain('y="744" width="24" height="34"'); // sleepers
      expect(variant, name).toContain('y="330" width="96" height="18"'); // motion dashes
      expect(variant, name).toContain('<path d="M242 556'); // mountain silhouette
      expect(variant, name).toContain('<circle cx="660" cy="280" r="28"'); // sun circle
      // No rounded square tile behind the photo — only the white part of the original.
      expect(variant, name).not.toContain('width="1024" height="1024" rx=');
      expect(variant, name).not.toContain('x="0" y="0"'); // no full-bleed rect at all
    }
  });
});

describe("renderLanding", () => {
  it("renders into the root element and wires the buttons", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    let openCalls = 0;
    let folderCalls = 0;
    let settingsCalls = 0;

    renderLanding(root, {
      onOpen: () => { openCalls += 1; },
      onOpenFolder: () => { folderCalls += 1; },
      onSettings: () => { settingsCalls += 1; },
    });

    root.querySelector(".landing-open").click();
    expect(openCalls).toBe(1);

    root.querySelector(".landing-open-folder").click();
    expect(folderCalls).toBe(1);

    root.querySelector(".landing-settings").click();
    expect(settingsCalls).toBe(1);
  });

  it("contains a settings button", () => {
    expect(landingMarkup()).toContain("landing-settings");
  });

  it("contains a fullscreen button that reflects the fullscreen state", () => {
    const normal = landingMarkup("system", false);
    expect(normal).toContain("landing-fullscreen");
    expect(normal).toContain('data-icon="fullscreen"');
    expect(normal).toContain('aria-pressed="false"');

    const full = landingMarkup("system", true);
    expect(full).toContain('data-icon="exit-fullscreen"');
    expect(full).toContain('aria-pressed="true"');
    expect(full).toContain("Exit fullscreen");
  });

  it("names the primary modifier in the button tooltips per platform (PT-38)", () => {
    // Default (no platform): the non-macOS naming — Ctrl.
    const plain = landingMarkup();
    expect(plain).toContain("Settings (Ctrl+,)");
    expect(plain).toContain("(F / Ctrl+F)");
    // macOS: Cmd.
    const mac = landingMarkup("system", false, "macos");
    expect(mac).toContain("Settings (Cmd+,)");
    expect(mac).toContain("(F / Cmd+F)");
    const macFull = landingMarkup("system", true, "macos");
    expect(macFull).toContain("Exit fullscreen (F / Cmd+F)");
  });

  it("wires the fullscreen button", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    let calls = 0;
    renderLanding(root, { onToggleFullscreen: () => { calls += 1; } });

    root.querySelector(".landing-fullscreen").click();
    expect(calls).toBe(1);
  });

  it("setFullscreen updates the fullscreen button", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    const landing = renderLanding(root, { fullscreen: false });
    const btn = root.querySelector(".landing-fullscreen");

    landing.setFullscreen(true);
    expect(btn.innerHTML).toContain('data-icon="exit-fullscreen"');
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.getAttribute("aria-label")).toBe("Exit fullscreen");

    landing.setFullscreen(false);
    expect(btn.innerHTML).toContain('data-icon="fullscreen"');
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.getAttribute("aria-label")).toBe("Toggle fullscreen");
  });

  it("setUpdateBadge toggles the update-available red dot (PT-5)", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    const landing = renderLanding(root, {});
    const btn = root.querySelector(".landing-settings");
    expect(btn.classList.contains("has-update")).toBe(false);

    landing.setUpdateBadge(true);
    expect(btn.classList.contains("has-update")).toBe(true);

    landing.setUpdateBadge(false);
    expect(btn.classList.contains("has-update")).toBe(false);
    // The badge is a CSS state class — the SVG icon itself never changes.
    expect(btn.innerHTML).toContain('data-icon="settings"');
  });

  it("renders all buttons and hero/drop icons as inline SVG", () => {
    const html = landingMarkup("light");
    expect(html).toContain('data-icon="settings"');
    expect(html).toContain('data-icon="landing-hero-dark"');
    expect(html).toContain('data-icon="landing-hero-light"');
    expect(html).toContain('data-icon="drop-hint"');
    expect(html).toContain('data-icon="light"');
  });

  it("contains a theme quick-cycle button with the current theme icon", () => {
    expect(landingMarkup()).toContain("landing-theme");
    expect(landingMarkup("light")).toContain('data-icon="light"');
    expect(landingMarkup("dark")).toContain('data-icon="dark"');
    expect(landingMarkup("system")).toContain('data-icon="system"');
  });

  it("labels the theme button with the current theme and the next one", () => {
    expect(landingMarkup("system")).toContain("Theme: System — click to switch to Light");
    expect(landingMarkup("light")).toContain("Theme: Light — click to switch to Dark");
  });

  it("wires the theme quick-cycle button", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    let themeCalls = 0;
    renderLanding(root, { onToggleTheme: () => { themeCalls += 1; } });

    root.querySelector(".landing-theme").click();
    expect(themeCalls).toBe(1);
  });

  it("setTheme updates the quick-cycle button", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    const landing = renderLanding(root, { theme: "system" });

    landing.setTheme("dark");
    const btn = root.querySelector(".landing-theme");
    expect(btn.innerHTML).toContain('data-icon="dark"');
    expect(btn.getAttribute("title")).toBe("Theme: Dark — click to switch to System");
    expect(btn.getAttribute("aria-label")).toBe("Theme: Dark — click to switch to System");
  });

  it("throws when the root element is missing", () => {
    expect(() => renderLanding(null)).toThrow(/Missing #app/);
  });
});
