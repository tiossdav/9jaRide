# Saved progress on the driver application form

Written for whoever maintains the website or the API. The driver application is the only long, multi-step form, so it is the only one wired in. The
pieces are generic (`form` is a key), so another form can use them.

## What a driver sees
* Every change is saved on the device after 0.4 s and online after 1.5 s. The line under the buttons says which: "Saving...", "Saved online, <time>",
  or "Kept on this device..." with the reason. **"Saved online" appears only after the server confirmed the latest change.**
* Refresh, close the tab, come back tomorrow, or open another device and sign in: the values, the step and the uploaded-file names come back, with a
  small notice. No question is asked unless the two copies differ.
* If the device copy and the online copy both changed, one screen asks which to continue with. The other is kept and "Switch to the other saved
  version" brings it back.
* "Start over" (confirmed) clears both copies. Sending the application deletes both.
* A document the server no longer has (a saved file that was cleaned up, or an id that was never the driver's own) is dropped from the saved form on its own
  and shown as "upload again"; everything else stays. One missing document never stops the rest of the progress from being saved.

## Where things are stored
| | What | Not stored |
|---|---|---|
| This browser (IndexedDB `9jaride-forms`, 30 days, per signed-in person) | the form without the NIN and LASDRI number | NIN, LASDRI, codes, tokens (tokens stay in sessionStorage as before), passwords, card details |
| Our server (`application_drafts`, 60 days after the last save) | the form including NIN and LASDRI, uploaded-file ids | nothing else: unknown fields are dropped |

Files are never kept in the browser: an upload is a server file id, checked to belong to the same driver. The browser copy is a convenience and can be
cleared by the browser at any time; the page says so when it cannot keep a copy.

## API (driver sign-in required, owner is always the token's user)
`GET /driver/application/draft`, `PUT /driver/application/draft {data, step, baseVersion, saveId}`, `DELETE /driver/application/draft`.
* `baseVersion` is the version the caller last saw (0 for the first save). If the stored version is newer: **409 `draft_conflict`** with the stored copy,
  nothing is written. This is what stops an older tab from overwriting a newer one.
* `saveId` makes a retry safe: repeating a save that already landed answers with that save and does not add a version.
* Fields are whitelisted with length limits; 20 KB cap; file ids must be the driver's own. Draft bodies are not logged (the audit interceptor only runs on
  staff routes).
* **A file id that is not the driver's own, or no longer exists, is refused with 422 `draft_files_missing`** and `kinds` (which documents). The website takes
  those documents out of its copy and saves again (`onMissingFiles` in `lib/draftSync.ts`), so progress is never stuck behind one bad id. `GET` also leaves
  out uploads whose file is gone.
* **An expired draft counts as gone**, for reading and saving alike (60 days after the last save). A save that starts from nothing (`baseVersion` 0) begins a
  new draft; a save based on a version of a draft that is gone gets `409 draft_conflict` with an empty copy, so the page can say so. A daily job (03:20) deletes
  drafts a day past expiry.
* Submitting an application deletes the draft in the same request; a refused submission keeps it. **The website does not send a separate `DELETE` afterwards**
  (it would only repeat what the submit already did); it just clears the copy on the device. "Start over" still uses `DELETE`.
* `PUT` allows 90 a minute per driver (the form saves at most every 1.5 s while typing); above that the answer is 429 and the form retries on its usual back-off (a 429 or 408 is retried; other 4xx answers are not).

## Behaviour worth knowing
* Requests go one at a time per form; edits made while one is on its way are sent after it, so no older request overtakes a newer one.
* A failed save retries after 2 s, 4 s, ... up to 60 s, and again when the browser reports it is online. A rejection that will never succeed (4xx) is not retried.
* A restored form never saves by itself; only a change does.
* Signing out keeps the online copy; the device copy is removed unless it holds changes the server has not received.
* Known limit: if someone clears the NIN on purpose and leaves before the server confirms, the NIN from their previous online save can come back on the
  next visit (the device copy never held it).
