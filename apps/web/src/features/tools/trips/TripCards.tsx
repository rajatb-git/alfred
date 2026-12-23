import type { TripRecord, TripResult, TripsListResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { LuggageIcon } from "lucide-react";
import {
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Skipped,
  stateOf,
} from "@/features/tools/google/parts";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { dateRange } from "@/features/trips/format";
import { openTripDay, openTrips } from "@/features/trips/route";

const icon = <LuggageIcon />;

const TripLink = ({ trip }: { trip: Pick<TripRecord, "id" | "title"> }) => (
  <button
    type="button"
    onClick={() => openTrips(trip.id)}
    className="text-foreground underline underline-offset-4"
  >
    {trip.title}
  </button>
);

/** Everything that adds to a trip or changes it: what happened, with a way to its page. */
export const TripCard: ToolCallMessagePartComponent<{ trip?: string }, TripResult> = ({
  result,
  status,
}) => {
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Working on your trip
      </Waiting>
    );
  }
  const { trip, booking, note, error } = result;
  if (error || !trip) return <Problem icon={icon}>{error ?? "That didn't work."}</Problem>;
  return (
    <Line icon={icon}>
      <TripLink trip={trip} />, {dateRange(trip)}.{booking && ` Added ${booking.title}.`}
      {note && ` ${note}`}
    </Line>
  );
};

/** trips_list: each trip, to open. */
export const TripListCard: ToolCallMessagePartComponent<Record<string, never>, TripsListResult> = ({
  result,
  status,
}) => {
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at your trips
      </Waiting>
    );
  }
  if (!result.trips?.length) return <Line icon={icon}>No trips coming up</Line>;
  return (
    <Line icon={icon}>
      Looked at{" "}
      {result.trips.map((trip, i) => (
        <span key={trip.id}>
          {i > 0 && ", "}
          <TripLink trip={trip} />
        </span>
      ))}
    </Line>
  );
};

/** trips_remove: a line for a booking or section, and a card that asks for a whole trip. */
export const TripRemoveCard: ToolCallMessagePartComponent<
  { trip?: string; booking?: string; section?: string },
  TripResult
> = (props) => {
  const { args, result, status } = props;
  if (!props.approval) {
    if (!result) {
      return (
        <Waiting icon={icon} status={status}>
          Taking it off the trip
        </Waiting>
      );
    }
    return result.error ? (
      <Problem icon={icon}>{result.error}</Problem>
    ) : (
      <Line icon={icon}>{result.note}</Line>
    );
  }
  const state = stateOf(props, result);
  return (
    <ActionCard label="Remove trip" icon={icon} state={state} heading="Trips">
      <p className="font-display text-foreground mt-2 text-[1.45rem] leading-snug font-medium">
        Remove {args?.trip}
      </p>
      {state === "pending" && (
        <p className="text-muted-foreground mt-1 text-sm">
          Its page and bookings are deleted from Alfred. Nothing is cancelled with the airline or
          hotel.
        </p>
      )}
      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>{result?.error}</Failed>
      ) : state === "done" ? (
        <Done>{result?.note}</Done>
      ) : (
        <ApprovalBar
          props={props}
          approve="Remove"
          decline="Keep it"
          working="Removing the trip"
          declined="Kept"
          danger
        />
      )}
    </ActionCard>
  );
};

/** trips_answer: that it's settled, with a way to the trip when it's about one. */
export const TripAnswerCard: ToolCallMessagePartComponent<{ answer?: string }, TripResult> = (
  props,
) => {
  if (!props.result || props.result.trip || props.result.error) return <TripCard {...props} />;
  return <Line icon={icon}>Settled: {props.args?.answer}</Line>;
};

/** trips_today and trips_keep: one line that opens the page for the day. */
export const TripTodayCard: ToolCallMessagePartComponent<{ trip?: string }, TripResult> = ({
  result,
  status,
}) => {
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at your day
      </Waiting>
    );
  }
  const { trip, note, error } = result;
  if (error || !trip) return <Problem icon={icon}>{error ?? "That didn't work."}</Problem>;
  return (
    <Line icon={icon}>
      {note ?? "Looked at your day."}{" "}
      <button
        type="button"
        onClick={() => openTripDay(trip.id)}
        className="text-foreground underline underline-offset-4"
      >
        Open {trip.title} on the day
      </button>
    </Line>
  );
};
