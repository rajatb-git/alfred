import type {
  ContactsResult,
  DriveResult,
  PhoneNotificationsResult,
  PhoneResult,
  PhoneScreenResult,
  PlacesResult,
  SportsResult,
  SumResult,
} from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import {
  CalculatorIcon,
  CarIcon,
  ContactIcon,
  MapPinIcon,
  NavigationIcon,
  SmartphoneIcon,
  TrophyIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { openSettings } from "@/features/settings/route";
import { RideButtons } from "@/features/trips/RideButtons";
import { Line, Problem, Waiting } from "../web/parts";

const link = "text-foreground underline underline-offset-4";

/** A list in a frame, one entry under another. */
const Entries = ({ label, children }: { label: string; children: ReactNode }) => (
  <ul
    aria-label={label}
    className="border-border/70 divide-border/70 my-2 divide-y rounded-xl border px-4 text-sm"
  >
    {children}
  </ul>
);

/** places_find: what's near, with how many people rated it. */
export const PlacesCard: ToolCallMessagePartComponent<{ query?: string }, PlacesResult> = ({
  args,
  result,
  status,
}) => {
  const icon = <MapPinIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking for places
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  if (!result.places.length) return <Line icon={icon}>Found no places for {args.query}</Line>;
  return (
    <>
      {result.note && <Line icon={icon}>{result.note}</Line>}
      <Entries label="Places">
        {result.places.map((place) => (
          <li key={`${place.name} ${place.address}`} className="py-3">
            <a href={place.url} target="_blank" rel="noopener noreferrer" className={link}>
              {place.name}
            </a>
            <p className="text-muted-foreground">
              {[
                place.kind,
                place.rating && `${place.rating} from ${place.reviews?.toLocaleString()} reviews`,
                place.miles !== undefined && `${place.miles} miles away`,
                place.openNow !== undefined && (place.openNow ? "open now" : "closed now"),
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
            <p className="text-muted-foreground">
              {place.address}
              {place.phone && (
                <>
                  {", "}
                  <a href={`tel:${place.phone}`} className={link}>
                    {place.phone}
                  </a>
                </>
              )}
            </p>
          </li>
        ))}
      </Entries>
    </>
  );
};

/** phone_*: what the phone app was told to do. */
export const PhoneCard: ToolCallMessagePartComponent<Record<string, unknown>, PhoneResult> = ({
  result,
  status,
}) => {
  const icon = <SmartphoneIcon />;
  // A yes from here wouldn't reach the phone, which is what does it.
  if (status.type === "requires-action") {
    return <Line icon={icon}>Waiting for your yes on the phone</Line>;
  }
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        For your phone
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  return <Line icon={icon}>{result.says}, on your phone</Line>;
};

/** phone_notifications: what was among the phone's notifications. */
export const NotificationsCard: ToolCallMessagePartComponent<
  Record<string, unknown>,
  PhoneNotificationsResult
> = ({ result, status }) => {
  const icon = <SmartphoneIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at your phone's notifications
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  if (!result.notifications?.length) return <Line icon={icon}>Nothing new on your phone</Line>;
  return (
    <>
      {result.notifications.map(({ app, from, texts }) => (
        <Line key={`${app} ${from}`} icon={icon}>
          {from} on {app}: {texts.join(" ")}
        </Line>
      ))}
    </>
  );
};

/** phone_screen: what was on the phone. The picture isn't kept. */
export const ScreenCard: ToolCallMessagePartComponent<
  Record<string, unknown>,
  PhoneScreenResult
> = ({ result, status }) => {
  const icon = <SmartphoneIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at your phone's screen
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  return <Line icon={icon}>Looked at {result.app ?? "your phone's screen"}</Line>;
};

/** places_drive: how long it takes, and ways to set off. */
export const DriveCard: ToolCallMessagePartComponent<{ to?: string }, DriveResult> = ({
  result,
  status,
}) => {
  const icon = <CarIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Checking the traffic
      </Waiting>
    );
  }
  const { drive, address, answer, error } = result;
  return (
    <>
      {error ? (
        <Problem icon={icon}>{error}</Problem>
      ) : (
        <Line icon={icon}>
          {answer} {address}
        </Line>
      )}
      {drive && (
        <div className="my-2 flex flex-wrap gap-2">
          <Button size="lg" className="h-12" asChild>
            <a href={drive.navigateUrl} target="_blank" rel="noopener noreferrer">
              <NavigationIcon />
              Navigate
            </a>
          </Button>
          <RideButtons drive={drive} />
          {drive.inSettings && (
            <Button
              variant="outline"
              size="lg"
              className="h-12"
              onClick={() => openSettings("connections")}
            >
              Open Settings
            </Button>
          )}
        </div>
      )}
    </>
  );
};

/** contacts_find: people, with numbers to call and addresses to write to. */
export const ContactsCard: ToolCallMessagePartComponent<{ name?: string }, ContactsResult> = ({
  result,
  status,
}) => {
  const icon = <ContactIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking in your contacts
      </Waiting>
    );
  }
  // "+1 555 010 0199 (mobile)" is called without what kind it is.
  const bare = (value: string) => value.replace(/ \(.*\)$/, "");
  return (
    <>
      {result.error && <Problem icon={icon}>{result.error}</Problem>}
      {result.errors?.map(({ account, error }) => (
        <Problem key={account} icon={icon}>
          {account}: {error}
        </Problem>
      ))}
      {result.note && <Line icon={icon}>{result.note}</Line>}
      {result.contacts.length > 0 && (
        <Entries label="Contacts">
          {result.contacts.map((contact) => (
            <li key={`${contact.account} ${contact.name}`} className="space-y-0.5 py-3">
              <p className="text-foreground font-medium">{contact.name}</p>
              {contact.phones?.map((phone) => (
                <p key={phone}>
                  <a href={`tel:${bare(phone)}`} className={link}>
                    {phone}
                  </a>
                </p>
              ))}
              {contact.emails?.map((email) => (
                <p key={email}>
                  <a href={`mailto:${bare(email)}`} className={link}>
                    {email}
                  </a>
                </p>
              ))}
              {[
                ...(contact.addresses ?? []),
                contact.work,
                contact.birthday && `Birthday ${contact.birthday}`,
              ]
                .filter(Boolean)
                .map((line) => (
                  <p key={line} className="text-muted-foreground">
                    {line}
                  </p>
                ))}
            </li>
          ))}
        </Entries>
      )}
    </>
  );
};

/** sums_calculate, sums_money and sums_time: the answer as it was worked out. */
export const SumCard: ToolCallMessagePartComponent<Record<string, unknown>, SumResult> = ({
  result,
  status,
}) => {
  const icon = <CalculatorIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Working it out
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  return <Line icon={icon}>{result.answer}</Line>;
};

/** sports_scores: a team's games, or a league's. */
export const SportsCard: ToolCallMessagePartComponent<{ team?: string }, SportsResult> = ({
  result,
  status,
}) => {
  const icon = <TrophyIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Checking the scores
      </Waiting>
    );
  }
  const { title = "Games", games = [], note, error } = result;
  if (error) return <Problem icon={icon}>{error}</Problem>;
  return (
    <>
      <Line icon={icon}>{games.length ? title : `${title}. ${note ?? ""}`}</Line>
      {games.length > 0 && (
        <Entries label={title}>
          {games.map((game) => (
            <li key={game} className="text-muted-foreground py-2.5">
              {game}
            </li>
          ))}
        </Entries>
      )}
    </>
  );
};
