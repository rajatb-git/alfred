# Status report

What Alfred can do now, what still needs a look from you, and what's known to be off. How to set each part up is in `docs/setup.md`.

## Waiting on you

- **Turn on Drive and contacts:** turn on the Google Drive API and the People API in your Google Cloud project, then press **Reconnect and tick it** under each account in Settings, Accounts.
- **Add a Google Maps key** in Settings, Connections, for places, drive times and YouTube descriptions. The steps are in `docs/setup.md`.
- **Add a TMDB key** in Settings, Connections, for films and series. It's free, and the steps are there.
- **Try these for real.** They've only been tested against pretend versions:
  - contacts, places and drive times;
  - the Uber and Lyft buttons, on your phone;
  - iCloud Mail, with your own account. It works with a real mail server here, but not yet with Apple's;
  - bills, returns, tax forms and unanswered email, on your own mail: tell me about any it misses or gets wrong;
  - Google Drive, package tracking, trips from your email, and Proxmox;
  - a trip's page for the day: the traffic needs a Google Maps key and your phone's location in Home Assistant; gates, delays and their notifications need a FlightAware key. The steps are in `docs/setup.md`;
  - the Android app, which has only run on a pretend phone: the power button, "Hey Alfred" with your voice, your car, and what listening does to the battery;
  - talking hands-free on your phone: whether Chrome hears you well, and whether he waits long enough before he answers;
  - home habits, on your own Home Assistant's two weeks of history;
  - the voice assistant on your Home Assistant speaker: how long answers sound, and whether a slow model answers within the 3 minutes it waits;
  - shortcuts, sharing and the keyboard on your phone.
- **The power button that stopped waking Alfred** on December 30: the cause isn't known yet. Install the newest version of the app, press **Send what happened** at the bottom of it, and give me the text. Android keeps why an app ended, so it may cover that day too.
- **"Get holdings didn't work":** the cause isn't known. Expand that row in the chat and send me what it says.
- **Robinhood is on hold.** Robinhood's sign-in only accepts addresses it knows, and only Robinhood can add yours.

## What Alfred does

