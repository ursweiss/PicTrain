// E2E spec: landing screen path (embedded WebDriver, real window on the live
// desktop). The app is launched with NO CLI arguments, so it renders the
// landing screen.

describe("PicTrain landing screen (E2E)", () => {
  it("opens the window and renders the landing screen", async () => {
    const landing = await $(".landing");
    await landing.waitForExist({ timeout: 20000 });

    const openBtn = await $(".landing-open");
    await openBtn.waitForExist({ timeout: 10000 });
    expect(await openBtn.getText()).toBe("Open files");

    const divider = await $(".landing-divider");
    await divider.waitForExist({ timeout: 10000 });

    const drop = await $(".landing-drop");
    await drop.waitForExist({ timeout: 10000 });
    expect(await drop.getText()).toContain("Drag & Drop photos or folders here.");

    const folderBtn = await $(".landing-open-folder");
    await folderBtn.waitForExist({ timeout: 10000 });
    expect(await folderBtn.getText()).toBe("Open folder");

    // Both buttons sit side by side in the actions row, above the divider.
    const actions = await browser.execute(() => {
      const row = document.querySelector(".landing-actions");
      if (!row) return null;
      return {
        hasOpen: Boolean(row.querySelector(".landing-open")),
        hasFolder: Boolean(row.querySelector(".landing-open-folder")),
        aboveDivider: row.nextElementSibling?.classList.contains("landing-divider") ?? false,
      };
    });
    expect(actions?.hasOpen).toBe(true);
    expect(actions?.hasFolder).toBe(true);
    expect(actions?.aboveDivider).toBe(true);
  });

  it("shows no update badge on the landing settings button", async () => {
    // PT-5: the E2E binary is a build-tree release (not a real installation) —
    // the backend detection marks it package-managed, so no update is ever
    // offered and the badge must stay away.
    const badge = await browser.execute(() => Boolean(document.querySelector(".landing-settings.has-update")));
    expect(badge).toBe(false);
  });

  it("renders the fullscreen button with a state-reflecting icon", async () => {
    // The toggle itself is unit-tested — the E2E asserts the button renders
    // with the right icon/aria state for the current window state (and
    // deliberately does NOT toggle the real window's fullscreen).
    const btn = await $(".landing-fullscreen");
    await btn.waitForExist({ timeout: 10000 });

    const state = await browser.execute(() => {
      const el = document.querySelector(".landing-fullscreen");
      if (!el) return null;
      return {
        pressed: el.getAttribute("aria-pressed"),
        icon: el.innerHTML.match(/data-icon="([^"]+)"/)?.[1] ?? null,
      };
    });
    expect(state?.pressed === "true" || state?.pressed === "false").toBe(true);
    expect(state?.icon === "fullscreen" || state?.icon === "exit-fullscreen").toBe(true);
    // The icon matches the pressed state.
    expect(state?.pressed === "true").toBe(state?.icon === "exit-fullscreen");
  });

  it("applies a resolved theme to the document root", async () => {
    const theme = await browser.execute(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(["light", "dark"]).toContain(theme);
  });

  it("applies the highlight color as a CSS variable", async () => {
    const highlight = await browser.execute(() =>
      document.documentElement.style.getPropertyValue("--highlight"),
    );
    expect(highlight.trim()).not.toBe("");
  });
});
