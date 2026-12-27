# image-list

## Purpose

The opened image list: which files count as images, how folders are scanned
and sorted, how navigation indices move (wrap-around), and how open requests
(CLI/startup args, drag & drop, dialogs, OS file-open events) become a list —
including the single-image folder expansion with its Ask dialog.

## Requirements

### Requirement: Supported image formats

The system SHALL treat as images: JPEG, PNG, TIFF, GIF, WebP, BMP, ICO
(extension-based format detection) and the HEIC family (`.heic`, `.heif`,
`.hif`, decoded via heifer — see the heic spec). Extension matching SHALL be
case-insensitive. Dotfiles (file names starting with `.`) SHALL NEVER be
treated as images, on any platform. Files with unsupported or missing
extensions SHALL be skipped. HEIC sequences (`.heics`) and AVIF are
deliberately unsupported.

#### Scenario: Supported extensions are accepted

- **WHEN** a folder contains photo.JPG, photo.png and notes.txt
- **THEN** only the two image files are included (case-insensitive), notes.txt is skipped

#### Scenario: Dotfiles never appear

- **WHEN** a folder contains .photo.jpg and photo.jpg
- **THEN** only photo.jpg is included

#### Scenario: HEIC family in, sequences out

- **WHEN** a folder contains photo.heic, photo.HiF and photo.heics
- **THEN** photo.heic and photo.HiF are included; photo.heics is not

### Requirement: Natural sort by file name

Images SHALL be sorted by file name in natural ("human") order: digit runs
compare numerically (img2.jpg before img10.jpg), text compares
case-insensitively, and a name that is a prefix of another sorts first.

#### Scenario: Numeric runs order naturally

- **WHEN** a folder contains img10.jpg, img2.jpg, img1.jpg and img1b.jpg
- **THEN** the order is img1.jpg, img1b.jpg, img2.jpg, img10.jpg

### Requirement: Folder scan

Scanning a folder SHALL collect only supported images, non-recursively by
default and recursively (including sub-folders) when requested. A path that
is not a folder, or a folder that cannot be read, SHALL produce a descriptive
error.

#### Scenario: Recursive scan includes sub-folders

- **WHEN** a folder whose sub-folder contains images is scanned recursively
- **THEN** the sub-folder's images are included alongside the top-level ones

#### Scenario: Non-recursive scan ignores sub-folders

- **WHEN** the same folder is scanned non-recursively
- **THEN** only top-level images are included

#### Scenario: Missing folder errors

- **WHEN** a scan targets a path that does not exist
- **THEN** a descriptive error is returned (no partial list)

### Requirement: Wrap-around navigation

Index navigation SHALL wrap in both directions: from the last image, next
returns to the first; from the first, previous returns to the last. Indices
SHALL be clamped into range before moving; an empty list SHALL be safe
(index 0, no current item).

#### Scenario: Next wraps

- **WHEN** the current image is the last one and the user navigates next
- **THEN** the first image becomes current

#### Scenario: Previous wraps

- **WHEN** the current image is the first one and the user navigates previous
- **THEN** the last image becomes current

### Requirement: Open paths from any source

All open sources — CLI/startup arguments, drag & drop, the open dialog, and
OS file-open events (macOS "Open With", Linux second-launch hand-off) —
SHALL funnel through the same path expansion: supported files are used
as-is, folders are scanned, and missing, unsupported or dotfile entries are
skipped (with a logged warning). An error is returned only when a requested
path does not exist at all, or an existing folder cannot be read.

#### Scenario: Mixed drop opens what it can

- **WHEN** the user drops a folder, an image file and a .txt file
- **THEN** the folder's images and the image file open; the .txt is skipped

#### Scenario: Missing path surfaces an error

- **WHEN** an open request includes a path that does not exist
- **THEN** an error is surfaced rather than silently producing an empty list

### Requirement: Single-image folder expansion

When a single image is opened, the system SHALL handle it per the
`folderHandling.expandMode` setting: `never` (default — plain open), `ask`
(Ask dialog), `always` / `always-recursive` (expand directly). The expanding
modes open the containing folder's images (scanned as above) with the
originally opened one selected; an image in a sub-folder expands its own
containing folder. Any expansion failure falls back to the plain open.

#### Scenario: Ask mode opens the folder

- **WHEN** expandMode is "ask", a single image in a folder of 5 images is opened, and the user confirms
- **THEN** all 5 images open with the originally opened one selected

#### Scenario: Never mode is the default

- **WHEN** a single image is opened with default settings
- **THEN** only that image opens (no folder scan, no dialog)

### Requirement: Expansion Ask dialog options

In `ask` mode the dialog's options SHALL depend on folder content:
folder-only images → "No / Yes"; sub-folders also hold images → "No / Yes
(folder only) / Yes (everything)" with both counts in the text; the folder
holds no other images but sub-folders do → "No / Yes (recursive)". The text
SHALL use the folder's basename and render the folder name as text, never as
markup.

#### Scenario: Recursive option only when sub-folders hold images

- **WHEN** the opened folder's sub-folders contain no images
- **THEN** the dialog offers "No / Yes" — a recursive option would duplicate "Yes"

### Requirement: Expansion Ask dialog interaction

The Ask dialog SHALL be keyboard-driven: Enter accepts the pre-focused
positive answer, Esc answers "No", Left/Right and Tab/Shift+Tab cycle the
buttons (wrapping at both ends, trapped to the dialog), and a backdrop click
answers "No". At most one Ask dialog is on screen: a newer open supersedes
the previous one, which resolves as superseded and aborts without opening.

#### Scenario: Enter accepts the pre-focused answer

- **WHEN** the dialog is shown and the user presses Enter
- **THEN** the positive answer applies without a click

#### Scenario: Esc declines

- **WHEN** the user presses Esc
- **THEN** the dialog resolves "no" and the plain single-image open proceeds

#### Scenario: Newer open supersedes the dialog

- **WHEN** an Ask dialog is on screen and a newer open arrives
- **THEN** the dialog closes as superseded, the superseded open aborts, and the newer open proceeds on its own

### Requirement: Replace vs append

Opening images SHALL replace the current list by default
(`folderHandling.replace` = true); when replace is false, opened items are
appended to the existing list, skipping duplicates by path (current index
and slideshow state preserved).

#### Scenario: Append dedupes by path

- **WHEN** items are appended and one of them is already open
- **THEN** the duplicate is skipped and the file appears exactly once

### Requirement: OS-open deduplication

The same path arriving through both startup arguments and an OS file-open
event while the frontend boots SHALL open exactly once.

#### Scenario: Startup + event merge

- **WHEN** a file is delivered via startup args and again via the OS file-open event
- **THEN** it opens once (no double Ask dialog, no duplicate list entry)
