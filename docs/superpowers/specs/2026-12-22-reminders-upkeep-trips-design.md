# Reminders, upkeep and trips

Asked for by the owner on December 22, 2026: reminders from chat or voice, upkeep for the
things they own, and whole trip management, "where Alfred can build complete UI pages for my
upcoming trips".

## Reminders

- A reminder is a line of text, a time and, if it repeats, every so many days, weekdays, weeks,
  months or years. At its time it's sent to the phone as it is, with no model involved, so it's
  on time even when Ollama is busy. One missed while Alfred was off is sent once it's back.
- "Every Sunday evening, tell me what's on next week" needs Alfred to do something, so that's a
  scheduled prompt, which chat can now make too.

## Upkeep

- A product now has a purchase date and a warranty date, and needs no manual.
- An upkeep task belongs to a product: every so many days, weeks, months or years. When it's due
  Alfred notifies at 9:00, and again each week until it's marked done, which sets the next date
  from the day it was done.
- After saving a manual, the model reads its upkeep pages and suggests tasks with their pages.
  Only an interval that the page states is kept.

## Trips

- A trip has a destination, dates, bookings and page sections. Bookings come from booking emails
  (off until switched on, read like shipping emails), from chat, or by hand.
- **The page** is `/trips/<id>`: a photo, the weather, every day with its bookings and ideas,
  places to see and eat, a packing list to tick, and good things to know.
- **Alfred builds it** in steps written in code, each one small question to the model: the
  photo (Wikipedia), the weather (Open-Meteo), web research, then one section at a time. A 26B
  model can't be trusted with a whole page of HTML; it can fill one well-described section.
- Alfred adds or changes any section from chat, as text, a list of places or a checklist.
  Rebuilding replaces what the builder made and keeps what was asked for in chat.
- A push goes out a day before each flight or train.
- **Checked against the calendar** (asked for on December 23: "checked with both gmail and google
  calendar and it should confirm the details when in doubt"). Bookings are matched to events by
  number, name or place, in code; the model only reads events that match nothing. What the two
  disagree on, or neither says, is a question with its answers, kept once settled.
- Left out: booking or paying for anything, sharing a trip, and an embedded map.
