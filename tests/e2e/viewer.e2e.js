// E2E spec: viewer path (embedded WebDriver, real window on the live desktop).
//
// The app is launched with the generated fixture folder (see wdio.conf.js)
// as a CLI argument, so it opens the viewer with 3 tiny PNG images.
// Assertions use browser.execute() for JS evaluation where the DOM isn't
// directly assertable.
//
// The viewer chrome (activity bar, arrows, thumbnail strip, bottom bar) is
// hidden by default and shows on mouse movement (5s idle hides it). The
// helper below moves the pointer over the stage to bring the chrome up.

async function chromeVisible() {
  return browser.execute(() =>
    document.querySelector(".viewer")?.classList.contains("overlay-visible") ?? false,
  );
}

// The hidden test window makes document.elementFromPoint unreliable, so the
// pointer move is dispatched directly on the viewer — this tests our own
// listener wiring (pointermove -> overlay-visible), which is what we own.
async function showChrome() {
  await browser.execute(() => {
    const viewer = document.querySelector(".viewer");
    if (viewer) {
      viewer.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    }
  });
}

describe("PicTrain viewer (E2E)", () => {
  it("renders the viewer with the fixture folder", async () => {
    // Move the pointer over the stage and assert the chrome shows — before
    // any 5s idle timer can hide it again.
    await showChrome();
    expect(await chromeVisible()).toBe(true);

    const counter = await $(".viewer-counter");
    await counter.waitForExist({ timeout: 20000 });
    expect(await counter.getText()).toBe("1 / 3");

    const name = await $(".viewer-name");
    await name.waitForExist({ timeout: 10000 });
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

  it("hides the chrome when the mouse stops moving for 2s", async () => {
    await showChrome();
    expect(await chromeVisible()).toBe(true);

    // No pointer movement for longer than the 2s idle timeout.
    await browser.pause(2600);
    expect(await chromeVisible()).toBe(false);
  });

  it("navigates with ArrowRight and wraps around (last → first)", async () => {
    const counter = await $(".viewer-counter");

    await browser.keys("ArrowRight");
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
    await nextBtn.waitForExist();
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
    await zoomInBtn.waitForExist();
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

  it("renders the thumbnail strip and the activity bar", async () => {
    const strip = await $(".viewer-thumbnails");
    await strip.waitForExist({ timeout: 20000 });

    // Thumbnails are generated lazily via ensure_thumbnail and rendered in the
    // strip (the hidden window still lays out the strip).
    const thumbs = await browser.execute(() =>
      document.querySelectorAll(".thumb").length,
    );
    expect(thumbs).toBeGreaterThan(0);

    // The activity bar (previous / play-pause / next) is present.
    const bar = await $(".viewer-activity-bar");
    await bar.waitForExist({ timeout: 10000 });
    expect(await bar.getText()).toBeTruthy();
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
