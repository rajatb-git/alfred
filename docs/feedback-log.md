# Feedback log

What people who tried Alfred ran into, and what became of it. Newest round first.

## December 29, 2026: five people, five jobs

An IT engineer, a finance analyst, a lawyer, a nurse with two children and a teacher, all played by agents, each lived with their own Alfred for about 50 minutes. Nobody gave them a list. Their mail, calendar, home, server and banks were pretend. Alfred ran on a much smaller model than the owner's, so what he answered wrong here may go right there; the checks added for it help either way. "How bad" is their own mark: 1 is a shrug, 5 is "I'd stop using it".

### Fixed

| How bad | Who | What happened | Now |
|---|---|---|---|
| 5 | Nurse | "He had it at quarter past 1, no more for 4 hours, remind me": set for 6:39, and after a correction for 5:39 | The day and time are checked against what was said. When they don't fit, the right one is set, and he says so and asks whether it's right |
| 5 | Teacher | "Thursday at 4 PM" was set for Wednesday, and he called it Thursday | The same check |
| 5 | Lawyer | "Every weekday except Thursdays" was set for every day, and he said it wasn't | Reminders can come on certain days, and the days left out are always left out |
| 5 | Teacher | "I have saved that information", and nothing was saved | What they plainly ask him to remember is always kept, in their own words if he doesn't do it. For anything else he's sent back to do it, or to say it isn't done |
| 5 | IT | "Back up the homeassistant VM now" made a daily automation with an action that doesn't exist | No automation for something that's wanted now, and none with an action Home Assistant doesn't have |
| 5 | IT | "Anything wrong with the servers or the house?" He only looked at the house, and said all was well | Naming a server, a VM or a backup puts the Proxmox tools in his hands from the start |
| 5 | Lawyer | A deleted chat left its attached contract behind | Its files go with it, unless another chat, a trip or a manual has them too |
| 5 | Finance | "Leave by 2:12 PM", counted from home, for a hotel in the city they had flown to the day before | After a flight he counts from the hotel they wake up in, and with none he doesn't guess. Check-in is no longer an appointment |
| 4 | IT, teacher | "Nobody is waiting for you" and "No bills" before he had read any email | It says that it isn't known yet |
| 4 | Finance, nurse, teacher | Switches for notifications turned on without a word that no device would get any | It's said under the switch, with a link to turn them on |
| 4 | Nurse | The time of the daily notification jumped back to 7 when the switch was pressed right after | It's kept |
| 4 | Finance | A trip with a night without a hotel and no flight home, and not a word about it | Both show on the day they're about |
| 4 | Lawyer, nurse, teacher, IT | Lines meant for the model showed up on the page: "The owner can turn them on", "call this again with the change" | They speak to the person, and the rest stays with the model |
| 3 | Nurse, lawyer, teacher | A reminder could only be removed, at one touch and for good | It can be changed, and removing one has an Undo |
| 3 | Teacher | Asked to move a reminder, he removed the old one and never made the new one | It's one step now |
| 3 | Finance | A booking couldn't be changed, and one touch removed it for good | It can be changed, and removing it asks first |
| 3 | Nurse | The day opened with lunch, not with the medicine at 6 | It opens with what comes first |
| 3 | Lawyer | Setting the password signed the same browser in twice | Once |
| 3 | IT | "Should I lock.unlock the front door?" | "Should I unlock the front door?" |
| 3 | Finance | Asked to go through all their mail, he looked at one week of the inbox | He's told to narrow a search only when they did, and to say so |
| 2 | All but the lawyer | "Nothing needs you today" before anything was connected | It asks to connect mail and calendar first |
| 2 | IT | Proxmox was missing from the connections under Infrastructure | It's there |
| 2 | Finance, teacher | Search didn't find trips or reminders | It does |
| 2 | Nurse | A product without a manual couldn't be saved without its model number | It can |
| 2 | Teacher | "Tell me when to leave" named one missing connection, and after that the next | It names both |
| 2 | Teacher | The keyboard lost its place on a switch and in the booking form | It keeps it |
| 1 | Finance, teacher | A storm warning stood twice on Today, and a day of a trip with nothing planned was blank | Once, and it says "Nothing planned" |

The five hardest questions were asked again on the same small model with the fixes in. The medicine came at 5:15, the call on Thursday the 31st, the court list on every weekday but Thursday, and the school day was in memory. For the servers he reported the failed backup and the stopped machines, and for "back up now" he asked where to keep it.

### Not changed

| How bad | Who | What happened | Why |
|---|---|---|---|
| 5 | Nurse | "He must never have ibuprofen" was in memory, and he didn't warn when asked about Nurofen | He had the fact, and didn't know the brand. Try it on the bigger model. Don't rely on him for medicine |
| 5 | IT | He wrote that a machine was backed up, under his own card that said the backup had failed | The card was right. Try it on the bigger model |
| 4 | IT | A failed backup isn't on Today | The owner doesn't use Proxmox backups, and asked to leave them out |
| 3 | Nurse | Upkeep is always told at 9 in the morning | Not asked for so far |
| 3 | IT | Unanswered email, bills, packages and returns each have a switch of their own | Each reads the mail, so each is a choice |
| 2 | Finance | A broker's 1099-DIV is expected by the end of January, and often comes in February | That's when it's due. A broker's 1099 or 1099-B is expected in mid February already |
| 2 | Nurse, teacher | "MQTT", "Frigate" and "MCP" say nothing to them | They're only in the parts for people who have them |
| 2 | Lawyer | "Research across the web", with only Wikipedia behind it | Goes away once a search service is set up |
| 1 | Lawyer | On another device, a reply that's still being written shows its Markdown marks | It's tidy once it's done |

### What they'd miss

The page for the day of a flight, the card's two right things, the scheduled server check that only speaks up when something is wrong, upkeep with its Done button, search that finds a line inside a chat, going on with a chat on another device, and that he asks before he unlocks the door.
