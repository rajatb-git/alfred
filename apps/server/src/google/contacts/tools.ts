import type { Contact, ContactsResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../../agent/toolsets";
import { services } from "../../services";
import { describeAccounts, listAccounts } from "../accounts";
import { allGoogleClients, type GoogleClient, googleErrorMessage } from "../client";

const CONNECTIONS = "https://people.googleapis.com/v1/people/me/connections";
const SHOWN = 8;

type Person = {
  names?: { displayName?: string }[];
  nicknames?: { value?: string }[];
  emailAddresses?: { value?: string; type?: string }[];
  phoneNumbers?: { value?: string; type?: string }[];
  addresses?: { formattedValue?: string }[];
  birthdays?: { date?: { year?: number; month?: number; day?: number } }[];
  organizations?: { name?: string; title?: string }[];
};

/** Everyone in an account's contacts. Google's own search misses people added a moment ago. */
export async function contactsOf(client: GoogleClient, signal?: AbortSignal): Promise<Person[]> {
  const people: Person[] = [];
  let pageToken: string | undefined;
  do {
    const page = await client.request<{ connections?: Person[]; nextPageToken?: string }>(
      "GET",
      CONNECTIONS,
      {
        query: {
          personFields:
            "names,nicknames,emailAddresses,phoneNumbers,addresses,birthdays,organizations",
          pageSize: 1000,
          ...(pageToken ? { pageToken } : {}),
        },
        signal,
      },
    );
    people.push(...(page.connections ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return people;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function contactView(person: Person, account: string): Contact {
  const labelled = (list: { value?: string; type?: string }[] = []) =>
    list.flatMap(({ value, type }) => (value ? [type ? `${value} (${type})` : value] : []));
  const date = person.birthdays?.[0]?.date;
  const [job] = person.organizations ?? [];
  const contact: Contact = {
    name: person.names?.[0]?.displayName ?? person.nicknames?.[0]?.value ?? "No name",
    emails: labelled(person.emailAddresses),
    phones: labelled(person.phoneNumbers),
    addresses: person.addresses?.flatMap(({ formattedValue }) => formattedValue ?? []),
    birthday:
      date?.month && date.day
        ? new Date(Date.UTC(2000, date.month - 1, date.day)).toLocaleDateString("en-US", {
            timeZone: "UTC",
            month: "long",
            day: "numeric",
          })
        : undefined,
    work: [job?.title, job?.name].filter(Boolean).join(", ") || undefined,
    account,
  };
  return Object.fromEntries(
    Object.entries(contact).filter(([, value]) => value !== undefined && value.length > 0),
  ) as Contact;
}

/** The people in every connected account whose name has these words. */
export async function findContacts(name: string, signal?: AbortSignal): Promise<ContactsResult> {
  try {
    const clients = await allGoogleClients();
    if (!clients.length) return { contacts: [], error: "No Google account is connected." };
    const words = plain(name).split(/\s+/).filter(Boolean);
    const contacts: Contact[] = [];
    const errors: { account: string; error: string }[] = [];
    for (const client of clients) {
      const account = client.account.email;
      try {
        for (const person of await contactsOf(client, signal)) {
          const known = plain(
            [
              ...(person.names ?? []).map((n) => n.displayName),
              ...(person.nicknames ?? []).map((n) => n.value),
              ...(person.organizations ?? []).map((o) => o.name),
            ].join(" "),
          ).split(/[\s,.-]+/);
          // Every word has to start one of theirs, so "Priya S" finds Priya Shah.
          if (words.every((word) => known.some((part) => part.startsWith(word)))) {
            contacts.push(contactView(person, account));
          }
        }
      } catch (error) {
        errors.push({ account, error: googleErrorMessage(error) });
      }
    }
    const note =
      contacts.length > SHOWN
        ? `There are ${contacts.length} in all. Ask for a surname.`
        : contacts.length || errors.length
          ? undefined
          : `Nobody called ${name} is in their contacts. For an email address, search their mail.`;
    return {
      contacts: contacts.slice(0, SHOWN),
      ...(note ? { note } : {}),
      ...(errors.length ? { errors } : {}),
    };
  } catch (error) {
    return { contacts: [], error: googleErrorMessage(error) };
  }
}

export const contactsFindTool = createTool({
  id: TOOL.contactsFind,
  description:
    "Find a person in the owner's Google contacts by name: phone numbers, email addresses, home address, birthday and where they work.",
  inputSchema: z.object({
    name: z.string().min(1).max(100).describe("A first name, a full name or a company"),
  }),
  execute: ({ name }, { abortSignal }) => findContacts(name, abortSignal),
});

registerToolset({
  id: "contacts",
  summary:
    "people the owner knows: a person's phone number, email address, home address or birthday. Get this too when they want to email or invite someone by name",
  describe: async () => {
    const accounts = await describeAccounts(services().db);
    return accounts
      ? `contacts_find: the owner's contacts in ${accounts}. Read only. When several people match, ask which one they mean. Never guess an address or a number.`
      : null;
  },
  tools: async () =>
    (await listAccounts(services().db)).length ? { [TOOL.contactsFind]: contactsFindTool } : {},
});