- **When something breaks.** A message without a connection stays and can be sent again. A reminder stays until it has reached you, and says when it was for if that's late. An answer that was cut off says so, in the chat, out loud and in a notification. What you answered on one device shows on the others.
- **A day of flying.** The card over a new chat, Today and the trip's page agree on your flight as it is now: how late it is, which day it leaves, when to leave for the airport, and the gate once you're there. A change of planes that's too short, a cancelled flight, or one he can't check is said at the top.
- **Chat.** Several models, files and pictures, web research with sources, search, archive and undo, queued messages, read aloud and dictation. A reply that seems stuck says so after 90 seconds.
- **Your phone's assistant.** An Android app that puts Alfred where Gemini is: hold the power button, or say "Hey Alfred", talk, and he answers out loud. He comes up on a card over your screen, which goes dark and blurred behind it, with a light that moves with your voice and his. "Navigate to home" starts Google Maps. He also calls, texts (read back first), sets alarms and timers, plays music, opens apps, and changes the volume, flashlight and do not disturb. He has a British voice of his own, made on the phone. He tells you what he found and doesn't read it out: the answer first, in two or three sentences with round numbers. "Give me the details" gets all of it, and "exactly" the exact numbers. You choose when he listens: off, while the screen is on, while charging or in the car, or always. He tells you in a sentence what your messages are about, WhatsApp's too, and reads one word for word only when you ask. He answers them after you say yes. When the phone rings he stops, does what you'd just said yes to, and tells the message again after the call. "What's the next step?" goes on from what he said before, for ten minutes. "Send Dave a WhatsApp saying happy birthday" opens it in WhatsApp, where you press send. If you let him, he looks at your screen when you ask "what's this?". Only a plain yes sends or unlocks anything, and never on a locked phone. You get a notification when there's a new version of the app, which is about 125 MB with his voice in it. How to install it is in `docs/setup.md`.
- **Times** on mail, calendar and home cards are written as everywhere else in Alfred: "2:00 PM", or "14:00" if your phone or browser is set to 24 hours.
- **A link to a deleted chat** says that Alfred doesn't have that chat, and opens a new one.
- **The back button on your phone** closes the chat list, the search, a research answer's sources or hands-free talking, and leaves you on the page you were on.
- **Hands-free talking.** Tap the gold button in the empty message box, or open **Talk to Alfred** from the phone's icon. You speak, he answers out loud and listens again. He asks before anything that needs your OK, and only a plain yes does it. "That's all" ends it. Chrome sends what you say to Google to turn it into text, as it does for dictation.
- **Home habits.** Off until you turn it on in Settings, Home habits. He finds what you do at home at about the same time most days, and offers to automate it. Nothing is made until you press the button, and Undo takes it away again.
- **That's wrong.** The thumbs-down (on a phone, the word "Wrong") beside a bill, return, tax form or unanswered email takes it off the list. He keeps the email as an example for the next ones. If only part was wrong, say what, and he reads it again.
- **Your week in money.** From Today: what each account did in a week, what you spent against the week before, and the bills of the next seven days. Its switch sends it on Sundays at 9. The first comparison comes a week after this version is installed, and spending waits for Plaid.
- **What matters today.** A card floats over each new chat with the one or two things that matter most to you right now, out of everything Alfred knows of your day, or with nothing when nothing needs you. Your model weighs each thing, by what it knows about you. A flight today and a weather warning always come first: whether it's late, both airports' delays and weather, and a button to ask him whether to change it. It's looked at again every minute. After half an hour away, the app opens on a new chat.
- **Today.** One page with your weather, calendar, travel, to-dos, bills, packages, unanswered email, last days to return things, tax forms, portfolio and yesterday's spending. It leaves out what has nothing to say. Turn on its notification at the bottom of the page.
- **iCloud Mail.** Searched and read next to Gmail, and bills, packages, trips and the rest are found in it too. Alfred can't send from it or change it.
- **Time to leave.** For calendar events with an address: "Leave by 9:05 for Dentist", by the traffic from where you are. Turn it on at the bottom of Today. Not yet tried with a real Google key.
- **Birthdays.** From your Google contacts, on Today and as a notification a week ahead.
- **Card watch.** In Settings, Spending: double charges, subscriptions that send no email, and refunds that didn't come two weeks after you sent something back. Needs your cards connected.
- **Check-up.** In Settings, Models: tries a model on about 50 everyday requests with pretend accounts, and lists what it got wrong.
- **Returns.** The last day something can go back, from your order emails or because you told Alfred, with a reminder three days before. Many shops leave the day out of their emails.
- **Tax forms.** Which W-2s and 1099s are here and which are missing, starting with whoever sent you one last year. You're told when one is ready, corrected or late. No tax advice.
- **Unanswered email.** Questions you haven't answered in the last three weeks, and people who haven't answered you after three days. Alfred can write the reply, and you approve it.
- **Google.** Mail, calendar, to-dos and Drive in every connected account. Drive is read-only: Docs, Sheets, Slides, PDFs, Word, Excel and text.
- **Manuals and upkeep.** "Save the manual for my espresso machine, a Breville BES500" finds and keeps the right one; questions are then answered from its pages. Each product can have its purchase date, its warranty and upkeep that comes round, such as descaling every 3 months. Alfred notifies you at 9 in the morning when something is due, and each week until you say it's done.
- **Reminders.** "Remind me at 6 to take the bins out", in a chat or out loud, once, repeating, or only on certain days. You can change one, and undo removing it. If the day or time he worked out is one you didn't say, he has to look again or ask you. Out loud he tells the time that's really stored. They're sent on time even when the model is busy or off.
- **Trips.** Bookings from your email, your calendar, a chat or by hand, and a page for each trip that Alfred builds: photo, weather, every day with its bookings and ideas, places to see and eat, a packing list to tick, and good things to know. Ask in a chat to add or change any part. You get a notification a day before a flight, train or boat.
- **The day of a trip.** Open a trip and pick **On the day**: when to leave, your flight, the airport, your boarding passes, then the rest of the day.
- **Packages.** Off until you turn it on in Settings, Packages. Reads shipping emails every half hour, answers "What's arriving today?" and notifies you on delivery. The cross beside a package removes a wrong one.
- **What to watch.** Keep the films and series you watch, on a page of their own or by telling Alfred: "We finished season 2 of The Bear, loved it". He says which episode is next and which of your services has it. Once a day he looks for news and tells you only what matters: a new episode when you're caught up, a new season, a series that's cancelled, or a film you want that you can watch now. His recommendations come from what you loved, say why, and leave out what you've seen or turned down. **Show me others** brings the next ones. A wrong tap can be undone right away, and **Haven't seen it** takes a title out of Seen later. It needs a free TMDB key, in Settings, Connections.
- **Everyday questions.** Places near you, how long a drive takes, people in your contacts, sums and conversions, the time elsewhere, sports scores, and a shopping list in Google Tasks.
- **Weather.** Now, by the hour and 10 days ahead, for where you are or any town or airport, with US weather alerts.
- **Bills.** Off until you turn it on in Settings, Bills. What's due, what you subscribe to and what it comes to in a month. Marking one as paid can be undone.
- **Home.** Everything in Home Assistant, and Alfred can be its voice assistant. You approve by saying yes; anyone near the speaker can.
- **Proxmox.** What's up, how full the storage is, backups, starting and stopping. Its token could also delete backups, as Proxmox ties that to making them; Alfred has no tool for it.
- **Portfolio.** The Portfolio Dashboard, and three trading skills (stock analysis, market news, bubble risk).
- **Notifications.** Frigate, the Portfolio Dashboard and any other MQTT topic, sorted by your plain-word rules. If the model can't answer within a minute, a notification is sent as it came.
- **Scheduled prompts.** Daily, on weekdays, weekly or hourly. Each can stay quiet unless something needs you. One missed while Alfred was off runs once when it starts.
- **Phone.** Install it from Chrome for shortcuts, sharing and notifications.
- **Infrastructure.** Settings shows what Alfred uses and what it's connected to; debug mode adds a small live panel.

