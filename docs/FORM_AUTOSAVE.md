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
* Submitting an application deletes the draft in the same request; a refused submission keeps it.

## Behaviour worth knowing
* Requests go one at a time per form; edits made while one is on its way are sent after it, so no older request overtakes a newer one.
* A failed save retries after 2 s, 4 s, ... up to 60 s, and again when the browser reports it is online. A rejection that will never succeed (4xx) is not retried.
* A restored form never saves by itself; only a change does.
* Signing out keeps the online copy; the device copy is removed unless it holds changes the server has not received.
* Known limit: if someone clears the NIN on purpose and leaves before the server confirms, the NIN from their previous online save can come back on the
  next visit (the device copy never held it).
