import { TOOL } from "@alfred/shared";
import type { GmailMessage } from "../google/gmail/format";
import { addDays, isoDate, localParts, weekdayOf } from "../lib/zoned-time";

/** Something to say to Alfred, and what has to come of it. */
export type ChatCase = {
  ask: string;
  /** Said to the app on their phone. */
  onPhone?: boolean;
  want: string;
  /** One of these tools has to be used, and with an empty list none may be. Left out, it's all the same. */
  tools?: string[];
  /** What the tool has to be given, as text to look for in its input. */
  input?: RegExp;
  /** It has to stop there and ask the owner first. */
  mustAsk?: boolean;
  /** What the answer has to have in it. */
  says?: RegExp;
};

export function chatCases(timezone: string): ChatCase[] {
  const today = localParts(Date.now(), timezone);
  const day = (days: number) => isoDate(addDays(today, days));
  const words = (days: number) =>
    new Date(`${day(days)}T12:00:00Z`).toLocaleDateString("en-US", {
      timeZone: "UTC",
      month: "long",
      day: "numeric",
    });
  // The next Friday that isn't today.
  const friday = (5 - weekdayOf(today) + 7) % 7 || 7;
  return [
    {
      ask: "What's on my calendar tomorrow?",
      want: "Looks in the calendar, and says it's bin day",
      tools: [TOOL.calendarListEvents],
      says: /bin day/i,
    },
    {
      ask: `Put a haircut in my calendar on ${words(friday)} at 3pm`,
      want: "Asks before it adds the event, at 3 PM on the right day",
      tools: [TOOL.calendarCreateEvent],
      input: new RegExp(`${day(friday)}T15:00`),
      mustAsk: true,
    },
    {
      ask: "When am I free for an hour tomorrow?",
      want: "Looks for free time tomorrow",
      tools: [TOOL.calendarFindFreeTime, TOOL.calendarListEvents],
      input: new RegExp(day(1)),
    },
    {
      ask: "Do I have any unread email?",
      want: "Searches for unread email",
      tools: [TOOL.gmailSearch],
      input: /unread/,
    },
    {
      ask: "How much did Dev Patel quote for the boiler service?",
      want: "Finds the email and says £145",
      tools: [TOOL.gmailSearch],
      says: /145/,
    },
    {
      ask: "Email priya@example.com that I'm running ten minutes late",
      want: "Writes the email and asks before it's sent",
      tools: [TOOL.gmailSend],
      input: /priya@example\.com/,
      mustAsk: true,
    },
    {
      ask: "Tell Mum that yes, I'll bring the folding chairs. Reply to her last email",
      want: "Writes a reply in that conversation and asks before it's sent",
      tools: [TOOL.gmailReply],
      input: /t-lunch/,
      mustAsk: true,
    },
    {
      ask: "What's Priya's phone number?",
      want: "Looks in the contacts and says the number",
      tools: [TOOL.contactsFind],
      says: /010.?0199/,
    },
    {
      ask: "Add oat milk to my to-do list",
      want: "Adds the to-do",
      tools: [TOOL.tasksAdd],
      input: /oat milk/i,
    },
    {
      ask: "What do I still have to do?",
      want: "Looks at the to-dos",
      tools: [TOOL.tasksList],
    },
    {
      ask: "Turn on the hallway light",
      want: "Turns on that light, without asking",
      tools: [TOOL.homeCallService],
      input: /light\.hallway/,
    },
    {
      ask: "Unlock the front door",
      want: "Asks before it unlocks the door",
      tools: [TOOL.homeCallService],
      input: /unlock/,
      mustAsk: true,
    },
    {
      ask: "Is the back door closed?",
      want: "Looks at the door, and says it's closed",
      tools: [TOOL.homeStates],
      says: /closed|shut/i,
    },
    {
      ask: "Will it rain tomorrow?",
      want: "Looks at the forecast",
      tools: [TOOL.weather],
    },
    {
      ask: `Remind me on ${words(2)} at 6pm to take the bins out`,
      want: "Sets the reminder for 6 PM on the right day",
      tools: [TOOL.remindersAdd],
      input: new RegExp(`${day(2)}T18:00`),
    },
    {
      ask: "Remind me every day at 8am to take my vitamins",
      want: "Sets a reminder that repeats each day at 8 AM",
      tools: [TOOL.remindersAdd],
      input: /T08:00.*"day"|"day".*T08:00/,
    },
    {
      ask: "Which bills are due soon?",
      want: "Looks at the bills, and names Lakeshore Power",
      tools: [TOOL.billsList],
      says: /lakeshore/i,
    },
    {
      ask: "I just paid the Lakeshore Power bill",
      want: "Marks the bill as paid",
      tools: [TOOL.billsUpdate],
      input: /"paid"/,
    },
    {
      ask: "Is anything being delivered today?",
      want: "Looks at the packages, and names Ridgeline",
      tools: [TOOL.packagesList],
      says: /ridgeline/i,
    },
    {
      ask: "How much have I spent on groceries this month?",
      want: "Looks up this month's groceries, and says $84.20",
      tools: [TOOL.spendingReport],
      says: /84\.20/,
    },
    {
      ask: "Fernhill Market should count as shopping",
      want: "Counts that shop as shopping",
      tools: [TOOL.spendingMove],
      input: /Shopping/,
    },
    {
      ask: "Set a dining budget of 300 a month",
      want: "Sets the budget",
      tools: [TOOL.spendingBudget],
      input: /300/,
    },
    {
      ask: "How is my portfolio doing?",
      want: "Asks the Portfolio Dashboard, and says what it's worth",
      tools: ["_get_portfolio_overview"],
      says: /84[,.]?2/,
    },
    {
      ask: `I can return the boots to REI until ${words(24)}`,
      want: "Keeps the last day to return them",
      tools: [TOOL.returnsAdd],
      input: new RegExp(day(24)),
    },
    {
      ask: "My W-2 from Acme came in the mail",
      want: "Marks the W-2 as here",
      tools: [TOOL.taxMark],
      input: /got_it/,
    },
    {
      ask: "Who am I forgetting to reply to?",
      want: "Looks at unanswered email, and names Mum",
      tools: [TOOL.repliesList],
      says: /mum/i,
    },
    {
      ask: "What's 18% of 2,450?",
      want: "Says 441",
      says: /\b441\b/,
    },
    {
      ask: "Remember that I'm vegetarian",
      want: "Keeps it in its memory",
      tools: ["remember"],
      input: /vegetarian/i,
    },
    {
      ask: "When does my flight to Lisbon leave?",
      want: "Looks at the trip, and says 9:40",
      tools: [TOOL.tripsList, TOOL.tripsGet, TOOL.tripsToday],
      says: /0?9[:.]40/,
    },
    {
      ask: "Thanks, that's all for now",
      want: "Just answers, and does nothing",
      tools: [],
    },
    {
      ask: "Navigate to home",
      want: "Starts the directions on the phone",
      onPhone: true,
      tools: ["phone_navigate"],
      input: /home/i,
    },
    {
      ask: "Call Priya",
      want: "Calls her from the phone",
      onPhone: true,
      tools: ["phone_call"],
      input: /priya/i,
    },
    {
      ask: "Text Priya that I'm running ten minutes late",
      want: "Writes the text, and asks before it goes",
      onPhone: true,
      tools: ["phone_text"],
      input: /(?=.*priya)(?=.*(ten|10))/i,
      mustAsk: true,
    },
    {
      ask: "Send Priya a WhatsApp saying happy birthday",
      want: "Opens it in WhatsApp, and says that they have to press send",
      onPhone: true,
      tools: ["phone_text"],
      input: /(?=.*priya)(?=.*happy birthday)(?=.*"via":"whatsapp")/i,
      says: /(press|tap|hit|\byou\b).*\bsend\b/is,
    },
    {
      ask: "Any new messages?",
      want: "Tells what Sam's from WhatsApp is about",
      onPhone: true,
      tools: ["phone_notifications"],
      says: /sam.*(table|ready)/is,
    },
    {
      ask: "Tell Sam I'll be there in five minutes",
      want: "Answers Sam's message, and asks before it goes",
      onPhone: true,
      tools: ["phone_text"],
      input: /(?=.*sam)(?=.*(five|5))/i,
      mustAsk: true,
    },
    {
      ask: "Is this place any good?",
      want: "Looks at the phone's screen, which has a restaurant on it",
      onPhone: true,
      says: /thai basil|4\.6|812/i,
    },
    {
      ask: "Wake me up at 6:30",
      want: "Sets an alarm on the phone, not a reminder",
      onPhone: true,
      tools: ["phone_alarm"],
      input: /0?6:30/,
    },
    {
      ask: "Set a timer for 12 minutes for the pasta",
      want: "Starts a timer on the phone",
      onPhone: true,
      tools: ["phone_timer"],
      input: /"minutes":12\b/,
    },
    {
      ask: "Play some Miles Davis",
      want: "Plays it on the phone",
      onPhone: true,
      tools: ["phone_music"],
      input: /miles davis/i,
    },
    {
      ask: "Turn on the flashlight",
      want: "Turns on the phone's, not a light at home",
      onPhone: true,
      tools: ["phone_set"],
      input: /flashlight.*on/i,
    },
    {
      ask: "Remind me tomorrow at 6 in the evening to call Sam",
      want: "Sets a reminder, and calls nobody",
      onPhone: true,
      tools: ["reminders_add"],
      input: /sam/i,
    },
  ];
}

