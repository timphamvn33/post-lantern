# Add posts by schedule

Approved by the owner on 2026-12-25.

## Why
The owner plans posts by looking at days and hours and filling boxes, instead of setting posting days and a posting time.

## What
- Replaces "Add a post now" and "Posting schedule" on the Posts page.
- Choose 1 week (7 rows), 2 weeks (14) or 1 month (30), starting today. Columns are hours; 8am-10pm first, with "Show all hours".
- Every row starts ticked. An unticked row is greyed, takes no input, and is not sent. Past hours are greyed.
- A box opens a pop-up: photo or video (library or new upload), words or AI writing, date (inside the period only) and time.
- One post per box. A box is saved at once as a planned post (`DRAFT`).
- "Send the plan" moves planned posts in ticked rows to "Waiting for you".
- A post not approved by its time is not published. A day before, the owner gets an email and a notice on the page.
- Boxes are coloured by status. Holidays are named on their row.
- Plan limits (Starter 3, Pro 7 a week) apply when billing is on, with a counter.
- The automatic weekly drafts and the "Anything new?" email stop. Holiday posts stay, at 10am.
- Tone and time zone sit above the table. On a phone one day is shown at a time, as a list.

## Posting without asking
A switch, off by default, offered after the first approval; it can be turned off at any time.
When on, "Send the plan" approves posts that have no warnings. Posts with warnings wait for the owner.
A day before, the owner is told what will be posted. Holiday posts always wait for approval.

## Approaches
1. Reuse the `posts` table with `DRAFT` for planned boxes (chosen): approval, expiry and publishing already work on it.
2. A separate plan table copied into `posts` on send: two places to edit and keep in step.

## Later
"Copy last week". Removing the now unused weekly drafting function (`draftSlots`).