**What asks first:** sending and changing mail, changing the calendar, deleting a to-do, locks, the alarm, garage doors, turning a machine off, and removing a whole trip. Robinhood asks for nothing, as you chose.

## Known issues

- **Small models.** Alfred only loads the tools a message needs, and models under about 2B often don't ask for them. A small Gemma 4 picked the right ones for 24 questions out of 27; it took car insurance and a boiler guarantee for questions about the house. Adding "in my Drive" helps.
- **Memory.** If Ollama gets killed, lower **Context size** in Settings, Models.
- **A slow first answer.** Ollama unloads a model after five idle minutes, and the next question waits while it loads. `OLLAMA_KEEP_ALIVE=-1` on the Ollama machine keeps it loaded, and keeps the graphics card's memory in use.
- **His voice on the phone** sometimes gets a digit of a phone number wrong, so look at the screen when you text a number and not a name. It can't pronounce other languages.
- **Scans.** A manual or Drive file with no text in it can't be read.
- **Sites that block programs.** Some makers' sites, such as Ninja's, don't let Alfred download a manual. It gives you the link to open in your browser, and you add the PDF yourself.
- **Notifications need HTTPS**, so they work at your domain but not at a plain `http://` address.
- **Search.** Finding manuals needs SearXNG, Brave or Tavily. Trip pages are better with one.
- **Stopping at once.** Stop pressed before a reply has begun puts your message back in the box. In a new chat, that chat stays in the list.

## Latest: what your cards were used for

