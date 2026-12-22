# Packages, Google Drive and manuals

Asked for by the owner on December 22, 2026: package tracking, Paperless, and a place for the
manuals of things they own, so they don't have to find the exact model's manual each time.
They then swapped Paperless for Google Drive.

## Packages

- Off until switched on in Settings, Packages, as it reads mail on its own.
- Every half hour Alfred looks in Gmail for shipping emails it hasn't read, and the default
  model picks out the shop, items, carrier, numbers, status and expected day. Numbers and days
  that aren't in the email are thrown away, so none can be made up.
- An email belongs to a package by tracking number, then order number, then the only open
  package from that shop. The newest email decides the status.
- "What's arriving today?" is answered from the list. A push goes out when something is
  delivered, but not for emails from before it was switched on.

## Google Drive

- One more permission on the Google accounts, `drive.readonly`: look and download, never change.
  Accounts connected before it need reconnecting, and Settings says so.
- `drive_search` uses Drive's own search of names and contents, in every account.
- `drive_read` exports Docs as Markdown, Sheets as Excel and Slides as text, downloads the rest,
  and reads them the way uploads are read.

## Manuals

- `manuals_save` needs only the product and exact model: Alfred searches the web, tries the PDFs
  it finds and those the pages link to, and keeps the first proper manual that names the model.
  It also takes a web address or a file. (At first the model did the searching; a small one
  didn't.)
- `manuals_find` answers from the saved copy: the pages that best match the question, with
  their numbers, as a whole manual is far bigger than the model's context.
- Settings, Manuals lists, adds and removes them. The files are ordinary uploads.
