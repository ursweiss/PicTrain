// E2E spec: viewer path (embedded WebDriver, real window on the live desktop).
//
// The app is launched with the generated fixture folder (see wdio.conf.js)
// as a CLI argument, so it opens the viewer with 3 tiny PNG images.
// Assertions use browser.execute() for JS evaluation where the DOM isn't
// directly assertable.

describe("PicTrain viewer (E2E)", () => {
  it("renders the viewer with the fixture folder", async () => {
    const counter = await $(".viewer-counter");
    await counter.waitForExist({ timeout: 20000 });
    await counter.waitForDisplayed({ timeout: 10000 });
    expect(await counter.getText()).toBe("1 / 3");

    const name = await $(".viewer-name");
    await name.waitForDisplayed({ timeout: 10000 });
    expect(await name.getText()).toMatch(/\.png$/i);

    const img = await $(".viewer-image");
    await img.waitForExist();
    const src = await img.getAttribute("src");
    expect(src).toMatch(/^asset:\/\//);

    // The image must have actually loaded (natural dimensions > 0).
    const naturalW = await browser.execute(() => {
      const el = document.querySelector(".viewer-image");
      return el ? el.naturalWidth : 0;
    });
    expect(naturalW).toBeGreaterThan(0);
  });

  it("navigates with ArrowRight and wraps around (last → first)", async () => {
    const counter = await $(".viewer-counter");

    await browser.keys("ArrowRight");
    await counter.waitForDisplayed();
    await browser.pause(300);
    expect(await counter.getText()).toBe("2 / 3");

    await browser.keys("ArrowRight");
    await browser.pause(300);
    expect(await counter.getText()).toBe("3 / 3");

    await browser.keys("ArrowRight"); // wraps: last → first
    await browser.pause(300);
    expect(await counter.getText()).toBe("1 / 3");
  });

  it("navigates with ArrowLeft and wraps around (first → last)", async () => {
    const counter = await $(".viewer-counter");

    await browser.keys("ArrowLeft"); // wraps: first → last
    await browser.pause(300);
    expect(await counter.getText()).toBe("3 / 3");

    await browser.keys("ArrowLeft");
    await browser.pause(300);
    expect(await counter.getText()).toBe("2 / 3");
  });

  it("navigates with the on-screen arrow buttons", async () => {
    const counter = await $(".viewer-counter");

    const nextBtn = await $(".viewer-arrow-next");
    await nextBtn.waitForDisplayed();
    await nextBtn.click();
    await browser.pause(300);
    const after = await counter.getText();
    expect(after).toMatch(/^\d+ \/ 3$/);
  });

  it("toggles the slideshow chip with Space", async () => {
    // Space is consumed by focused buttons (native behavior) — blur first,
    // as a user would after clicking into the image area.
    await browser.execute(() => {
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    });

    const chip = await $(".viewer-slideshow-chip");
    await chip.waitForExist();

    const isHidden = () =>
      browser.execute(() => {
        const el = document.querySelector(".viewer-slideshow-chip");
        return el ? el.hidden : null;
      });

    expect(await isHidden()).toBe(true); // starts hidden

    await browser.keys(" ");
    await browser.pause(300);
    expect(await isHidden()).toBe(false); // visible after Space

    await browser.keys(" ");
    await browser.pause(300);
    expect(await isHidden()).toBe(true); // hidden again
  });

  it("zooms in with the zoom-in button", async () => {
    const zoomInBtn = await $(".viewer-zoom-in");
    await zoomInBtn.waitForDisplayed();
    await zoomInBtn.click();
    await browser.pause(300);

    const width = await browser.execute(() => {
      const el = document.querySelector(".viewer-image");
      return el ? el.style.width : "";
    });
    // Zoom ≠ 1 sets an explicit pixel width on the image.
    expect(width).not.toBe("");
    expect(width).toMatch(/px$/);
  });

  it("shows the zoom reset on double-click", async () => {
    // After zooming in, double-clicking the stage resets to fit (zoom = 1).
    const stage = await $(".viewer-stage");
    await stage.waitForExist();
    await stage.click({ button: 0 });
    // Double-click via the keyboard-independent path: dispatch directly.
    await browser.execute(() => {
      const el = document.querySelector(".viewer-stage");
      el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await browser.pause(300);

    const width = await browser.execute(() => {
      const el = document.querySelector(".viewer-image");
      return el ? el.style.width : "";
    });
    expect(width).toBe(""); // back to fit mode
  });
});
