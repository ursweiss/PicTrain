# cache-policy

## Purpose

Cache cleanup policy: folder statistics, age/size sweeps, clearing, and the
keep-list that protects on-screen images. Pure file-system operations over
the cache folders (thumbnail cache + full-size HEIC transcode cache); the
cache commands, the startup sweep, and the exit-time clear use them.

## Requirements

### Requirement: Folder statistics

Cache-folder statistics SHALL report total bytes and file count over a flat
scan of regular files — subfolders and anything that is not a regular file
SHALL be ignored. A missing or unreadable directory yields zero statistics
(never an error).

#### Scenario: Stats ignore subfolders

- **WHEN** a cache folder contains files and a nested subfolder
- **THEN** only the regular files at the top level count toward bytes/files

#### Scenario: Missing folder is zero

- **WHEN** statistics are requested for a folder that does not exist
- **THEN** zero bytes and zero files are reported

### Requirement: Sweep by age and size

A sweep SHALL apply two passes: first every entry older than the age limit
is removed (an unreadable modification time counts as expired), then — while
over the size budget — the oldest entries are evicted first until the folder
is under the limit. Removal is best-effort: a file that cannot be removed is
kept and eviction stops (the folder cannot shrink past it). A missing
directory yields a zero outcome.

#### Scenario: Expired entries removed

- **WHEN** entries older than the age limit exist alongside fresh ones
- **THEN** only the expired entries are removed

#### Scenario: Oldest evicted first under a size budget

- **WHEN** the folder exceeds the size budget
- **THEN** the oldest entries are evicted until the folder fits, the newest surviving

### Requirement: Clear removes files, keeps folders

Clearing SHALL delete every regular file in the folder — the folder itself
and any subfolders are kept. A missing directory yields a zero outcome
(nothing to clear).

#### Scenario: Clear keeps the folder

- **WHEN** a cache folder with files is cleared
- **THEN** the files are gone and the folder still exists

### Requirement: Keep-list protects on-screen files

Callers SHALL be able to pass keep-prefixes for cache files belonging to
images currently on screen (cache names are prefixed with a hash of the
source path). Kept files SHALL NEVER be evicted by a sweep or deleted by a
clear — even when older than the age limit. Kept files count toward the
size total; when only kept files remain, eviction stops.

#### Scenario: Kept file survives an old age

- **WHEN** a sweep runs with a kept file that is older than the age limit
- **THEN** the kept file survives while other expired files are removed

### Requirement: Policy mode selects sweep or clear

The configured cache-policy mode SHALL decide the operation per folder:
limit-based modes (limited, onExit) sweep with the folder's age/size limits;
neverCache clears everything (limits ignored). The thumbnail folder and the
full-size transcode folder are each handled with their own limits.

#### Scenario: neverCache clears instead of sweeping

- **WHEN** the policy is applied in neverCache mode
- **THEN** all cache files are removed regardless of age/size limits

### Requirement: Startup sweep and exit-time clear

On startup the configured policy SHALL be applied to both cache folders
(the startup sweep). In onExit mode — a bounded disk cache during the
session — everything SHALL be deleted on exit (both folders). Outcomes SHALL
count only files actually removed (bytes and files).

#### Scenario: Startup applies the policy

- **WHEN** the app starts
- **THEN** the cache folders are swept (or cleared in neverCache mode) under the configured limits

#### Scenario: onExit deletes everything at exit

- **WHEN** the app exits in onExit mode
- **THEN** both cache folders are emptied