- **Set it up** in Settings, **Spending**: a free Plaid account, its two keys, then "Connect a card" for Capital One and for the Robinhood Gold Card. You sign in on Plaid's page or the bank's own, never in Alfred.
- **Ask:** "What did we spend on dining this month?", "How much at Costco last month?", "Set a grocery budget of 600", or "Costco should count as groceries". The answer comes with a card showing each category and purchase.
- **Budgets:** a notification the first time a category goes over in a month.
- **What isn't counted:** paying the card itself, transfers and cash back. Refunds are taken off.
- **Who sees it:** Plaid does, as well as your bank. Alfred asks only to read transactions, and your own model does the answering.
- **Not tried with a real bank yet.** It's built from Plaid's documentation, and tested against a stand-in for Plaid.

## Before that: which changes are live

- **The version is now the pull request:** 0.13.0 has everything up to #13, and 0.13.1 has one more change after it. It used to say 0.1.0 whatever was running.
- **Settings, About** lists the last ten changes that are in the version that's running. The notification after an update names the version too.

## Also new: a brokerage's file, straight into Portfolio Dashboard

- **What went wrong:** asked to load a year of trades, the model said "I am now uploading" and did nothing. It was also meant to copy every trade by hand, which a model shouldn't.
- **Now** Alfred gives the file to Portfolio Dashboard's own importer, and no model touches a number. Attach the CSV and say "load this into RB Main". One card shows what every row would do, with anything that can't go in first, and one button imports it.
- **Nothing twice:** what's already in the account is skipped. If it has positions, they stay as they are and only the history is added, unless you tell him to work them out from the file. Cash isn't changed.
- **No empty promises:** a reply that gets its tools ready and then uses none is sent back once, and told that nothing has been done.
- **Tried on a copy of the real dashboard,** with a made-up 400-row file in Fidelity's layout and a small Gemma 4: one approval, and the positions matched a separate calculation. Your own file hasn't been tried.

## Before that: "network error", and updating by itself

- **"Network error" in a chat:** while the model wrote a long tool call, such as dozens of trades, Alfred sent the browser nothing at all, and a connection that quiet can be cut on the way. He now sends a sign of life every ten seconds.
- **If it's cut anyway,** by a weak signal or a sleeping phone, the page says he's still writing, and shows the reply when it's done. Before, it gave up, though the reply went on being written on the server.
- **Updates by itself** once a pull request is merged to `main`. Turn it on once, with the command under Updating in `docs/setup.md`. It waits for replies to finish, goes back if the new version doesn't start, and notifies you either way.

## Earlier: export a chat for debugging

- In the chat list, open a chat's menu (the three dots) and choose **Export for debugging**. It downloads one document.
- **In it:** every message and the model's thinking, each tool with what it was asked and what it gave back, what you approved, timings, how full the model's memory was, which tools were on, why the reply ended, errors, and Alfred's version.
- **Look through it before you share it.** It has whatever the tools read, such as emails and account figures. It leaves out passwords, keys and what Alfred remembers about you, unless they came up in the chat.
- Errors, tools and the reason a reply ended are kept from this version on, so older chats don't have them.

## Earlier: a whole sheet of trades with one approval

- **Give Alfred a list,** such as trades from a sheet, and it shows one card with every row, up to 100 at a time, and one button: "Run all 60". This works for the tools of any connected server that record, add or create something.
- **Checked first:** a list with something missing never reaches you. They run in order, and stop at the first that fails, saying how far it got.
- **Dates:** a trade with no date used to be saved as today's. Now nothing is recorded, and Alfred asks when it was.
- **Tried on a small Gemma 4** with ten buys and sells: one approval, and every number and date right. Look over the card all the same, as a model can misread a row.

## Earlier: a missed check-in reminder

- **Flights that never reached Trips:** Alfred looked for set words in an email's subject, which missed how Southwest and Alaska write theirs, and it only looked at the 100 newest matches. Now it also uses Gmail's own mark for bookings, and goes through up to 500.
- **The reminder itself:** a notification, "Check in for UA 1892", 24 hours before by the clock at the airport. It opens on the flight's page, with the check-in link. It no longer waits for the mail to be read, and is sent again if it reached no device.
- **When something's missing it says so:** a flight with no known time is told of the morning before, a flight that's only in your calendar is asked about again when check-in opens, and an email that can't be read is asked about.
- **If Google signs you out,** you get a notification. Before, only Settings said so, and trips, packages and bills went quiet.

