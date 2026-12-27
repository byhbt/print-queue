# AGENTS.md

Guidance for AI coding agents (and humans) working in this repository.

## Project overview

`print-queue` is a tiny LAN print-queue manager for a print shop, built as a single Node.js
server (`server.mjs`), a cover-sheet helper (`cover.mjs`), and a single static HTML page (`index.html`). One machine ("PC 1") runs
the server and is treated as the admin console; other machines on the LAN can load the same page
read-only. There is **no package.json, no build step, no bundler/framework, no linter, and no
CI configuration** in this repo. Full behavioral details are in `README.md`.

## Print-shop workflow and operator UX

- The PC 1 operator handles many students/customers in sequence. Keep intake and printing
  quick, obvious, and low-click; avoid adding steps that make the operator manage each PDF
  separately when a whole customer batch can be handled together.
- A batch represents one customer and can contain multiple PDFs. A new drop creates a new
  customer batch; more files can be added to an existing batch. Uploading files does not
  start printing. The prominent batch **PRINT** action queues all of that batch's `new`
  files to the selected available printer in one action.
- Copies, orientation, and duplex are set per file while its status is `new`. Preserve
  those settings when printing a batch; do not silently apply one file's settings to the
  other files.
- Printing is explicit: files move from `new` to `waiting` only after a print action, then
  the dispatcher sends waiting files to an idle printer (`sending`, then `sent`). A failed
  print returns the file to `new` with an error. `sent` means the print call completed (or
  simulated printing marked it complete), not that paper output was independently verified.
- Preserve the large, clear Vietnamese-first interface, English switch, and status labels
  that use both color and words. Do not rely on color alone for queue states or errors.
- Keep current behavior distinct from future ideas: customer batches and PDFs are managed
  by the PC 1 operator; other LAN clients are read-only in the UI. Do not imply that
  students have individual accounts, direct self-service access, or payment processing.

## Layout

```
server.mjs        Entire backend: HTTP server, SQLite schema/queries, printer polling + job
                   dispatch loop, request routing/handlers (no router library).
index.html         Entire frontend: inline <style> + inline <script>, no separate JS/CSS files.
cover.mjs          Unicode single-page stapling list and sheet accounting.
tests/cover.test.mjs Isolated synthetic cover and print-queue tests.
start.bat          Windows launcher, simulated printing; installs PDF dependencies if missing.
start-real.bat      Windows launcher, real printing; installs PDF and printer dependencies, sets
                    REAL_PRINT=1.
uploads/            Runtime data: uploaded PDFs as <uuid>.pdf. Currently committed to git.
queue.db            Runtime data: SQLite database file. Currently committed to git.
```

All of the above (`server.mjs`, `index.html`, the `.bat` scripts, `queue.db`, and `uploads/*.pdf`)
are tracked in git, including `queue.db` and the sample PDFs under `uploads/` — don't assume
they're generated/gitignored artifacts; check `git ls-files` before changing how they're
tracked.

## How to run / verify changes

```bash
npm install pdf-lib @pdf-lib/fontkit  # required; no package.json tracks these
node --test tests/cover.test.mjs     # isolated synthetic PDFs and mock printer
node server.mjs              # simulated printing, listens on :3000
REAL_PRINT=1 node server.mjs # real printing (Windows only; needs `npm i pdf-to-printer`)
```

The automated tests use an isolated temporary database and synthetic PDFs. For manual checks:
- Never start the server from the repository root for testing: it opens `queue.db` and resets
  `waiting`/`sending` files to `new` on startup. That database and the PDFs in `uploads/` may
  contain customer data.
- For manual checks, copy only the needed application files (such as `server.mjs` and
  `index.html`) into an isolated temporary directory and run there. Let it create a fresh
  database/uploads directory, and use synthetic PDFs and customer names; do not copy the
  repository's `queue.db` or uploaded PDFs into the test directory.
- Use simulated printing, not `REAL_PRINT=1`, for workflow checks. Exercise a synthetic
  multi-file customer batch, set per-file copies/orientation/duplex, press the batch PRINT
  action once, and watch `/state` reflect `new → waiting → sending → sent`.
- Treat `queue.db` and `uploads/*.pdf` as potentially sensitive customer records even though
  they are currently tracked in git. Do not read out, copy, attach, publish, or include their
  contents, customer names, or identifying metadata in documentation, examples, logs, tests,
  commits, or releases. Do not change their tracking as part of documentation work.
- If you change printer logic, remember it's effectively untestable off Windows except through
  the two hardcoded demo printers (`Demo printer A`/`Demo printer B`) used on non-Windows
  platforms — real polling only runs when `process.platform === 'win32'`.

## Requirements / environment gotchas

