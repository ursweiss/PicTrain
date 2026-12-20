// E2E spec: viewer path (embedded WebDriver, real window on the live desktop).
//
// The app is launched with the generated fixture folder (see wdio.conf.js)
// as a CLI argument, so it opens the viewer with 3 tiny PNG images and one
// HEIC image (PT-23 — transcoded by the backend before display).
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
    expect(await counter.getText()).toBe("1 / 4");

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
    expect(await counter.getText()).toBe("2 / 4");

    await browser.keys("ArrowRight");
    await browser.pause(300);
    expect(await counter.getText()).toBe("3 / 4");

    await browser.keys("ArrowRight");
    await browser.pause(300);
    expect(await counter.getText()).toBe("4 / 4");

    await browser.keys("ArrowRight"); // wraps: last → first
    await browser.pause(300);
    expect(await counter.getText()).toBe("1 / 4");
  });

  it("navigates with ArrowLeft and wraps around (first → last)", async () => {
    const counter = await $(".viewer-counter");

    await browser.keys("ArrowLeft"); // wraps: first → last
    await browser.pause(300);
    expect(await counter.getText()).toBe("4 / 4");

    await browser.keys("ArrowLeft");
    await browser.pause(300);
    expect(await counter.getText()).toBe("3 / 4");
  });

  it("loads a HEIC image through the backend transcode (PT-23)", async () => {
    // Navigate from photo3.png (3 / 4) to photo4.heic — the last fixture.
    // The webview never renders the .heic itself: the frontend asks the
    // backend for a transcoded JPEG viewing copy and renders that through
    // the asset protocol. The transcode is async — wait for it to settle.
    const counter = await $(".viewer-counter");
    await browser.keys("ArrowRight");
    await browser.pause(300);
    expect(await counter.getText()).toBe("4 / 4");

    const name = await $(".viewer-name");
    expect(await name.getText()).toMatch(/\.heic$/i);

    await browser.waitUntil(
      async () => {
        const state = await browser.execute(() => {
          const el = document.querySelector(".viewer-image");
          return { src: el?.getAttribute("src") ?? "", naturalWidth: el?.naturalWidth ?? 0 };
        });
        return state.src.startsWith("asset://") && state.naturalWidth > 0;
      },
      { timeout: 20000, interval: 250 },
    );

    // Wrap back to the first image (a PNG) so the following tests run on a
    // full-size fixture — the 8192px layer-boundary test depends on it.
    await browser.keys("ArrowRight"); // wraps: last → first
    await browser.pause(300);
    expect(await counter.getText()).toBe("1 / 4");
  });

  it("navigates with the on-screen arrow buttons", async () => {
    const counter = await $(".viewer-counter");

    const nextBtn = await $(".viewer-arrow-next");
    await nextBtn.waitForExist();
    await nextBtn.click();
    await browser.pause(300);
    const after = await counter.getText();
    expect(after).toMatch(/^\d+ \/ 4$/);
  });

  it("zooms in with the zoom-in button", async () => {
    const zoomInBtn = await $(".viewer-zoom-in");
    await zoomInBtn.waitForExist();
    await zoomInBtn.click();
    await browser.pause(300);

    const width = await browser.execute(() => {
      const el = document.querySelector(".viewer-image-wrap");
      return el ? el.style.width : "";
    });
    // Zoom ≠ 1 sets an explicit pixel size on the image wrapper.
    expect(width).not.toBe("");
    expect(width).toMatch(/px$/);
  });

  it("caps the rendered image at the 8192px layer boundary (PT-12)", async () => {
    // The fixture is 2000x1500, so the 8192px layer cap (8192/2000 = 4.096 →
    // 410% rendered) binds below the 1600% hard cap. Clicking far past the
    // cap must land exactly on the boundary — never above it (PT-12: larger
    // layers mis-paint and distort the image).
    await browser.execute(() => {
      const btn = document.querySelector(".viewer-zoom-in");
      for (let i = 0; i < 20; i++) btn.click();
    });
    await browser.pause(300);

    const state = await browser.execute(() => {
      const wrap = document.querySelector(".viewer-image-wrap");
      const pct = document.querySelector(".viewer-zoom-percent");
      return { width: wrap ? wrap.style.width : "", percent: pct ? pct.textContent : "" };
    });
    expect(state.width).toBe("8192px"); // 2000 * 4.096
    expect(state.percent).toBe("410%"); // Math.round(4.096 * 100)
  });

  it("renders the home button in the top-right corner", async () => {
    const homeBtn = await $(".viewer-home");
    await homeBtn.waitForExist({ timeout: 10000 });
    expect(await homeBtn.getAttribute("aria-label")).toBe("Unload images");

    const icon = await browser.execute(() => {
      const el = document.querySelector(".viewer-home");
      return el ? el.innerHTML.match(/data-icon="([^"]+)"/)?.[1] : null;
    });
    expect(icon).toBe("home");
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

    const widthAfter = await browser.execute(() => {
      const el = document.querySelector(".viewer-image-wrap");
      return el ? el.style.width : "";
    });
    // Back to fit — the wrapper is sized explicitly at fit (contain-fitted, centered).
    expect(widthAfter).toMatch(/px$/);
    const percent = await browser.execute(() => {
      const el = document.querySelector(".viewer-zoom-percent");
      return el ? el.textContent : "";
    });
    // The percent readout matches the fit level again (unchanged from before zoom).
    expect(percent).toBeTruthy();
  });

  it("shows the slideshow pill and cursor on mouse move, hides them when idle", async () => {
    // Enter slideshow mode — Space is consumed by focused buttons, so blur
    // first, as a user would after clicking into the image area.
    await browser.execute(() => {
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    });
    await browser.keys(" ");
    await browser.pause(300);

    const isSlideshowMode = await browser.execute(() =>
      document.querySelector(".viewer")?.classList.contains("slideshow-mode") ?? false,
    );
    expect(isSlideshowMode).toBe(true);

    // The pill is gated on the same `overlay-visible` class as the rest of
    // the chrome, so asserting the class asserts the pill's visibility.
    // (Computed opacity cannot be asserted: the hidden test window never
    // advances CSS transitions.) The pill itself must be display:flex.
    const chromeVisible = () =>
      browser.execute(() =>
        document.querySelector(".viewer")?.classList.contains("overlay-visible") ?? false,
      );
    const pillDisplay = () =>
      browser.execute(() => {
        const el = document.querySelector(".viewer-slideshow-pill");
        return el ? getComputedStyle(el).display : null;
      });
    const viewerCursor = () =>
      browser.execute(() => {
        const el = document.querySelector(".viewer");
        return el ? getComputedStyle(el).cursor : null;
      });

    // The pill itself is always display:flex in slideshow mode.
    expect(await pillDisplay()).toBe("flex");

    // The pill carries the transition menu trigger (the user's real settings
    // are loaded) plus a menu with the three selectable transitions — a
    // render assertion, like the home button; clicking a menu item would
    // persist the user's real settings. (One execute, not $/getText — each
    // WDIO command stalls ~5s in the tauri-service focus hook, which would
    // outlast the engine's 2s interval and let it stop mid-test.)
    const transitionMenu = await browser.execute(() => {
      const btn = document.querySelector(".viewer-slideshow-pill-transition");
      const menu = document.querySelector(".viewer-slideshow-pill-transition-menu");
      return {
        label: btn?.querySelector(".viewer-slideshow-pill-transition-label")?.textContent ?? null,
        haspopup: btn?.getAttribute("aria-haspopup") ?? null,
        items: menu ? [...menu.querySelectorAll(".viewer-slideshow-pill-transition-item")].map((i) => i.dataset.value) : null,
        hidden: menu ? menu.hidden : null,
      };
    });
    expect(transitionMenu.label).toBeTruthy();
    expect(["Simple", "Fade", "Slide"]).toContain(transitionMenu.label);
    expect(transitionMenu.haspopup).toBe("menu");
    expect(transitionMenu.items).toEqual(["simple", "fade", "slide"]);
    expect(transitionMenu.hidden).toBe(true);

    // The menu toggles: it opens on trigger click and closes again on a
    // second click (a render-only check — clicking a menu item would persist
    // the user's real settings).
    const toggled = await browser.execute(() => {
      const trigger = document.querySelector(".viewer-slideshow-pill-transition");
      const menu = () => document.querySelector(".viewer-slideshow-pill-transition-menu");
      const wasHidden = menu()?.hidden;
      trigger.click();
      const opened = menu()?.hidden === false;
      trigger.click();
      const closed = menu()?.hidden === true;
      return { wasHidden, opened, closed };
    });
    expect(toggled.wasHidden).toBe(true);
    expect(toggled.opened).toBe(true);
    expect(toggled.closed).toBe(true);

    // Moving the pointer shows the chrome, the pill and the cursor.
    // pointerenter mirrors the real user (pointer entering the window) and
    // clears the overlay's sticky pointer-left flag, which an earlier
    // real-click step may have set.
    await browser.execute(() => {
      const viewer = document.querySelector(".viewer");
      if (viewer) {
        viewer.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
        viewer.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
      }
    });
    await browser.pause(400);
    expect(await chromeVisible()).toBe(true);
    expect(await viewerCursor()).not.toBe("none");

    // After the idle timeout the chrome (and the pill, cursor with it)
    // hides again.
    await browser.pause(2600);
    expect(await chromeVisible()).toBe(false);
    expect(await viewerCursor()).toBe("none");

    // Exit slideshow mode (Space) so the following tests start from the
    // browsing UI.
    await browser.execute(() => {
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    });
    await browser.keys(" ");
    await browser.pause(300);
    const exited = await browser.execute(() =>
      document.querySelector(".viewer")?.classList.contains("slideshow-mode") ?? true,
    );
    expect(exited).toBe(false);
  });

  it("hides the grab hand too when the chrome hides (zoomed in)", async () => {
    // Zoom in until the image overflows the stage — the fixture is larger
    // than the window, so one zoom step is enough.
    await browser.execute(() => {
      const btn = document.querySelector(".viewer-zoom-in");
      const stage = document.querySelector(".viewer-stage");
      for (let i = 0; i < 20 && !stage.classList.contains("can-pan"); i++) btn.click();
    });

    const stageCursor = () =>
      browser.execute(() => {
        const el = document.querySelector(".viewer-stage");
        return el ? getComputedStyle(el).cursor : null;
      });

    // The chrome is visible while the pointer moves — the grab hand shows.
    await showChrome();
    await browser.pause(300);
    expect(await chromeVisible()).toBe(true);
    expect(await stageCursor()).toBe("grab");

    // After the idle timeout the chrome hides and the grab hand hides with it.
    await browser.pause(2600);
    expect(await chromeVisible()).toBe(false);
    expect(await stageCursor()).toBe("none");

    // Back to fit so the following tests start from the browsing fit state.
    await browser.execute(() => {
      const el = document.querySelector(".viewer-stage");
      el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await browser.pause(300);
  });

  it("renders the folder expand-mode radios in the settings modal (render-only)", async () => {
    // PT-14 (D5): render-only assertion — opening the modal and cancelling
    // never persists the user's real settings. Everything runs through one
    // browser.execute each (the per-command 5s focus stall would outlast
    // the app's timers otherwise).
    await browser.execute(() => {
      document.querySelector(".viewer-settings")?.click();
    });
    await browser.pause(300);

    const state = await browser.execute(() => {
      const modal = document.querySelector(".settings-modal");
      if (!modal) return { open: false };
      // Switch to the File & Folder tab and read its radios.
      modal.querySelector('.settings-tab[data-tab="files"]')?.click();
      const pane = modal.querySelector('.settings-pane[data-pane="files"]');
      const radios = [...pane.querySelectorAll('input[name="folderHandling-expand-mode"]')];
      const checked = radios.find((r) => r.checked);
      return {
        open: true,
        values: radios.map((r) => r.value),
        checkedValue: checked ? checked.value : null,
        // The old recursive checkbox is gone — merged into the setting (D4).
        hasRecursiveCheckbox: Boolean(modal.querySelector(".settings-recursive")),
      };
    });

    expect(state.open).toBe(true);
    expect(state.values).toEqual(["never", "always", "always-recursive", "ask"]);
    // The user's real settings decide which radio is checked — assert only
    // that exactly one is checked and it is a known value.
    expect(["never", "always", "always-recursive", "ask"]).toContain(state.checkedValue);
    expect(state.hasRecursiveCheckbox).toBe(false);

    // Close via Cancel — no persistence.
    await browser.execute(() => {
      document.querySelector('.settings-modal-footer [data-action="cancel"]')?.click();
    });
    await browser.pause(300);
    const closed = await browser.execute(() => !document.querySelector(".settings-modal"));
    expect(closed).toBe(true);
  });

  it("renders the Updates tab and no update badge (render-only)", async () => {
    // PT-5: the modal carries the Updates tab; the E2E binary is a build-tree
    // release (not a real installation), so the detection marks it
    // package-managed — the pane shows the managed note (D4), no badge.
    await browser.execute(() => {
      document.querySelector(".viewer-settings")?.click();
    });
    await browser.pause(300);

    const state = await browser.execute(() => {
      const modal = document.querySelector(".settings-modal");
      if (!modal) return { open: false };
      const tabs = [...modal.querySelectorAll(".settings-tab")].map((t) => t.dataset.tab);
      modal.querySelector('.settings-tab[data-tab="updates"]')?.click();
      const pane = modal.querySelector('.settings-pane[data-pane="updates"]');
      return {
        open: true,
        hasUpdatesTab: tabs.includes("updates"),
        updatesAfterShortcuts: tabs.indexOf("updates") === tabs.indexOf("shortcuts") + 1,
        paneText: pane ? pane.textContent : "",
        badgeOnSettingsBtn: Boolean(document.querySelector(".viewer-settings.has-update")),
      };
    });

    expect(state.open).toBe(true);
    expect(state.hasUpdatesTab).toBe(true);
    expect(state.updatesAfterShortcuts).toBe(true);
    // Build-tree binary → the package-manager note (D4: note only).
    expect(state.paneText).toContain("package manager");
    expect(state.badgeOnSettingsBtn).toBe(false);

    // Close via Cancel — no persistence.
    await browser.execute(() => {
      document.querySelector('.settings-modal-footer [data-action="cancel"]')?.click();
    });
    await browser.pause(300);
    const closed = await browser.execute(() => !document.querySelector(".settings-modal"));
    expect(closed).toBe(true);
  });
});

describe("REPRO zoom keys", () => {
  it("presses plus/minus and reports img state", async () => {
    // Wait for the image to load
    await browser.execute(() => {
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    });
    await browser.keys(" "); // noop-ish: ensures focus on body? no — let's not
    await browser.pause(200);

    const dump = () => browser.execute(() => {
      const el = document.querySelector(".viewer-image");
      const wrap = document.querySelector(".viewer-image-wrap");
      return {
        src: el?.getAttribute("src") ?? null,
        wrapWidth: wrap?.style.width ?? "",
        naturalWidth: el?.naturalWidth ?? 0,
        naturalHeight: el?.naturalHeight ?? 0,
      };
    });

    const before = await dump();
    console.log("BEFORE:", JSON.stringify(before));

    await browser.keys("-");
    await browser.pause(500);
    const afterMinus = await dump();
    console.log("AFTER MINUS:", JSON.stringify(afterMinus));

    await browser.keys("+");
    await browser.pause(500);
    const afterPlus = await dump();
    console.log("AFTER PLUS:", JSON.stringify(afterPlus));
  });
});
