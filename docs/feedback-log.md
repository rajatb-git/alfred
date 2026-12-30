# Feedback log

What people who tried Alfred ran into, and what became of it. Newest round first.

## December 29, 2026, afternoon: a week in which things break

One tester lived with Ollama stopping, a revoked Google account, a device out of reach, restarts, no signal, and two devices open at once. Approvals survived a restart, nothing was sent twice, and Google's and iCloud's own messages were clear.

### Fixed

| How bad | What happened                                                                                                   | Now                                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 5       | An email sent from the phone turned into "Not sent" once the computer, which still showed the buttons, was used | The computer shows what came of it within seconds, and an older copy can't take a result away                   |
| 5       | A message sent without a connection was gone once it was back, or at once in a new chat                         | It stays, says that it didn't get to Alfred, and can be sent again. After closing the page it's back in the box |
| 5       | With one of two Google accounts signed out, Today left out its meetings without a word                          | It says whose calendar or to-dos it couldn't look at                                                            |
| 5       | A reminder that couldn't go out was deleted, and one that came hours late didn't say so                         | It stays until it has gone out, and says "This was for 3:00 PM"                                                 |
| 4       | Half an answer looked, sounded and was notified like a whole one after Ollama stopped or Alfred restarted       | The chat says it was cut off, out loud he says so, and a scheduled prompt says that it didn't run               |
| 4       | "Turned off" for a lamp that's out of reach, and "Locked" for a lock                                            | "Home Assistant can't reach Lounge Lamp, so nothing changed there"                                              |
| 4       | After an error he went on out of sight, and added one to-do ten times                                           | He stops at an error. The note that tells him to call the tool goes once he has                                 |
| 4       | "Try again" added the to-do a second time                                                                       | He's told what the last try has done                                                                            |
| 3       | "Internal Server Error", "Not Found" and raw JSON in the chat                                                   | What Ollama says, in words, such as too little memory. He's back within seconds of Ollama                       |
| 3       | The Settings list said "2 Google accounts" with one signed out, and nothing of a revoked Home Assistant token   | "1 of 2 Google accounts signed out", and "Home Assistant doesn't answer"                                        |
| 2       | After too many wrong passwords, a new one from `alfred set-password` had to wait too                            | It works at once                                                                                                |
| 2       | The card named the chat, "turn off the kitchen light", while the lock was waiting                               | "Should I lock the front door?"                                                                                 |

### Not changed

- No notification comes when Home Assistant's token is revoked. The Settings list says so, and he does when he's asked something about the house.

## December 29, 2026, afternoon: the phone in the kitchen and the pocket

Another tester used the Android app for 45 minutes on a pretend phone, and tried to break the line in which messages wait. It held: five people at once, a busy group, two calls in a row and do not disturb each came out in order, once.

### Fixed

| How bad | What happened                                                                                                      | Now                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| 5       | A call right after "yes" cancelled the answer he was just sending, or the directions, and nobody said so           | He stops talking, and does it all the same                                                                          |
| 4       | "Text J I'm late" got "Alfred can't be reached", as the server failed on a name that's too short                   | He asks who it's for                                                                                                |
| 4       | A message that a call cut off was never told again                                                                 | It's told again after the call                                                                                      |
| 4       | "What's the next step?" twenty seconds later had forgotten the recipe                                              | The conversation goes on for ten minutes. Not after a question that needed a yes, so a later yes can't count for it |
| 3       | He told of a message that he'd just read out, or that was just answered                                            | It counts as heard                                                                                                  |
| 3       | "What does it say?" or "yes", said while he was still telling it, went without the message                         | He knows which one it was. Cutting in, they can also ask for something else                                         |
| 3       | One summary that hung kept everyone waiting for three minutes                                                      | After 45 seconds he says who wrote, and goes on                                                                     |
| 2       | A message that was changed while it was summed up was told as it was before                                        | It's looked at again                                                                                                |
| 3       | With the phone asleep in a pocket, the wait before he tells of a message could stand still (from reading the code) | It keeps the phone awake for that long                                                                              |

### Not changed

- After a message he told by himself, words he can't make out still end it without a word. Asking again after every message in a noisy car would be worse.
- Alarms, music, a locked phone and a phone that's really asleep can't be tried on the pretend phone.

## December 29, 2026, midday: a day of flying