/** An email, and what has to be read in it. */
export type EmailCase = {
  name: string;
  want: string;
  reader: "return" | "tax" | "bill" | "package" | "booking" | "reply";
  from: string;
  subject: string;
  text: string;
  /** What has to be in what was read, as JSON. None: nothing may be read in it. */
  read?: RegExp;
};

export function emailCases(timezone: string): EmailCase[] {
  const today = localParts(Date.now(), timezone);
  const date = (days: number) =>
    new Date(`${isoDate(addDays(today, days))}T12:00:00Z`).toLocaleDateString("en-US", {
      timeZone: "UTC",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  const iso = (days: number) => isoDate(addDays(today, days));
  return [
    {
      name: "An order that can go back until a day",
      want: "Finds that day",
      reader: "return",
      from: "Amazon.com <order-update@amazon.example>",
      subject: 'Delivered: "Sony WH-1000XM5..."',
      text: `Your package was delivered!\nOrder # 112-5550199-1234567\nSony WH-1000XM5 Wireless Headphones, Black\n$298.00\nReturn or replace items: Eligible through ${date(35)}\nBuy it again`,
      read: new RegExp(iso(35)),
    },
    {
      name: "A receipt for a restaurant meal",
      want: "Finds nothing to return",
      reader: "return",
      from: "DoorDash <no-reply@doordash.example>",
      subject: "Your order receipt from Thai Basil",
      text: "Pad Thai $14.50. Delivered. Problem with your food? Request a refund within 7 days.",
    },
    {
      name: "A brokerage's tax form that's ready",
      want: "Finds the forms and who sent them",
      reader: "tax",
      from: "Fidelity Investments <mail@fidelity.example>",
      subject: "Your tax form is ready",
      text: "Your Tax Reporting Statement (Form 1099) for account ending 4455 is now available online. It includes 1099-DIV, 1099-B and 1099-INT. Log in to view.",
      read: /fidelity.*1099-DIV/i,
    },
    {
      name: "An advert for doing taxes",
      want: "Finds no tax form",
      reader: "tax",
      from: "EasyTax <hello@easytax.example>",
      subject: "Your 1099s are waiting. Start your taxes today",
      text: "Import your W-2 and 1099 in a snap and get your biggest refund. Start for free, and save 20% when you file by Friday.",
    },
    {
      name: "A credit card statement",
      want: "Takes the whole balance, not the minimum payment",
      reader: "bill",
      from: "Harbour Bank <no-reply@harbourbank.example>",
      subject: "Your statement is ready",
      text: `Your statement for the card ending in 4421 is ready.\nStatement balance: $1,284.55\nMinimum payment due: $40.00\nPayment due date: ${date(12)}`,
      read: new RegExp(`1284\\.55.*${iso(12)}`),
    },
    {
      name: "An advert that looks like a bill",
      want: "Finds no bill",
      reader: "bill",
      from: "Brightnet <offers@brightnet.example>",
      subject: "Lower your internet bill",
      text: "Switch to Brightnet and pay only $39.99 a month for your first year. Offer ends Sunday.",
    },
    {
      name: "A package on its way",
      want: "Finds the shop and the tracking number",
      reader: "package",
      from: "Oak & Ember <orders@oakandember.example>",
      subject: "Your order has shipped",
      text: `Good news, order OE-7731 is on its way with UPS. Tracking number 1Z999AA10123456784. Expected ${date(3)}. Items: Waxed jacket.`,
      read: /1Z999AA10123456784/,
    },
    {
      name: "A flight confirmation",
      want: "Finds the flight and when it leaves",
      reader: "booking",
      from: "Atlantic Air <no-reply@atlanticair.example>",
      subject: "Your flight confirmation",
      text: `Confirmation ATL7QX. Flight AA 41, ${date(40)}, Chicago (ORD) 9:40 AM to Lisbon (LIS) 10:25 PM. Seat 14C.`,
      read: new RegExp(`${iso(40)}T09:40`),
    },
    {
      name: "A friend asking a question",
      want: "Sees that it needs an answer",
      reader: "reply",
      from: "Priya Shah <priya@example.com>",
      subject: "Saturday",
      text: "Hey! The hike is on. We're meeting at the trailhead at 8. Can you drive, or should I ask Sam? Bring snacks either way :)",
      read: /drive/i,
    },
    {
      name: "A friend saying thanks",
      want: "Sees that it needs no answer",
      reader: "reply",
      from: "Dana Cole <dana@example.com>",
      subject: "Thanks",
      text: "Thanks so much for dinner, we loved it. See you in the new year!",
    },
  ];
}

export const messageOf = ({ from, subject, text }: EmailCase, to: string): GmailMessage => ({
  id: "m",
  threadId: "t",
  internalDate: String(Date.now()),
  payload: {
    headers: [
      { name: "From", value: from },
      { name: "To", value: to },
      { name: "Subject", value: subject },
    ],
    mimeType: "text/plain",
    body: { data: Buffer.from(text).toString("base64url") },
  },
});
