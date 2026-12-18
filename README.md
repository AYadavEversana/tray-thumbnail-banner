# Tray Thumbnail Downloader (Chrome extension)

Downloads the **tray-size ISI thumbnails** shown on TheBrief `toptobottomviewer`
preview pages as PNG images — including the ISI scrollbar, which a normal
screenshot tool or `html2canvas` capture would miss.

It works on **every brand/client** that uses the standard `toptobottomviewer`
page, with no changes to the client files. Install it once and use it anywhere.

The toolbar icon also opens **[My Day](#my-day-daily-dashboard)**. It offers a
quick ISI switcher, favourites, a pending queue, a package (zip) builder, your recent ISIs, what changed in the repo since yesterday,
and a copy-ready daily summary.

## How it works

- The capture runs **inside each tray preview frame** and the image is sent back
  to the page via `postMessage`. This is what lets it work from the local file
  system (`file://`), where a page is otherwise blocked from reading its own
  cross-origin preview frames.
- `html2canvas` is bundled (in `vendor/`), so no internet connection is required
  for the capture itself.
- The native ISI scrollbar is drawn onto the image afterward (html2canvas does
  not render native scrollbars), matching the real `::-webkit-scrollbar` colors.
- ISI list bullets (an `li::before` SVG background image that html2canvas skips)
  are re-created as real dots in the capture, reading each bullet's color,
  position, size and fill/outline style from the page so it matches any brand.
- SVG images without a built-in size (such as brand logos stored as data URIs)
  are drawn from the live page, so html2canvas doesn't shrink or crop them.

## Install (one time, per machine)

1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this `tray-thumbnail-banner` folder.
4. **For local files (`file://` URLs):** click **Details** on the extension and
   enable **Allow access to file URLs**. (Not needed for `http(s)://` pages.)

## Usage

1. Open any `.../toptobottomviewer/index.htm` preview page.
2. A **Tray Thumbnails** panel appears at the top-right of the page.
3. Wait until the tray previews have finished loading/animating.
4. Click one of the two buttons:
   - **⬇ Download all tray**: every tray-size thumbnail in one
     `<isiID>_tray-thumbnails.zip`.
   - **⬇ Download all top-to-bottom**: the full, expanded ISI for every size
     in one `<isiID>_toptobottom.zip`.

Files inside each ZIP are named by banner size and ISI version, e.g.
`728x90_v.1.0.15.png` (tray) and `728x90_toptobottom_v.1.0.15.png`
(top-to-bottom). Top-to-bottom images are cropped to the ISI's real height, not
the viewer's 20000px frame, and keep the ISI's empty scrollbar gutter.

### Viewers with options (PAN / SUNLIGHT, colour schemes, indications…)

Some viewers have option inputs, such as TAI_LON_HCP's *Pan version* /
*Sunlight version* radios, opening-statement variants or checkboxes. On those
viewers the panel shows an **Options** section, and both buttons download
**every option** automatically:

1. each combination of the radio options is selected (every group is combined,
   e.g. 2 header × 2 footer = 4), the viewer's own **Refresh Page** is clicked,
   and the previews are given time to re-render;
2. every size is captured for that combination;
3. the option is prefixed to each file name, e.g. `PAN_160x600_v.1.0.15.png`
   and `SUNLIGHT_160x600_v.1.0.15.png` in the tray ZIP, or
   `SUNLIGHT_160x600_toptobottom_v.1.0.15.png` in the top-to-bottom ZIP;
4. the inputs and previews are put back the way they were.

Checkboxes keep their current state by default. Tick any of them under
**Also vary (on + off)** to capture both states too. They are named `KEY` and
`NO-KEY`, e.g. `AD_SOMEOPTION_…` and `AD_NO-SOMEOPTION_…`. The panel shows
how many combinations each download will include.

A **brushstroke** checkbox ("Use brushstroke theme") is always captured both
ways automatically, with no tick box needed: files get a `BRUSHSTROKE_` or
`NO-BRUSHSTROKE_` prefix (e.g. `AD_BRUSHSTROKE_160x600_v.1.2.11.png`).

Prefixes come from the option keys in the ISI's `config.js`. A leading `show`
and a trailing `colorScheme` are dropped, so `showPan` becomes `PAN` and
`GBWcolorScheme` becomes `GBW`. If two groups share a key (for example header
and footer both have `bog`), the group name is added: `HEADER-BOG_FOOTER-WOB_…`.

## My Day (daily dashboard)

Click the extension's **toolbar icon**, or the **📅 My Day** button at the
bottom of the viewer panel, to open **My Day**. (To see the toolbar icon, pin
the extension from Chrome's puzzle-piece menu.) It has these cards:

Every card except the switcher can be **collapsed** by clicking its title
(or Enter/Space when focused). Open/closed state is remembered.

- **Quick ISI switcher:** type part of an ISI ID, client or brand (for example
  `lon` or `taiho`). Use ↑/↓ to move and **Enter** to open that ISI's
  top-to-bottom viewer in a new tab. Press `/` anywhere to jump to the search box.
- **★ Favourites:** click ☆ next to any ISI in My Day, or the ☆ in the
  viewer panel's title, to pin it. Favourites stay in this card, rank higher in
  the switcher, and sync live between the panel and My Day.
- **Pending queue:** every ISI that has a `pending` folder (after you connect
  the repo folder), with the longest-waiting first. Each row shows:
  - how long it has waited (amber at 3+ days, red at 7+);
  - the approved version it will replace, "no approved yet", or a red warning
    when the pending version is the same as or older than approved (likely
    leftover or already published);
  - the history notes for the pending version.

  Pending history has no approval date, so the wait is counted from when My Day
  first saw that pending version. On the first scan this is the newest file time
  in the folder, so it can be off after a fresh `git clone`/`pull`. A new
  pending version resets the timer.
- **Recent ISIs:** the last 10 viewers you opened, newest first. Click one to
  reopen it.
- **What changed since yesterday:** click **Connect repo folder…** and select
  your local `Banners_TheBrief_ISIs` folder. The extension only reads it. All
  ~90 ISIs are indexed in under a second. The card lists ISIs where:
  - files in the `approved`/`pending` folder were modified since the start of
    yesterday;
  - the version (`isiText.js`) differs from the last scan taken before today;
  - the ISI is new since that scan;
  - the latest `history.htm` approval date is yesterday or today.

  When an ISI was bumped or approved, its latest history notes are shown too.
  Use **Rescan** to refresh.
- **📦 Package builder:** builds `approved.zip` or `pending.zip` (plus the thumbnails zip) for any ISI
  from your connected repo folder. Pick an ISI and it runs a quick check, then
  you click **Build**:
  - **Checks:** the version in `isiText.js`, that `history.htm` has a row (and an
    approval date, for approved) for that version, the standard files, the
    `lib` folder (a missing `lib` blocks the build), and the `TheBrief zip`
    contents: thumbnails, the ISI text file, `startAutoscroll.txt`, and any
    files still named for an older version.
  - **Rebuild "TheBrief zip" first** (on by default): re-zips that folder into
    `<ISI>_v.<version>.zip` so it matches the current thumbnails, then includes it
    in the main zip. Older `.zip` files in that folder are left out and listed.
  - **Contents:** everything in the status folder, except the zip being built,
    hidden/junk files (`.DS_Store`, `__MACOSX`, `Thumbs.db`, `~` files) and `_dev`.
    The file list matches the repo's existing zips.
  - **Thumbnails zip:** every build also zips the contents of the `TheBrief zip`
    folder (thumbnails, ISI text, `startAutoscroll.txt`) into
    `<ISI ID>_v.<version>.zip`, e.g. `GIL_BIX_HCP_v.1.0.7.zip`. The version comes
    from `isiText.js`, and the `v.` / `v_` separator follows the ISI's existing
    zip. It is saved inside `TheBrief zip/` (older zips there are left as is),
    or downloaded next to the main zip. The check also warns about missing
    images/text files and files named for another version.
  - **Output:** *Save into the ISI folder* replaces the zip in place (Chrome asks
    once for write access to the folder), or choose *Download*.
  - Builds show up in the daily summary.
- **Daily summary:** a plain-text recap for any day. It lists the ISIs you
  viewed or downloaded, with times, versions, options and ZIP types. You can
  optionally add the repo files changed that day. Click **Copy summary** to
  paste it into Teams, email or a timesheet.

**Viewer base URL** (at the bottom) is where links open, for example
`http://localhost:8767/` or `file:///Users/you/Banners_TheBrief_ISIs/`. It is
detected automatically from viewers you've opened; change it and click
**Save** if needed.

Limitations:
- Activity is stored only in this browser (`chrome.storage.local`, last 45
  days). Nothing is sent anywhere.
- "Changed" uses file modification times, so a `git pull` or checkout also
  counts as a change.
- Version bumps are tracked from the day after the first scan.
- Chrome may ask you to re-allow folder access once per browser session.
- Opening `file://` links requires *Allow access to file URLs* (install step 4).

### Checklists

A **✅ Checklists** card in My Day with tickable steps from the team's `_HOW TO`
documents: **Initial build** (including Creatopy conversion), **Update for
review**, **Release approved ISI** and **Firefox-only fix**. Pick an ISI and a
checklist; ticks are saved per ISI, checklist and version, so a new version
starts fresh. Items marked **auto** are ticked from the last repo scan (pending
exists, version bumped, history.htm lists the version, promoted, approved date).
**Copy as text** gives a `[x]` / `[ ]` list for the assignment card.

## ISI Time Machine

> **Currently hidden.** Its links and buttons are switched off for now. To bring them back, set `SHOW_TIME_MACHINE = true` in `content.js` and `myday.js`, and uncomment the nav link in `myday.html`, `mission.html` and `release.html`. `timemachine.html` itself still works if opened directly.

Every committed version of one ISI on a single timeline, read straight from the
repo's git history.

Open it from the **⏳ Time Machine** button in the viewer panel, the ⏳ button
on any My Day row, or the **⏳ Time Machine** link in the My Day header.

- **Needs the repo root folder.** My Day must be connected to
  `Banners_TheBrief_ISIs` itself (the folder that contains `.git`), not to
  `clients`. The `.git` folder is read in the browser and is never modified;
  no `git` install or server is needed.
- **Timeline:** one point per distinct version (identical commits across
  branches are merged). The latest point is tagged **= working folder**. If
  files on disk differ from the last commit, an extra **uncommitted** point is
  added. Click a point to view it; shift-click to pin it as the comparison
  ("Compare with" does the same). Use ◀ / ▶ or the arrow keys to step, and
  **Play** or the space bar to animate.
- **Info card:** version, date, author, commit message, history.htm notes,
  and a ⚠ warning when content changed without a version bump.
- **Tray images** from `TheBrief zip` (including option subfolders):
  *Side by side*, *Swipe*, *Difference* (changed pixels in magenta, with the
  % changed) and *Blink*. Chips show which images were changed, added or removed.
- **ISI copy** from `TheBrief zip/ISI_v….txt` (or `.html`): *Word diff*
  (tick *Only changes* to collapse unchanged paragraphs) or *Rendered* side by side.
- The **approved / pending** toggle switches between the two folders of the same ISI.

## Mission Control (wall screen)

A full-screen, read-only team dashboard for a TV or second monitor. Open it
from the **🛰 Mission Control** link in the My Day header (or the Time Machine
header). Press **F** or click **Full screen**.

- **KPIs:** live ISIs, pending (coloured by age), approved in the last 7 days,
  worked on today, images today and packages today.
- **Pending pipeline:** age bars, with an alarm style at 7+ days and a warning
  when the pending version is behind approved.
- **Release radar:** releases per day over the last 30 days, from history.htm,
  and the latest releases.
- **Live activity feed** (today and yesterday), a **clients board** and a
  scrolling **ticker**.
- **Celebrations:** confetti when a new approved version appears or a package
  is built.
- **Scenes:** Overview, Attention, Developers and Team. Switch with the buttons or keys
  **1–4**. **Rotate (R)** cycles them every 30 seconds and skips Attention when
  nothing needs it.
- **Developers scene (key 4):** built from the git author of each commit.
  - **Leaderboard:** initial builds (who first created an ISI's pending folder),
    updates (new pending version), reworks (same version edited again), versions
    approved vs authored with median days to approve, a 6-month trend and a
    weekly streak. **Developer of the week / month** are shown on top.
  - **Workload now:** pending ISIs per developer (the person who introduced the
    pending version) and who has free capacity.
  - **Client specialists:** the main developer per client, flagging clients only
    one person has ever worked on.
  - **Profile:** click a name for stats, monthly chart, clients and timeline
    (Esc closes). A confetti toast fires when someone reaches 5, 10, 25, 50, 100
    or 200 initial builds (the first run only records current totals).
  - Needs the repo root folder. Merge commits are ignored, only ISIs that still
    exist are counted, and one person committing under two names shows as two.
- **Needs attention:** pending ISIs waiting 7+ days, behind approved, or with no
  approved version, with the most urgent first.
- **Approval speed:** median and average time from pending to approved (last 90
  days) and the slowest clients, calculated from git history. It needs the repo
  root folder (the one containing `.git`); the result is cached.
- **Desktop alerts (N):** a Chrome notification for new approvals and newly
  overdue ISIs. They fire only while the Mission Control page is open.
- **Theme (T)** dark/light and **Large (L)** bigger text for far-away screens.
- **Kiosk (K)** or `mission.html?kiosk=1`: hides the controls, keeps rotating,
  holds the screen awake and hides the idle cursor. Chrome needs one click
  after a reload to re-enter full screen and re-allow folder access.
- The repo is rescanned every 5 minutes when folder access is granted; otherwise
  the last My Day scan is shown. Click **Rescan** to re-allow access.

## Windows of Wisdom (knowledge page)

Open **💡 Wisdom** from any dashboard page. Everything is read from your local repo; nothing leaves the machine.

- **Ask the repo** – one search box across ISIs, `history.htm` change notes, `<ID>.txt` notes and commit messages. Kind chips filter results, matches are highlighted, and each result links to Time Machine.
- **Who knows what** – developers who built or updated the ISIs matching your search (with topics they usually work on); with an empty search it lists everyone. A clients list flags specialists and single-developer clients.
- **Playbooks** – the four checklists (initial build, update, release, Firefox-only fix) with real recent examples and a link that opens the checklist in My Day.

The index is cached and refreshes automatically every 6 hours; click **Refresh index** to grant folder access and rebuild. Commit search and people need the repo **root** folder (the one containing `.git`).

## Release ISI

Open **🚀 Release ISI** from any dashboard page. It does the file part of *04 release approved for use*:

1. Pick a pending ISI, enter the approved date (defaults to today, `M.D.YYYY`) and the reviewers.
2. Pre-release checks: version is newer than approved, `config.js` and `history.htm` can be updated, dev notes exist, and “TheBrief zip” files carry the new version.
3. **Release** deletes `approved/`, copies `pending/` into it, removes `pending/`, sets `config.js` to `"approved"` with the date, fills the undated `history.htm` row (date, version, reviewers) rebuilds `“TheBrief zip”/<ID>_v.<version>.zip` from the files in that folder, and rebuilds `approved.zip` (without the root `.txt` dev notes and the “TheBrief zip” folder).

**Preview changes** compares the current APPROVED folder with what a release would leave there, without writing anything. By default Release first downloads a backup zip of the current PENDING and APPROVED folders, and afterwards ticks the matching items in the My Day release checklist. Chrome asks for write access when you click Release. Changes are local only; review and commit them in VS Code (git can restore the old approved folder). Banner Share, SharePoint, Creatopy and Banner_Templates steps are listed afterwards for you to do by hand.

#### Rehearsal & console version check

On the Release page, **🎭 Rehearse release** stages the would-be `approved/` files (nothing is written to the repo), then runs the ISI viewer, the screenshot preview and the Creatopy (`TheBrief`) preview inside the page. It captures their console output and visible text and checks every version shown against the release version (✅ match, ⛔ mismatch, ⚠️ nothing printed). Extension pages block inline/remote scripts and `eval`, so scripts are rewritten to local copies and online scripts (e.g. gsap) are downloaded once; CSP/eval blocks are not counted as errors. Banner animations may not fully play – use the "Open … in a tab" links for a closer look.

## Designer and Developer packages

One codebase, two packages. Run `node build.js` (needs `zip`) to create, in `dist/`:

- `tray-thumbnails-designer-v<version>.zip` – only the tray and top-to-bottom thumbnail downloads. No dashboards, favourites, folder access or notifications; the only permission is `downloads`.
- `tray-thumbnails-developer-v<version>.zip` – everything (identical to loading this folder).

Share the designer zip: unzip it, open `chrome://extensions`, turn on **Developer mode**, **Load unpacked** and pick the unzipped folder. To work on a page opened from disk (`file://`), also enable **Allow access to file URLs** for the extension.

The designer zip also contains `DESIGNER-INSTALL.md` (source: `flavors/DESIGNER-INSTALL.md`) with step-by-step install instructions.

How it works: `flavor.js` sets `window.__trayFlavor`; `content.js` hides the favourite star and My Day / Time Machine buttons for `designer`. `downloader.js` holds the download handler, which the designer build uses as its whole service worker (`background.js` loads it with `importScripts` for the developer build).

## Files

| File | Purpose |
|------|---------|
| `manifest.json` | Extension manifest (MV3). Injects only on `*toptobottomviewer*` URLs. |
| `content.js` | Builds the panel (top frame), captures each tray (preview frames), and logs viewer activity for My Day. |
| `background.js` | Service worker. Saves downloads, stores My Day activity, and opens My Day, Time Machine and Mission Control. |
| `myday.html` / `myday.css` / `myday.js` | The My Day dashboard (switcher, favourites, pending queue, package builder, recent ISIs, changes, daily summary). |
| `wisdom.html/css/js` | The Windows of Wisdom page (search, people, playbooks). |
| `release.html/css/js` | The Release ISI page (promote pending to approved). |
| `build.js`, `flavor.js`, `downloader.js` | Builds the designer / developer packages; flavor flag; the download handler. |
| `checklist.js` | The Checklists card (templates, auto ticks, saved progress). |
| `zip.js` | Small ZIP writer used by the package builder. |
| `repo.js` | Shared repo scan, history.htm parsing and storage helpers (My Day and Mission Control). |
| `gitreader.js` | Read-only reader for the repo's `.git` packs (used by Time Machine). |
| `timemachine.html` / `timemachine.css` / `timemachine.js` | The ISI Time Machine. |
| `approval.js` | Approval-speed statistics from git history. |
| `mission.html` / `mission.css` / `mission.js` | The Mission Control wall screen. |
| `vendor/html2canvas.min.js` | Bundled renderer (v1.4.1). |

## Notes / troubleshooting

- **Panel doesn't appear:** make sure the URL path contains `toptobottomviewer`.
  Reload the page after installing the extension.
- **Nothing downloads from a local file:** enable *Allow access to file URLs*
  (see install step 4).
- **A thumbnail fails to capture:** wait until the preview has fully rendered,
  then try again. The status line at the bottom of the panel shows progress and
  any error details.