## Earlier: several actions at once

- **What went wrong:** when Alfred asked to do several things at once, such as recording five trades, only the first had a button, and pressing it did nothing. Your next message then marked all of them "cancelled".
- **Now** they ask one after the other. Each runs when you press its button, and stays done if you send a message in between.
- **To skip the buttons** for one tool, open Settings, Connections, find it under the server's tools, and choose **Never asks**.

## Earlier: bills and subscriptions

- **Turn it on** in Settings, **Bills**. Alfred reads your billing emails with your own model, every half hour. Nothing about them leaves your server.
- **Ask:** "What bills are due this week?", "How much am I spending on subscriptions?", or "I paid the power bill".
- **Notifications,** after 9 in the morning: a bill three days before it's due, unless it's on autopay; a trial two days before it ends; a yearly plan a week before it renews; and, as soon as the email comes, a price rise or a payment that failed.
- **Scams:** a "payment failed" email from an address the company hasn't used before is ignored. The first bill from anyone says where it was sent from.
- **It only knows what comes by email,** and it can't pay or cancel anything.
- **Tried on a small Gemma 4** with 14 realistic emails. At first it took a credit card's minimum payment for the bill and made up that it was on autopay, so the program now checks both against the email. It rightly left out a shop receipt and money from a friend. Your real mail hasn't been tried.

## Earlier: everyday questions

- **Places and drives:** "Find a good Thai restaurant near me that's open now" gives ratings, how many reviews each has, distance and phone. "How long to drive to work?" uses the traffic, and the zone called Work in Home Assistant. Buttons open Google Maps, Uber or Lyft with the trip filled in; you see the price and book there. They're on a trip's day page too.
- **Contacts:** "What's Priya's number?" looks in every connected Google account, and "Email Priya that I'm running late" finds her address, which you see (or hear) before you approve it. If nobody or several people match, nothing is sent and it asks. It only reads your contacts.
- **Sums:** tips, splitting a bill, percentages, units, currencies and the time in another city are worked out by the program, not guessed by the model.
- **Shopping list:** "Add eggs to the shopping list" goes on a list called Shopping (or Groceries) in Google Tasks, which Alfred makes once if you have none.
- **Sports:** a team's last three results and next three games, or a league's games on a day. The scores are ESPN's, from addresses it doesn't promise to keep.
- **YouTube, only in part:** a link gives the video's title and description. YouTube doesn't let programs read what's said in a video, so for a real summary, paste its transcript (in YouTube, open the description and press **Show transcript**).
- **Fixed on the way:** the drive to the airport sent Google more than it accepts, so it would likely have been refused with a real key.
- **Tried for real:** sums, currencies, times, scores and YouTube titles. **Not tried for real:** contacts, places and drives, which need your accounts.

## Earlier: the weather

- **Ask in a chat or out loud:** "Will it rain this evening?", "What's the weather in Lisbon tomorrow?", "Any storm warnings?" With no place named, it's for where Home Assistant says you are. Alerts come first, and are only known in the US.
- **On a trip's day page:** the weather at both airports when you leave and land, and what could hold flights up, such as low clouds, snow, thunderstorms or strong gusts.
- **Free, with no keys:** Open-Meteo, the US National Weather Service and aviationweather.gov.
- **Tried for real:** the alerts and airport forecasts. Open-Meteo refused this test machine for the day, as others share its address, so the forecast itself was only tried against a pretend one.
- **On a small Gemma 4** it first gave the weather for a town used as an example in the tool's own description. That example is gone.

- **Fixed:** tapping a news alert from the Portfolio Dashboard opened Alfred's settings. It now opens the story in your browser. The dashboard always sent the link; Alfred threw it away. Its other alerts carry no link, so they still open the notification log.

## Earlier: the day of a trip

