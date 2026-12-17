import { describe, it, expect, beforeEach } from "vitest";
import { askExpandFolder, cancelExpandDialog, expandDialogText, isExpandDialogOpen } from "./expand-dialog.js";

// Dispatches a keydown on the focused element (like a real key press) so the
// capture/bubble phases apply — document-level listeners see it on the way
// down and up.
function keyOnFocused(keyValue, opts = {}) {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: keyValue, bubbles: true, cancelable: true, ...opts }),
  );
}

describe("expandDialogText", () => {
  it("formats the folder name and count", () => {
    expect(expandDialogText({ folderName: "holiday", count: 23 })).toBe(
      'The folder "holiday" contains 23 images. Open all of them?',
    );
  });

  it("is pluralization-safe for a single image", () => {
    expect(expandDialogText({ folderName: "pics", count: 1 })).toBe(
      'The folder "pics" contains 1 image. Open all of them?',
    );
  });

  it("mentions the sub-folder count when there are sub-folder images (D7)", () => {
    expect(
      expandDialogText({ folderName: "holiday", count: 23, subfolderCount: 12 }),
    ).toBe(
      'The folder "holiday" contains 23 images, and its sub-folders contain 12 more. Open the folder\'s images, or everything?',
    );
    // "1 more" stays grammatical.
    expect(expandDialogText({ folderName: "pics", count: 3, subfolderCount: 1 })).toBe(
      'The folder "pics" contains 3 images, and its sub-folders contain 1 more. Open the folder\'s images, or everything?',
    );
  });

  it("formats the sub-folder variant (D6 edge case)", () => {
    expect(expandDialogText({ folderName: "holiday", count: 23, subfolderOnly: true })).toBe(
      'The folder "holiday" has no other images itself, but its sub-folders contain 23 images. Open them too?',
    );
    expect(expandDialogText({ folderName: "pics", count: 1, subfolderOnly: true })).toBe(
      'The folder "pics" has no other images itself, but its sub-folders contain 1 image. Open them too?',
    );
  });
});

