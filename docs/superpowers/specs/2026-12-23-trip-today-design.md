# A trip's page for the day

Asked for by the owner on December 23, 2026: a page "for the same trip that i can use during the
day", with traffic to the airport, flight status, tracking the plane, how crowded the airport is
and its lines, and a place for boarding passes and things like extra bags. Then: "If possible
let's build integration with airlines as well".

- **The page** is `/trips/<id>/today`, made for a phone: what's next and when to leave, the
  flight, the airport, passes and receipts, then the rest of the day. A trip that's on now opens
  there.
- **Sources**, each optional, and the page says what it doesn't know rather than guessing:
  - traffic: Google's Routes API with the owner's key, from where Home Assistant says they are
    (their choice, in place of Waze); a Google Maps button always works;
  - flight status, gate and bag belt: FlightAware AeroAPI with the owner's own key (personal use
    has a free monthly amount), asked at most every five minutes;
  - the plane's position: adsb.lol, no key; the airline of a flight number: adsbdb.com, no key;
  - airport delays in the US: the FAA; security lines in the US: securitywaittimes.com, which
    says for each airport whether it's measured or an estimate, and so does the page.
- **When to leave** is the departure, less the time to be there (2 hours, or 3 abroad, which the
  owner can change), less the drive.
- **Passes and receipts** belong to a booking: pictures, PDFs and wallet passes, from the page, a
  chat or an email. All become pictures, and the phone keeps the day's page for when there's no
  signal.
- **Airlines** have no open interface for a passenger's own check-in, bags or passes, only for
  agencies and partners. So: status for every airline, their emails, and links to check in and
  add bags, with the confirmation number to copy. Alfred buys nothing.
- **Notifications** of a new departure time or gate, or a cancelled flight, which the owner asked for
  the same day. Looked at every half hour from a day before, every ten minutes in the last four hours.
- Left out: indoor maps.