- **When to leave:** the departure, less the time you want at the airport (2 hours, or 3 abroad, which you can change), less the drive with Google's traffic right now, from where Home Assistant says you are. A late flight moves it. **Navigate** opens Google Maps.
- **Your flight:** on time or how late, terminal, gate and bag belt, with a FlightAware key. Where the plane is needs no key.
- **Notifications:** a new departure time (10 minutes or more), a new gate, or a cancelled flight, from a day before until it leaves. Alfred looks every half hour, and every 10 minutes in the last 4 hours.
- **The airport, in the US:** delays the FAA has announced, and security lines. Only a few airports measure theirs (such as Newark, JFK, Phoenix and Portland); the rest are estimates for the hour, and the page says which. Elsewhere it says it doesn't know. **See how busy it is on Google Maps** is there for any airport.
- **Boarding passes and bag receipts:** add a picture, a PDF or a wallet pass, or send one in a chat and ask Alfred to keep it. Ones that come by email are added to their flight. They open over the whole screen, and show without signal once you've opened the page.
- **Airlines have no open way in for passengers,** only for travel agencies and partners. So Alfred can't check you in, buy a bag or fetch a pass. The page links to the airline's own check-in and bags pages, with your confirmation number to copy. For airlines whose pages I couldn't check, the link is a search.
- **Tried for real:** the FAA, security lines, and finding a plane in the air. That caught one mistake: the FAA's list has airports "closed" that are only closed to small private planes, Los Angeles among them. Those are left out now.
- **In a chat or out loud:** "When do I need to leave for the airport?", "Is my flight on time?", "How long are the security lines?" A small Gemma 4 at first mixed the airport's delays up with the flight's own, so Alfred now hands the model finished sentences instead of numbers. After that it gave the right times and gate, and said it can't check you in.
- **Not tried for real:** FlightAware and Google's traffic, only against pretend ones, and your phone.
- **Not built:** maps of the inside of an airport.

## Earlier: reminders, upkeep and trips

- **Turn on notifications on your phone first** (Settings, Notifications), or reminders and upkeep reach nobody.
- **Trips are checked against both your email and your calendar**, every half hour. Alfred asks you, on the trip's page, in a chat and with one notification, when:
  - the email and the calendar give different times or days;
  - a flight has no time, or a stay has no last day, in either;
  - something is only in your calendar, unless Google made it from a booking email;
  - two places to stay cover the same nights, or one is in a city nothing else on the trip mentions.
- Nothing changes until you answer, and each thing is asked once. Where only one of the two has a detail, Alfred fills it in. Each booking says whether it's in your calendar. Alfred never changes your calendar for this.
- **Tried on a small Gemma 4** with made-up calendar events: asked "What time is my flight?" it gave both times and asked which was right, and set the one it was told. It took a school holiday and picking someone up from the airport for travel, which only ever becomes a question for you. Your real calendar hasn't been tried.
- **Trips** is in the chat list, above Settings. Turn on **Find my trips in my email and calendar** there, or add one by hand, then press **Build the page**.
- **What leaves your server** when a page is built: the destination and dates go to Open-Meteo for the weather, and the destination to Wikipedia and your search engine. Your bookings stay with you.
- **Tried on a small Gemma 4** with realistic booking emails: it put four flights, a hotel and a table in one Lisbon trip, and left out a hotel advert and a dinner at home. It then built the page in five minutes on this slow test machine, keeping to "slow mornings, no museums". It named one place that's in Porto, with no web search to check against, so set up SearXNG, Brave or Tavily and check a place before you rely on it.
- It picked the right tools for 18 questions out of 18, such as "Remind me in 20 minutes" and "I just descaled the espresso machine".
- **Not checked:** your real mail, reminders on your phone, and the live weather: the weather service refused this test machine for asking too much, so only the pretend one was shown.

## Checks

- Server: 393 tests pass. Web: 92. Home Assistant integration: 3. Browser: 84.
- Biome and TypeScript are clean, and the server build works.