describe("askExpandFolder", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  function open(options = { folderName: "holiday", count: 23 }) {
    const promise = askExpandFolder(options);
    const backdrop = document.querySelector(".expand-dialog-backdrop");
    return { promise, backdrop };
  }

  it("renders the title, body and the three choices (sub-folders hold images)", () => {
    const { backdrop } = open({ folderName: "holiday", count: 23, subfolderCount: 12 });
    expect(backdrop).toBeTruthy();
    const panel = backdrop.querySelector(".expand-dialog");
    expect(panel.getAttribute("role")).toBe("alertdialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(backdrop.querySelector(".expand-dialog-title").textContent).toBe("Open all images?");
    expect(backdrop.querySelector(".expand-dialog-text").textContent).toBe(
      'The folder "holiday" contains 23 images, and its sub-folders contain 12 more. Open the folder\'s images, or everything?',
    );
    // Explicit labels — a bare "Yes" would be ambiguous with both counts known.
    const labels = [...backdrop.querySelectorAll("[data-choice]")].map((b) => b.textContent);
    expect(labels).toEqual(["No", "Yes (folder only)", "Yes (everything)"]);
    const choices = [...backdrop.querySelectorAll("[data-choice]")].map((b) => b.dataset.choice);
    expect(choices).toEqual(["no", "yes", "yes-recursive"]);
  });

  it("hides the recursive option when sub-folders hold no images (D7)", () => {
    const { backdrop } = open({ folderName: "holiday", count: 23 });
    // "Yes (recursive)" would open exactly what "Yes" opens — it is not offered.
    const choices = [...backdrop.querySelectorAll("[data-choice]")].map((b) => b.dataset.choice);
    expect(choices).toEqual(["no", "yes"]);
    expect(backdrop.querySelector(".expand-dialog-text").textContent).toBe(
      'The folder "holiday" contains 23 images. Open all of them?',
    );
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="yes"]'));
  });

  it("sets the folder name as text — HTML-special characters stay literal", () => {
    const { backdrop } = open({ folderName: '<b>&"x"', count: 2 });
    const text = backdrop.querySelector(".expand-dialog-text");
    expect(text.textContent).toBe('The folder "<b>&"x"" contains 2 images. Open all of them?');
    expect(text.querySelector("b")).toBeNull();
  });

  it("pre-focuses Yes so Enter accepts it without a click", async () => {
    const { promise, backdrop } = open();
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="yes"]'));
    keyOnFocused("Enter");
    expect(await promise).toBe("yes");
    expect(document.querySelector(".expand-dialog-backdrop")).toBeNull();
  });

  it("resolves each button choice and removes itself", async () => {
    for (const choice of ["no", "yes", "yes-recursive"]) {
      const { promise, backdrop } = open({ folderName: "holiday", count: 23, subfolderCount: 12 });
      backdrop.querySelector(`[data-choice="${choice}"]`).click();
      expect(await promise).toBe(choice);
      expect(document.querySelector(".expand-dialog-backdrop")).toBeNull();
    }
  });

  it("Escape resolves no", async () => {
    const { promise, backdrop } = open();
    keyOnFocused("Escape");
    expect(await promise).toBe("no");
    expect(document.querySelector(".expand-dialog-backdrop")).toBeNull();
  });

  it("a backdrop click resolves no", async () => {
    const { promise, backdrop } = open();
    backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(await promise).toBe("no");
    expect(document.querySelector(".expand-dialog-backdrop")).toBeNull();
  });

  it("clicks inside the panel do not resolve via the backdrop handler", async () => {
    const { promise, backdrop } = open();
    // A click on the panel bubbles to the backdrop but must not resolve.
    backdrop
      .querySelector(".expand-dialog")
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // Still open — resolve via a button to prove it.
    backdrop.querySelector('[data-choice="yes"]').click();
    expect(await promise).toBe("yes");
  });

  it("ignores a second resolution (late click after Esc already resolved)", async () => {
    const { promise, backdrop } = open();
    keyOnFocused("Escape");
    expect(await promise).toBe("no");
    // The overlay is gone; a stray click on the detached button resolves
    // nothing and must not throw.
    backdrop.querySelector('[data-choice="yes"]').click();
    await Promise.resolve();
    expect(document.querySelectorAll(".expand-dialog-backdrop").length).toBe(0);
  });

  it("Enter never reaches other keydown handlers (stopPropagation)", () => {
    open();
    const seen = [];
    const spy = (event) => seen.push(event.key);
    document.addEventListener("keydown", spy); // bubble phase, like main.js
    keyOnFocused("Enter");
    document.removeEventListener("keydown", spy);
    expect(seen).toEqual([]);
  });

  it("Escape never reaches other keydown handlers (stopPropagation)", () => {
    open();
    const seen = [];
    const spy = (event) => seen.push(event.key);
    document.addEventListener("keydown", spy);
    keyOnFocused("Escape");
    document.removeEventListener("keydown", spy);
    expect(seen).toEqual([]);
  });

  it("other keys are not intercepted (they pass through)", () => {
    const { backdrop } = open();
    const seen = [];
    const spy = (event) => seen.push(event.key);
    document.addEventListener("keydown", spy);
    keyOnFocused("ArrowUp"); // a key the dialog does not handle
    document.removeEventListener("keydown", spy);
    expect(seen).toEqual(["ArrowUp"]);
    backdrop.querySelector('[data-choice="yes"]').click(); // clean up
  });

  it("ArrowRight moves the selection and Enter activates the focused button", async () => {
    const { promise, backdrop } = open({ folderName: "holiday", count: 23, subfolderCount: 12 });
    // Preselection on open: "Yes (folder only)".
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="yes"]'));
    keyOnFocused("ArrowRight");
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="yes-recursive"]'));
    keyOnFocused("Enter");
    expect(await promise).toBe("yes-recursive");
  });

  it("ArrowLeft moves the selection backwards and Enter activates it", async () => {
    const { promise, backdrop } = open({ folderName: "holiday", count: 23, subfolderCount: 12 });
    keyOnFocused("ArrowLeft"); // yes (folder only) → no
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="no"]'));
    keyOnFocused("Enter");
    expect(await promise).toBe("no");
  });

  it("arrows wrap at both ends (matching the app's image navigation)", async () => {
    const { backdrop } = open({ folderName: "holiday", count: 23, subfolderCount: 12 });
    backdrop.querySelector('[data-choice="yes-recursive"]').focus();
    keyOnFocused("ArrowRight"); // last → first
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="no"]'));
    keyOnFocused("ArrowLeft"); // first → last
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="yes-recursive"]'));
    keyOnFocused("Escape"); // resolve so the dialog does not leak into later tests
  });

  it("arrows cycle the two-button variants too", async () => {
    const { promise, backdrop } = open({ folderName: "holiday", count: 23 }); // no sub-folder images
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="yes"]'));
    keyOnFocused("ArrowRight"); // yes → no (wrap: only two buttons)
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="no"]'));
    keyOnFocused("Enter");
    expect(await promise).toBe("no");
  });

  it("arrow/Tab keys never reach other keydown handlers (stopPropagation)", () => {
    const { backdrop } = open();
    const seen = [];
    const spy = (event) => seen.push(event.key);
    document.addEventListener("keydown", spy);
    keyOnFocused("ArrowRight");
    keyOnFocused("ArrowLeft");
    keyOnFocused("Tab");
    keyOnFocused("Tab", { shiftKey: true });
    document.removeEventListener("keydown", spy);
    expect(seen).toEqual([]);
    backdrop.querySelector('[data-choice="yes"]').click(); // clean up
  });

  it("Tab is trapped to the dialog's buttons — never the app's focus order", async () => {
    const { promise, backdrop } = open({ folderName: "holiday", count: 23, subfolderCount: 12 });
    const no = backdrop.querySelector('[data-choice="no"]');
    const yes = backdrop.querySelector('[data-choice="yes"]');
    const yesRec = backdrop.querySelector('[data-choice="yes-recursive"]');
    // Preselection: "Yes (folder only)".
    expect(document.activeElement).toBe(yes);

    keyOnFocused("Tab"); // → next button
    expect(document.activeElement).toBe(yesRec);
    keyOnFocused("Tab"); // wraps from the last back to the first
    expect(document.activeElement).toBe(no);
    keyOnFocused("Tab", { shiftKey: true }); // Shift+Tab wraps backwards
    expect(document.activeElement).toBe(yesRec);

    // Focus never left the dialog.
    expect(backdrop.contains(document.activeElement)).toBe(true);
    keyOnFocused("Enter");
    expect(await promise).toBe("yes-recursive");
  });

  it("Tab cycles the two-button variants too", async () => {
    const { promise, backdrop } = open({ folderName: "holiday", count: 23 }); // no sub-folder images
    const no = backdrop.querySelector('[data-choice="no"]');
    const yes = backdrop.querySelector('[data-choice="yes"]');
    expect(document.activeElement).toBe(yes);
    keyOnFocused("Tab"); // yes → no (wrap: only two buttons)
    expect(document.activeElement).toBe(no);
    keyOnFocused("Tab", { shiftKey: true }); // no → yes
    expect(document.activeElement).toBe(yes);
    keyOnFocused("Enter");
    expect(await promise).toBe("yes");
  });

  it("Enter activates the focused button, not the preselected one", async () => {
    const { promise, backdrop } = open();
    // Move focus to "No" (like Tab would) — Enter must activate *that* button.
    backdrop.querySelector('[data-choice="no"]').focus();
    keyOnFocused("Enter");
    expect(await promise).toBe("no");
  });

  it("renders the sub-folder variant with two choices and focuses Yes (recursive)", async () => {
    const { promise, backdrop } = open({ folderName: "photos", count: 5, subfolderOnly: true });
    const choices = [...backdrop.querySelectorAll("[data-choice]")].map((b) => b.dataset.choice);
    // A plain "Yes" would be a no-op here — it must not be offered.
    expect(choices).toEqual(["no", "yes-recursive"]);
    expect(backdrop.querySelector(".expand-dialog-title").textContent).toBe(
      "Open images from sub-folders?",
    );
    expect(backdrop.querySelector(".expand-dialog-text").textContent).toBe(
      'The folder "photos" has no other images itself, but its sub-folders contain 5 images. Open them too?',
    );
    expect(document.activeElement).toBe(backdrop.querySelector('[data-choice="yes-recursive"]'));
    keyOnFocused("Enter");
    expect(await promise).toBe("yes-recursive");
  });

  it("sub-folder variant: Escape resolves no", async () => {
    const { promise, backdrop } = open({ folderName: "photos", count: 5, subfolderOnly: true });
    keyOnFocused("Escape");
    expect(await promise).toBe("no");
    expect(document.querySelector(".expand-dialog-backdrop")).toBeNull();
  });

  it("cancelExpandDialog resolves the open dialog as superseded and removes it", async () => {
    const { promise, backdrop } = open();
    expect(isExpandDialogOpen()).toBe(true);
    cancelExpandDialog();
    expect(await promise).toBe("superseded");
    expect(document.querySelector(".expand-dialog-backdrop")).toBeNull();
    expect(isExpandDialogOpen()).toBe(false);
  });

  it("cancelExpandDialog is a no-op without an open dialog", () => {
    expect(isExpandDialogOpen()).toBe(false);
    cancelExpandDialog(); // must not throw
    expect(isExpandDialogOpen()).toBe(false);
  });

  it("a dialog opened after a supersede is the only one on screen", async () => {
    const first = open();
    cancelExpandDialog();
    expect(await first.promise).toBe("superseded");

    const second = open({ folderName: "photos", count: 3 });
    expect(document.querySelectorAll(".expand-dialog-backdrop").length).toBe(1);
    expect(isExpandDialogOpen()).toBe(true);

    // Answering the new dialog clears the active slot normally.
    second.backdrop.querySelector('[data-choice="yes"]').click();
    expect(await second.promise).toBe("yes");
    expect(isExpandDialogOpen()).toBe(false);

    // Cancelling again is a no-op — the superseded dialog must never
    // unregister or re-resolve the newer one.
    cancelExpandDialog();
    expect(document.querySelectorAll(".expand-dialog-backdrop").length).toBe(0);
  });
});
