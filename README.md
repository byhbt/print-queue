# print-queue

A small LAN print-queue manager for a print shop. One computer ("PC 1") runs the server and
acts as the admin: it manages printers, batches, and jobs. Any other computer on the same
network ("PC 2", etc.) can open the same page in a browser to see the queue status (read-only).

## What it does

- Customers' print jobs are grouped into **batches** (a customer name + a set of uploaded PDFs).
- Each file in a batch tracks its page count, number of copies, orientation (portrait/landscape),
  duplex mode, status (`new` → `waiting` → `sending` → `sent`), assigned printer, and any error.
- The screen is in Vietnamese by default, with an English switch; the choice is remembered in the
  browser. Each customer card has a large color-and-text status: not printed, waiting, printing,
  done, or problem.
- The page has two sections, "New customer" (PC 1 only) and "Customer list" (the To do / Done
  tabs and customer cards).
- The admin can:
  - drop (or pick) PDF files in the "New customer" section to create a new customer; the name is
    optional (unnamed customers are numbered). Nothing prints until the Print button is pressed.
  - use Windows Explorer **Send to → Print Queue** on PC 1 to add PDFs to the queue as a pending
    customer; nothing prints until the Print button is pressed
  - drop files onto a customer card (or use "Add files") to add to that customer
  - set copies, orientation and duplex (1-sided / 2-sided) per file before printing; new
    uploads default to portrait and 2-sided, without changing settings on existing files
  - optionally choose the pages to print for a file, such as `2-3` or `1,3-5` (all pages are
    printed by default); see "Page ranges" below
  - print a whole customer or a single file on the default printer, or press **▾** next to the
    Print button to pick another printer for that customer only
  - print the stapling list before a customer's files (ticked automatically when the batch print has
    more than one file and nothing from that customer is still printing; the operator's own tick or
    untick is kept until the page is reloaded): a separate one-sided sheet is
    sent first, with a Vietnamese table of queued files in order, selected PDF pages per copy,
    copies, physical sheets per copy and in total, orientation, print sides and blank sides.
    The table's total row shows physical document sheets, excluding the list. It also shows the
    date and time it was sent to print ("Ngày giờ gửi in", PC 1's clock at the PRINT press), which is
    not proof of when, or whether, the paper came out
  - under "Settings": choose the default printer and hide printers that are not used
  - stop a batch that is waiting to print, or send a finished batch back to the queue
  - reorder batches ("Serve first"; "Later" is under "More")
  - delete a file or an entire batch (both ask for confirmation)
  - under "Settings": change the price per sheet, or add a customer without files
- Jobs are dispatched automatically: once a file is marked `waiting`, the server sends it to the
  assigned printer as soon as that printer is idle (its Windows print queue is empty).
- A live price estimate (physical sheets × price per sheet) is shown per batch; the price is editable
  and remembered in the browser via `localStorage`. **The existing saved price is now interpreted per
  sheet, rather than per printed side**; verify it in Settings after upgrading. A two-sided 11-page
  file uses 6 sheets per copy (11 PDF pages plus one blank back); a one-sided 11-page copy uses 11
  sheets. Two duplex copies at 300 đ per sheet cost 12 × 300 = 3,600 đ.
- The optional list costs one extra physical sheet, **excluded from the displayed estimate**.
  The operator decides how to handle that cost. It is not included in customer file totals.
- A list covers only the `new` files queued by that batch print, not previous or future prints.
  The app reserves that printer for the listed files until they are sent; other printers remain
  usable. Stop, print failure, or restart invalidates the list: discard any printed list and
  select the option again when retrying the remaining files. A job already being sent may still
  print after Stop. The app cannot cancel or verify paper already in the printer.
- Lists use a system Unicode font (Arial on Windows). Unsupported characters or a list that does
  not fit on one legible page are reported before anything is queued; split large lists into
  smaller customer batches. PDF pages per copy, physical sheets per copy and total sheets across
  all copies are labeled separately; an odd two-sided copy adds a blank back. Sheet totals exclude
  the list itself.
  Sheet counts assume each file starts on a new sheet and the printer
  honors the requested copies and one-/two-sided settings. External print jobs or printer/driver
  settings can affect physical output; check the pile before stapling.
- The printer list at the top shows only printers that are available and not hidden; disconnected
  printers and their status remain visible in Settings, where they can also be hidden. The default
  printer and hidden printers are saved on PC 1 in `queue.db`. The app never switches to another
  printer by itself: with no default set, or when the chosen printer becomes unavailable or hidden,
  printing is disabled until a printer is picked. Printing on a printer other than the default asks
  for confirmation. The list at the top is for status only. A pick made with a customer's **▾**
  applies to that customer's batch, per-file prints and stapling list, does not change the saved
  default, and lasts until the default is changed or the page is reloaded.
- The "Done" tab lists customers by their latest send to the printer, newest first (customers sent
  before send times were recorded come last). "Sent" means the job was handed to the printer, not
  that paper came out.
- On startup, any file left in `waiting`/`sending` state is reset to `new`, so nothing resumes
  printing by surprise after a restart.

### Page ranges

Every file prints all its pages by default. Ticking "Print only some pages" on a file shows a
"Pages" box; unticking it goes back to all pages. While ticked, an empty box blocks printing. The
selection is saved with the file and editable only while it is not
printing. Use page numbers and ranges separated by commas, within the file's page count, in
increasing order without repeats or overlaps (`3,1`, `5-3` and `1-3,3` are rejected, as are pages
past the end). While the box holds an invalid value, that file cannot be printed. Only the selected
pages count towards price, blank backs, sheets and the stapling list. Two-sided printing treats the
selection as one continuous document, so `1,3` prints page 3 on the back of page 1.

### Windows Send to

On PC 1, run `install-send-to.bat` once from the installed app folder for the current Windows user.
Start Print Queue, then in Explorer select PDF files, right-click and choose **Send to → Print
Queue** (on Windows 11, choose **Show more options** first). The files passed to the helper in one
go become one new pending customer (numbered like any unnamed customer), with the usual defaults:
portrait, 2-sided, 1 copy. The queue then opens in the browser. **Nothing is printed** until you
press PRINT. Files are listed in name order.

The installer, the right-click shortcut and the helper have **not yet been tested on Windows**
(Windows PowerShell 5.1). Try it with a few test files first.

- Each run of the helper makes its own customer. Whether Explorer passes a whole multiple selection
  to one run is unverified, so one customer is not guaranteed: check the queue after sending. If a
  selection was split into several customers, delete them and drop the files onto the page instead.
- Very large selections can exceed the Windows command-line length limit (the longer the folder
  path and file names, the fewer files fit), and Windows may then refuse to start the helper. Send
  fewer files, or drop them onto the page.
- Only PDFs up to 100 MiB each, at most 500. If any file is not one, or cannot be copied or read,
  **nothing** from that selection is added and a message says why. Original files are never changed.
- If Print Queue is not running, a message says so and nothing is kept waiting; start it and send
  the files again.
- If the message says the result is unknown (for example the server stopped answering), check the
  queue before sending the same files again, to avoid a duplicate customer.

This works only on PC 1, where the server runs, on the default port 3000; other LAN computers cannot
use it. During a send the PDFs are briefly copied into `.sendto-intake` in the app folder, which
must be writable. A copy is normally removed immediately, but can remain after an unknown result or
an interrupted send. Those copies are customer data and are never imported later by themselves;
delete leftovers as part of normal shop cleanup. No folder is monitored.
If the app is moved, run the installer again; delete `Print Queue.lnk` from the current user's
`shell:sendto` folder to uninstall the shortcut.

### Printing modes

- **Simulated printing (default):** files are just marked `sent` without being sent to any real
  printer. Useful for trying out the UI/workflow without touching hardware.
- **Real printing:** set the environment variable `REAL_PRINT=1` before starting the server. This
  requires the optional [`pdf-to-printer`](https://www.npmjs.com/package/pdf-to-printer) package
  and only works on 64-bit Windows. The real-print launcher also downloads and verifies a pinned
  official SumatraPDF pre-release build; its print-settings path sets the selected per-file
  orientation on the Windows print job and fits the page to the printable area. No printer
  defaults are changed.
- **Orientation:** choose Portrait or Landscape per PDF before printing. Each uploaded PDF has one
  orientation setting; split a PDF with mixed portrait and landscape pages into separate files
  before upload.

### Printer discovery

- On Windows, the server polls the system's printers every 5 seconds via PowerShell
  (`Get-Printer` / `Get-PrintJob`), filters out virtual printers (OneNote, Adobe PDF, "Print to
  PDF", XPS, fax), and reports a printer as available unless its status matches a known "bad"
  state (offline, paper jam/out, door open, out of toner, paused, needing attention, etc.).
- On other platforms, printer polling is skipped and two demo printers are shown instead (one
  available, one offline) so the UI can still be exercised.

## Tech stack

- **Server:** plain Node.js (`node:http`), no web framework.
- **Database:** SQLite via Node's built-in [`node:sqlite`](https://nodejs.org/api/sqlite.html)
  module (`DatabaseSync`) — no external database driver. **Requires a recent Node.js version
  that ships `node:sqlite`** (Node 22.5+, stable since Node 23; this project was built/tested
  against Node 26).
- **PDF handling:** [`pdf-lib`](https://www.npmjs.com/package/pdf-lib) to read PDF page counts and
  create lists, and [`@pdf-lib/fontkit`](https://www.npmjs.com/package/@pdf-lib/fontkit) to embed
  a Unicode system font.
- **Real printing (optional):** [`pdf-to-printer`](https://www.npmjs.com/package/pdf-to-printer),
  loaded dynamically only when `REAL_PRINT=1` (Windows only).
- **Frontend:** a single static `index.html` with inline vanilla JavaScript — no framework,
  bundler, or build step. It polls `GET /state` every 2 seconds and re-renders the page.

There is no `package.json` in this repository; dependencies are installed ad hoc (see below).

## Project structure

```
server.mjs        Node HTTP server: batches/files API, SQLite storage, printer polling/dispatch
cover.mjs         Single-page stapling list generation and sheet accounting
index.html         Static frontend (served at "/"), polls /state and renders the queue UI
start.bat          Windows launcher for simulated printing (installs pdf-lib if missing)
start-real.bat      Windows launcher for real printing (installs pdf-lib + pdf-to-printer,
                    verifies the pinned SumatraPDF engine, sets REAL_PRINT=1)
uploads/            Uploaded PDFs, stored as <uuid>.pdf (local runtime data; ignored by git)
queue.db            Local SQLite database, created/migrated at startup; ignored with sidecars
```

## Setup

This repo has no `package.json`/lockfile, so install the dependencies manually (or let the
`.bat` scripts do it for you on Windows — see below):

```bash
npm install pdf-lib @pdf-lib/fontkit
# only needed on Windows if you want real printing:
npm install pdf-to-printer
```

## Upgrading without losing shop data

Stop the server, then extract the release files over the existing application without deleting or
replacing `queue.db` or the `uploads/` directory. For a fresh application directory, copy both from
the old installation before the first start if you want to keep the queue. The release does not
include shop data; if no database is present, startup creates a new empty one.

## Running

Simulated printing (safe to run anywhere, nothing is sent to a real printer):

```bash
node server.mjs
```

Real printing (Windows only, actually sends jobs to installed printers):

```text
Run start-real.bat
```

The launcher is required for landscape jobs: it provides a pinned SumatraPDF build that applies
the requested orientation to the job's printer DEVMODE. To launch the server manually, set
`REAL_PRINT=1` and `SUMATRA_PDF_PATH` to the verified executable under `.print-runtime` first.
Before relying on it at the shop, print a synthetic landscape PDF and confirm the printer's job
properties show Landscape and the page fills the sheet; this path cannot be verified without the
shop's Windows driver and printer.

On Windows you can instead double-click one of the provided scripts, which install missing
dependencies automatically and then launch the server:

- `start.bat` — simulated printing
- `start-real.bat` — real printing (sets `REAL_PRINT=1`)

Once running, the server listens on port `3000`:

- On PC 1 (the machine running the server), open **http://localhost:3000** — this is the only
  client recognized as "admin" (based on connecting from `localhost`/loopback), which is required
  to control printing (`/action`) and view/download uploaded PDFs (`/file/:id`).
- From any other machine on the same network, open `http://<PC-1's-LAN-IP>:3000` (the server
  prints this address to the console on startup) to get a read-only view of the queue — note,
  however, that the API does not actually restrict who can create batches or upload files (see
  "API overview" below), so any client on the network can call those endpoints directly even
  though the UI only exposes them when it believes itself to be admin.

## Build / test

There is no build step, linter, or CI configuration. Run
`node --test tests/cover.test.mjs tests/print-options.test.mjs` for the synthetic cover/queue tests
and per-job print-options tests. The queue tests use an isolated temporary database and mock
printer; none of these tests exercise a real printer. For manual checks, copy the application files
to an isolated directory and use synthetic data; never start the test server against the shop's
database.
The Copilot app repository configuration provides manual dependency installation and test scripts;
it deliberately does not start the server against the repository database.

## API overview

All endpoints are served by `server.mjs` directly (no router/framework):

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Serves `index.html` |
| `GET` | `/state` | Returns current batches/files, printer list, admin flag, and real-printing flag as JSON |
| `GET` | `/file/:id` | Returns a PDF file (admin/localhost only) |
| `POST` | `/batch?customer=` | Creates a new batch; an empty name is stored as `#<number>` |
| `POST` | `/upload?batch=&name=` | Uploads a PDF (raw request body, max 100 MB) |
| `POST` | `/action` | Performs a queue action; JSON body `{ action, id, printer, orient, duplex, copies, cover }` with `action` one of `print`, `printAll` (optional Boolean `cover`), `stop`, `again`, `set`, `urgent`, `later`, `removeFile`, `removeBatch`, `defaultPrinter` (`{ printer }`), `hidePrinter` (`{ printer, hidden }`) |

All mutating requests (`/upload`, `/action`, and `/batch`) require an `x-app: 1` header. Only
`/action` and `GET /file/:id` additionally require the request to come from the recognized admin
client (loopback address + `localhost` host header) — `/batch` and `/upload` do **not** check
`admin`, so any client on the LAN that sends the `x-app` header can create batches and upload
files, not just PC 1.
