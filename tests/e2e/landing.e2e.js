// E2E spec: landing screen path (embedded WebDriver, real window on the live
// desktop). The app is launched with NO CLI arguments, so it renders the
// landing screen.

describe("PicTrain landing screen (E2E)", () => {
  it("opens the window and renders the landing screen", async () => {
    const landing = await $(".landing");
    await landing.waitForExist({ timeout: 20000 });

    const openBtn = await $(".landing-open");
    await openBtn.waitForExist({ timeout: 10000 });
    expect(await openBtn.getText()).toBe("Open");

    const divider = await $(".landing-divider");
    await divider.waitForExist({ timeout: 10000 });

    const drop = await $(".landing-drop");
    await drop.waitForExist({ timeout: 10000 });
    expect(await drop.getText()).toContain("Drag & Drop photo here.");

    const folderBtn = await $(".landing-open-folder");
    await folderBtn.waitForExist({ timeout: 10000 });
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