One tester went through seven trips by hand, from the evening before until the hotel, with delays, a change of planes, a night flight and services that didn't answer. Every "Leave by" was right to the minute, and every time was on the right airport's clock.

### Fixed

| How bad | What happened                                                                                                             | Now                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 5       | An evening flight from "Chicago", without its airport, showed yesterday's flight: "Landed"                                | It's the flight of the day it's booked for                                                         |
| 5       | A flight delayed past midnight was gone on the day it left                                                                | It's there, with "Leave by" and its day                                                            |
| 5       | A change of planes that couldn't be made said "Time to go", with a drive of 802 miles                                     | It says that they'd land after it has left, from before the first flight                           |
| 4       | With FlightAware down, the trip's page forgot a delay the card still knew                                                 | Both keep it, and say from when it is                                                              |
| 4       | "Dallas" became Love Field without a question                                                                             | FlightAware's airport counts, and otherwise he asks. The same for Washington, Cincinnati and Tokyo |
| 4       | "1 h 5 min to change planes" stayed until departure                                                                       | Once they've landed it counts down, with the gate                                                  |
| 4       | A green "Nothing in its way" when the flight couldn't be checked                                                          | "Alfred can't see whether it's on time"                                                            |
| 4       | Today showed the flight as it was booked, also when it was late or cancelled, and only the trip's page said when to leave | Today and the card have it as it is now, with "Leave by"                                           |
| 4       | Today's first sentence was the morning's all day, also after a delay (found while fixing the rest)                        | It goes when something in it has changed, and opens the flight when that's all there is            |
| 4       | Tomorrow's flight on the card opened today's page                                                                         | It opens its own day                                                                               |
| 3       | At the airport in good time: "Time to go", in red                                                                         | "You're at ORD", with the gate                                                                     |
| 3       | "Nothing more to get to today" after landing with the hotel ahead, or for a cancelled flight                              | The way to the hotel, and that it's cancelled                                                      |
| 3       | No time said whose clock it's on, and a night flight's no day                                                             | The card and Today do, when it isn't the phone's clock, and the trip's page has the day            |

## December 29, 2026, midday: the phone, while driving

A second tester used the Android app on a pretend phone for 50 minutes: messages coming in quickly, calls, do not disturb, the screen turned, the server gone. Messages, "yes", "no" and problems said aloud went well.

### Fixed

| How bad | What happened                                                                                           | Now                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 4       | He kept talking while the phone rang, and asked "What should I say?" into the call                      | He stops when it rings, or for an alarm                                           |
| 4       | "Never mind" was told before the message it was about                                                   | Messages wait in line, and the next is only summed up once the one before is told |
| 3       | A message that came during a call, or was being summed up when it began, was never told                 | It's told once the call is over, if it's still unread                             |
| 3       | One that was being summed up when do not disturb came on was lost                                       | It comes along with the next one from that person                                 |
| 3       | Four messages in a row were told as three                                                               | They're told as one                                                               |
| 2       | A message was lost when he was slow to open                                                             | The next one waits until he's really there                                        |
| 2       | He closed without a word when he couldn't make out what was said                                        | "I didn't catch that. Say it again.", once                                        |
| 4       | On a locked phone, "call 911" said the number was in before anything had opened (from reading the code) | He first asks to unlock it, or to press the emergency button on the lock screen   |

### Not changed

- A locked phone, a real call's screen and the power button can't be tried on the pretend phone.

## December 29, 2026, morning: talking, and ordinary mistakes

Two testers. One talked to him as in the car or the kitchen, and tried 230 everyday ways to ask for a reminder. The other installed by the guide and made the mistakes everyone makes. The app on a phone couldn't be tested, as the pretend phone didn't start.

### Fixed

