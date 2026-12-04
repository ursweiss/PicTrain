import { describe, it, expect } from "vitest";
import { landingMarkup, renderLanding } from "./landing.js";

describe("landingMarkup", () => {
  it("contains the Open button, the OR divider and the drag & drop hint", () => {
    const html = landingMarkup();
    expect(html).toContain("landing-open");
    expect(html).toContain("Open");
    expect(html).toContain("OR");
    expect(html).toContain("Drag &amp; Drop photo here.");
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

  it("throws when the root element is missing", () => {
    expect(() => renderLanding(null)).toThrow(/Missing #app/);
  });
});
