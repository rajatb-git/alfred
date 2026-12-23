import type { WeatherResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { CloudSunIcon, TriangleAlertIcon } from "lucide-react";
import { asDate, degrees, skyOf } from "@/features/trips/format";
import { Problem, Waiting } from "../web/parts";

const icon = <CloudSunIcon />;

/** weather_get: alerts, the weather now, and the days ahead. */
export const WeatherCard: ToolCallMessagePartComponent<{ place?: string }, WeatherResult> = ({
  result,
  status,
}) => {
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Checking the weather
      </Waiting>
    );
  }
  const { place, alerts = [], now, days = [], error } = result;
  return (
    <>
      {alerts.map(({ event, until }) => (
        <Problem key={`${event} ${until}`} icon={<TriangleAlertIcon />}>
          {event}
          {until && ` until ${until}`}
        </Problem>
      ))}
      {error && <Problem icon={icon}>{error}</Problem>}
      {days.length > 0 && (
        <section
          aria-label={`Weather, ${place}`}
          className="border-border/70 my-2 rounded-xl border p-4"
        >
          <h3 className="text-foreground text-sm font-medium first-letter:uppercase">{place}</h3>
          <p className="text-muted-foreground text-sm">{now}</p>
          <ul className="mt-3 flex [scrollbar-width:thin] gap-6 overflow-x-auto pb-2">
            {days.map(({ date, code, high, low }) => {
              const { Icon, word } = skyOf(code);
              return (
                <li key={date} className="shrink-0 text-center text-sm">
                  <p className="text-muted-foreground">
                    {asDate(date).toLocaleDateString(undefined, { weekday: "short" })}
                  </p>
                  <Icon role="img" aria-label={word} className="text-brass mx-auto my-1.5 size-6" />
                  <p className="text-foreground tabular-nums">
                    {degrees(high)} <span className="text-muted-foreground">{degrees(low)}</span>
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
};