| How bad | What happened                                                                                                                                                                                      | Now                                                                                                                               |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 5       | The check added the night before, which put reminder times right by itself, made 28 of 166 right times wrong: "the day after tomorrow" became tomorrow, and "change my 6 o'clock to 7" stayed at 6 | It never changes a time. It only holds back one that nobody said, which happened to 1 of 241 right times, and 17 of 18 wrong ones |
| 5       | He said the time that was asked for, not the one that was stored                                                                                                                                   | Out loud, the stored one is told, and in a chat the card shows it. If it was doubted, he asks whether it's right                  |
| 5       | On a travel day, a hotel's check-in at 3 hid when to leave for the train at 3:15                                                                                                                   | Check-in is never the next thing to get to while there's something else                                                           |
| 5       | Two hotels with one confirmation number: the second replaced the first                                                                                                                             | Both are kept                                                                                                                     |
| 5       | The install guide asked for Node.js 22, and the script wants 26                                                                                                                                    | The guide says 26. It also has restoring a backup, and updating and passwords with Docker                                         |
| 4       | Shorter dates hid a trip's bookings, and a month typed wrong made it months long                                                                                                                   | He names what would fall outside, and asks to check a date far off                                                                |
| 4       | A deleted chat came back when he was still answering                                                                                                                                               | It stays deleted                                                                                                                  |
| 4       | "It ends before it starts" for a flight over the date line, or a day with no time                                                                                                                  | Both can be saved                                                                                                                 |
| 4       | Asked to change a reminder, he removed another one, and didn't say which                                                                                                                           | A change can't remove one, and he says what was removed                                                                           |
| 4       | "Yes, read it" about a message made him write an answer, and a yes to "Would you like to answer?" made one up                                                                                      | He reads it, and asks "What should I say?"                                                                                        |
| 4       | "38°-42°" was said as "38 minus 42"                                                                                                                                                                | "38 to 42"                                                                                                                        |
| 3       | "Every 2 weeks" showed as "Every week" when changed; a product's file went from its chat too; "no bills" before the mail was read; a change to something removed elsewhere was lost without a word | All four are right                                                                                                                |
| 3       | A short answer left out "due today" and a leak                                                                                                                                                     | What needs doing is always said                                                                                                   |
| 3       | "Remember I parked on level 3" wasn't kept, and he blamed Ollama                                                                                                                                   | It's kept, and he only names Ollama when it's down                                                                                |

### Not changed

| How bad | What happened                                           | Why                                                       |
| ------- | ------------------------------------------------------- | --------------------------------------------------------- |
| 4       | This small model sometimes calls no tool for a reminder | He says that nothing was done. Try it on the bigger model |

## December 29, 2026: five people, five jobs

An IT engineer, a finance analyst, a lawyer, a nurse with two children and a teacher, all played by agents, each lived with their own Alfred for about 50 minutes. Nobody gave them a list. Their mail, calendar, home, server and banks were pretend. Alfred ran on a much smaller model than the owner's, so what he answered wrong here may go right there; the checks added for it help either way. "How bad" is their own mark: 1 is a shrug, 5 is "I'd stop using it".

### Fixed