- **Needs a Node.js version that ships `node:sqlite`'s `DatabaseSync`** (Node 22.5+; stable
  since Node 23). Don't assume older Node runtimes work.
- **No `package.json` exists.** Dependencies (`pdf-lib`, `@pdf-lib/fontkit`, and optionally
  `pdf-to-printer`) are expected to be installed ad hoc — the `.bat` scripts install them
  on demand by checking for their folders under `node_modules`. If you add
  a new dependency, update both `.bat` scripts' install checks (and consider whether a
  `package.json` is now warranted — but don't add one unprompted, since the project currently
  works without it).
- `pdf-to-printer` is loaded with a dynamic `await import('pdf-to-printer')`, gated on
  `process.env.REAL_PRINT === '1'`, so the app must keep working (simulated) when that package is
  not installed at all.
- Printer polling (`Get-Printer`/`Get-PrintJob` via `execFile('powershell.exe', ...)`) is
  Windows-only and guarded by `process.platform === 'win32'`; don't assume it runs elsewhere.

## Code conventions actually used here

- **ES modules**, `.mjs` extension, top-level `await` used freely (e.g. the conditional
  `pdf-to-printer` import).
- Semicolons used consistently; single quotes for strings.
- Prefer `const`; use arrow functions for small/local helpers (`run`, `all`, `pdfPath`, `send`,
  `printerList`, etc.) defined close to first use rather than extracted into separate files.
- Very terse, single-letter/short parameter names are the norm in hot paths (e.g. `f` for a file
  row, `p` for a printer, `b` for a batch, `a` for args) — matches the existing dense style;
  don't feel obligated to rename to fully descriptive names when making small edits, but keep
  intent clear with a comment if a change isn't obvious.
- SQL is written as inline template/plain strings passed straight to `db.prepare(...).run(...)`/
  `.all(...)` — no ORM, no query builder, no migrations system. If you need a schema change, add
  it to the `CREATE TABLE IF NOT EXISTS` / follow-up `exec()` block at the top of `server.mjs` in
  a way that's safe to re-run against an existing `queue.db` (e.g. `ALTER TABLE ... ADD COLUMN`
  guarded appropriately, since SQLite doesn't support `IF NOT EXISTS` for columns the same way).
- Comments are sparse and used only to explain *why*, not *what* (e.g. "nothing prints by
  surprise after a restart", "open to left: flip on the long edge..."). Follow that density —
  don't add verbose comments restating code.
- The shop owner is not technical: keep text and buttons large, and label status with both color
  and words. Every visible string goes in both `vi` (default) and `en` in the `T` table in
  `index.html`. Server errors stay English and are translated by `explain()` matching their text,
  so update it when you add or reword one.
- The frontend (`index.html`) uses small helper functions (`$`, `el`, `button`) instead
  of a templating library; new UI should follow the same direct-DOM-manipulation style rather
  than introducing a framework.
- No React/JSX, no CSS framework — styling is a single inline `<style>` block with short,
  utility-ish class names (`.drop`, `.free`, `.busy`, `.on`).

## Architecture / security notes

- "Admin" access is determined per-request in `server.mjs` by checking the request's remote
  address is loopback (`127.0.0.1`/`::1`) **and** the `Host` header is `localhost`/`127.0.0.1`.
  This is intentionally simple (trusts "only the machine running the server can be admin") — it
  is not real authentication, and it is **only enforced on `/action` and `GET /file/:id`**.
  `/batch` and `/upload` only require an `x-app: 1` header (a lightweight anti-CSRF guard, not an
  admin check), so any client on the LAN can create batches and upload files directly via the API
  even though the UI hides those controls unless it believes itself to be admin. Be careful not
  to weaken any of these checks when touching routing code, and don't assume `/batch`/`/upload`
  are admin-restricted if asked to change the network-exposure model — if that's the intent, the
  `admin` check needs to be added to them.
- `/action` is the single mutation endpoint for all queue operations; it's a plain
  `if/else if` chain keyed on `action` in the `act()` function. Follow that pattern for new
  actions rather than adding new endpoints.
- The job dispatch loop (`setInterval(..., 1000)`) sends at most one waiting file per idle
  printer per tick, gated by a `lastSent`/`polledAt` timestamp check to avoid racing the 5-second
  Windows printer poll. Any change to polling/dispatch timing should preserve that ordering
  guarantee (don't double-dispatch to a printer that's already mid-job).
- On every server start, any file left in `waiting`/`sending` status is reset to `new` — this is
  intentional (jobs should never silently resume after a crash/restart) and should be preserved.
- PDFs are addressed purely by their generated UUID (`<uuid>.pdf` under `uploads/`); there's no
  path traversal risk from filenames since `name` is only used for display, not file paths.
