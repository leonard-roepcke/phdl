---
name: real-app-test
description: Test a phdl change from the user's side in the real browser app (WASM engine, schematic clicks, screenshot). Use before shipping any engine or web change.
---

1. Rebuild the engine for the browser: `scripts/build-wasm.sh` (from the repo root).
2. Start the dev server in the background: `cd web && npx vite --port 5199 --strictPort` (or set `APP_URL=https://leonard-roepcke.github.io/phdl/` to test the deployed site).
3. Write a `.phdl` design that exercises the change to a scratch file.
4. Drive the app: `node .claude/skills/real-app-test/drive.mjs <design.phdl> <TopChip> <clicks> <screenshot.png>`
   - `<clicks>`: comma-separated terminal ids to click in order, e.g. `in:en,in:a,in:a` (single-bit inputs toggle on click). Use `css:<selector>` to click any element (e.g. `css:button[title^="Step"]`; menu items need the menu open first: `css:.app-menu-trigger,css:[data-entry="settings"]`) `wait:<ms>` to pause, `drag:<selector>=><selector>` (or `=>+dx:dy`) to drag, `ctrl+<key>` / `alt+<key>` for a shortcut (e.g. `ctrl+s` saves, `alt+1` toggles the code pane), `reload` to reload the page, `eval:<js>` to print a value, `rects` to print every schematic block's screen position (use it before/after an edit to prove nothing moved), and `type:<text>` to type into the focused element (click `css:.cm-content` first; `\n` is a newline; commas can't appear inside one click, so use `eval:` for those).
   - `PRESET_STORAGE=<file.json>` fills localStorage with the JSON object's keys before the first load (e.g. an old `phdl.files.v1` index to test migration); `<TopChip>` `-` skips choosing a chip (for designs that don't compile); `NO_SHARE=1` opens the app without the `#code=` link so the saved projects load.
   - Language switch: `css:.lang-option[data-lang="hdl"]` (or `alt+l`); tabs: `css:.editor-tab[data-tab="test"]`; project files: `css:.file-trigger,css:.project-file[data-file="tst"]`.
   - Touch (set `TOUCH=1`): `tap:<selector>`, `touchdrag:<selector>=><selector>` (or `=>+dx:dy`), `pinch:<factor>`. On-screen keys: `tap:.touch-key[aria-label="a"]`, `"Create block"`, `"5"`, `"Set value"`. A physical key press (`ctrl+`/`alt+`) must hide them.
   - Start view: only the schematic with visual editing on; code, waveform, top bar and gate count bar are hidden, and designs with registers run by themselves at full speed. For Step, Run or project controls open the top bar first (manual mode): `css:.app-menu-trigger,css:[data-entry="topbar"],css:.app-menu-trigger`; for the editor use `alt+1`.
   - `VIEWPORT=1280x720` sets the window size (default 1600x1000); laptop sizes are 1280x720 and 1366x768.
   - It prints every terminal value (`in:x=…`, `out:y=…`) at the start and after each click.
5. Check that the printed values are what a user expects, then Read the screenshot and look for visual problems (truncation, overlap, error banners).
6. Stop the dev server.

Example (toggle register `chip Toggle(en) -> q: q = reg(~q, en=en)`; with `en` on, `q` must flip on every Step):
`drive.mjs design.phdl Toggle 'in:en,css:button[title^="Step"],css:button[title^="Step"],css:button[title^="Step"]' out.png`

Editor tab bar at laptop width (manual regression check, layout can't be unit-tested): for `VIEWPORT` 1280x720, 1366x768 and 1600x1000, with the HDL language and each of the design and test tabs active, run
`eval:[...document.querySelectorAll(".editor-tab .tab-name")].map(n=>n.clientWidth+"/"+n.scrollWidth).join(" ")`.
Every visible name must show equal numbers (not cut off). Inactive tabs show as evenly spaced icons when space is short (0/0).

Editor sideways scroll (manual regression check): load a design with long lines, run `eval:document.querySelector('.cm-scroller').scrollLeft=150`, screenshot. Line numbers must sit on a solid background with no code showing through.

No flash on visual edits (manual regression check, needs real CSS animations): with any small design run
`wait:1500,eval:document.querySelector(".world").onanimationstart=()=>{window.replayed=true},css:.palette-button.is-port,wait:1200,eval:String(window.replayed)`.
It must print `"undefined"`; `"true"` means adding an input replays the entry fade-in on the whole schematic.

Levels: `LEVEL=beginner|normal|pro` sets the user level (default normal); `FIRST_VISIT=1` shows the level chooser instead. Every level starts with only the schematic; the menu opens the rest.

Browser tests: `cd web && npm run build && npm run e2e` (add `-- --project=firefox`). They play every puzzle by dragging wires. Run only one Playwright process at a time, two delete each other's results. WebKit does not run on Arch; CI covers it.

Wire values setting (Settings window): `input[name="wire-values"][value="auto|on|off"]`; `.schematic` has the class `hides-wire-values` while they are hidden. Default is auto: hidden above 100 wires.

Drawing speed: count `requestAnimationFrame` calls while idle and while sending `wheel` events, on `examples/10_cpu8.phdl` and on a generated chip with 400+ gates. Headless Chromium draws in software, so only compare runs on the same machine. Don't add `will-change` to the schematic: it was measured to make large chips much slower.

Opening a block (Open button or double-click) with visual editing on: the block's chip becomes the simulated chip (`.chip-select` shows its name, its inputs are clickable), and `css:.chip-home` or Backspace returns to the parent. A chip with a size but no default (`Pass[N]`) and every block with visual editing off open as the instance inside the parent (read-only inputs, a breadcrumb).

Parts: there is no build row. In a puzzle the parts sit in the puzzle card; elsewhere `.visual-palette` opens on an empty spot (double-click, right-click), with `A`, or with the menu entry `[data-entry="add"]`. Open it before clicking a `.palette-button`.
