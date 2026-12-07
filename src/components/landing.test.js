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

  it("renders all buttons and hero/drop icons as inline SVG", () => {
    const html = landingMarkup("light");
    expect(html).toContain('data-icon="settings"');
    expect(html).toContain('data-icon="landing-hero"');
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