| How bad | Who                        | What happened                                                                                                    | Now                                                                                                                                                              |
| ------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5       | Nurse                      | "He had it at quarter past 1, no more for 4 hours, remind me": set for 6:39, and after a correction for 5:39     | A day or time that nobody said isn't set until he has looked again or asked, and out loud he tells the time that's really stored                                 |
| 5       | Teacher                    | "Thursday at 4 PM" was set for Wednesday, and he called it Thursday                                              | The same check                                                                                                                                                   |
| 5       | Lawyer                     | "Every weekday except Thursdays" was set for every day, and he said it wasn't                                    | Reminders can come on certain days, and the days left out are always left out                                                                                    |
| 5       | Teacher                    | "I have saved that information", and nothing was saved                                                           | What they plainly ask him to remember is always kept, in their own words if he doesn't do it. For anything else he's sent back to do it, or to say it isn't done |
| 5       | IT                         | "Back up the homeassistant VM now" made a daily automation with an action that doesn't exist                     | No automation for something that's wanted now, and none with an action Home Assistant doesn't have                                                               |
| 5       | IT                         | "Anything wrong with the servers or the house?" He only looked at the house, and said all was well               | Naming a server, a VM or a backup puts the Proxmox tools in his hands from the start                                                                             |
| 5       | Lawyer                     | A deleted chat left its attached contract behind                                                                 | Its files go with it, unless another chat, a trip or a manual has them too                                                                                       |
| 5       | Finance                    | "Leave by 2:12 PM", counted from home, for a hotel in the city they had flown to the day before                  | After a flight he counts from the hotel they wake up in, and with none he doesn't guess. Check-in is no longer an appointment                                    |
| 4       | IT, teacher                | "Nobody is waiting for you" and "No bills" before he had read any email                                          | It says that it isn't known yet                                                                                                                                  |
| 4       | Finance, nurse, teacher    | Switches for notifications turned on without a word that no device would get any                                 | It's said under the switch, with a link to turn them on                                                                                                          |
| 4       | Nurse                      | The time of the daily notification jumped back to 7 when the switch was pressed right after                      | It's kept                                                                                                                                                        |
| 4       | Finance                    | A trip with a night without a hotel and no flight home, and not a word about it                                  | Both show on the day they're about                                                                                                                               |
| 4       | Lawyer, nurse, teacher, IT | Lines meant for the model showed up on the page: "The owner can turn them on", "call this again with the change" | They speak to the person, and the rest stays with the model                                                                                                      |
| 3       | Nurse, lawyer, teacher     | A reminder could only be removed, at one touch and for good                                                      | It can be changed, and removing one has an Undo                                                                                                                  |
| 3       | Teacher                    | Asked to move a reminder, he removed the old one and never made the new one                                      | It's one step now                                                                                                                                                |
| 3       | Finance                    | A booking couldn't be changed, and one touch removed it for good                                                 | It can be changed, and removing it asks first                                                                                                                    |
| 3       | Nurse                      | The day opened with lunch, not with the medicine at 6                                                            | It opens with what comes first                                                                                                                                   |
| 3       | Lawyer                     | Setting the password signed the same browser in twice                                                            | Once                                                                                                                                                             |
| 3       | IT                         | "Should I lock.unlock the front door?"                                                                           | "Should I unlock the front door?"                                                                                                                                |
| 3       | Finance                    | Asked to go through all their mail, he looked at one week of the inbox                                           | He's told to narrow a search only when they did, and to say so                                                                                                   |
| 2       | All but the lawyer         | "Nothing needs you today" before anything was connected                                                          | It asks to connect mail and calendar first                                                                                                                       |
| 2       | IT                         | Proxmox was missing from the connections under Infrastructure                                                    | It's there                                                                                                                                                       |
| 2       | Finance, teacher           | Search didn't find trips or reminders                                                                            | It does                                                                                                                                                          |
| 2       | Nurse                      | A product without a manual couldn't be saved without its model number                                            | It can                                                                                                                                                           |
| 2       | Teacher                    | "Tell me when to leave" named one missing connection, and after that the next                                    | It names both                                                                                                                                                    |
| 2       | Teacher                    | The keyboard lost its place on a switch and in the booking form                                                  | It keeps it                                                                                                                                                      |
| 1       | Finance, teacher           | A storm warning stood twice on Today, and a day of a trip with nothing planned was blank                         | Once, and it says "Nothing planned"                                                                                                                              |

The five hardest questions were asked again on the same small model with the fixes in. The medicine came at 5:15, the call on Thursday the 31st, the court list on every weekday but Thursday, and the school day was in memory. For the servers he reported the failed backup and the stopped machines, and for "back up now" he asked where to keep it.

### Not changed

| How bad | Who            | What happened                                                                             | Why                                                                                                    |
| ------- | -------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 5       | Nurse          | "He must never have ibuprofen" was in memory, and he didn't warn when asked about Nurofen | He had the fact, and didn't know the brand. Try it on the bigger model. Don't rely on him for medicine |
| 5       | IT             | He wrote that a machine was backed up, under his own card that said the backup had failed | The card was right. Try it on the bigger model                                                         |
| 4       | IT             | A failed backup isn't on Today                                                            | The owner doesn't use Proxmox backups, and asked to leave them out                                     |
| 3       | Nurse          | Upkeep is always told at 9 in the morning                                                 | Not asked for so far                                                                                   |
| 3       | IT             | Unanswered email, bills, packages and returns each have a switch of their own             | Each reads the mail, so each is a choice                                                               |
| 2       | Finance        | A broker's 1099-DIV is expected by the end of January, and often comes in February        | That's when it's due. A broker's 1099 or 1099-B is expected in mid February already                    |
| 2       | Nurse, teacher | "MQTT", "Frigate" and "MCP" say nothing to them                                           | They're only in the parts for people who have them                                                     |
| 2       | Lawyer         | "Research across the web", with only Wikipedia behind it                                  | Goes away once a search service is set up                                                              |
| 1       | Lawyer         | On another device, a reply that's still being written shows its Markdown marks            | It's tidy once it's done                                                                               |

### What they'd miss

The page for the day of a flight, the card's two right things, the scheduled server check that only speaks up when something is wrong, upkeep with its Done button, search that finds a line inside a chat, going on with a chat on another device, and that he asks before he unlocks the door.
