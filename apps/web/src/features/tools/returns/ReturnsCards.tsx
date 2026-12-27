import type { ReturnsResult, ReturnView } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { Undo2Icon } from "lucide-react";
import type { ReactNode } from "react";
import { gmailThreadUrl } from "@/features/tools/google/format";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { useLivelyList } from "@/hooks/use-lively-list";

/** What can still go back, each opening the email it came from. */
export function ReturnList({
  returns,
  action,
}: {
  returns: ReturnView[];
  action?: (item: ReturnView) => ReactNode;
}) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-2">
      {returns.map((item) => {
        const name = `${item.item} from ${item.store}`;
        return (
          <li
            key={item.id}
            className="border-border/70 flex items-start gap-3 border-b py-2.5 last:border-b-0"
          >
            <Undo2Icon aria-hidden className="text-brass mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 text-sm">
              {item.threadId ? (
                <a
                  href={gmailThreadUrl(item.account ?? "", item.threadId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  {name}
                </a>
              ) : (
                <p className="text-foreground">{name}</p>
              )}
              <p className="text-muted-foreground">
                {item.says}
                {item.price && ` It cost ${item.price}.`}
              </p>
            </div>
            {action?.(item)}
          </li>
        );
      })}
    </ul>
  );
}

/** returns_list, returns_add and returns_done. */
export const ReturnsCard: ToolCallMessagePartComponent<Record<string, unknown>, ReturnsResult> = ({
  result,
  status,
}) => {
  const icon = <Undo2Icon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at your returns
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  const { returns, note } = result;
  if (!returns?.length) return <Line icon={icon}>{note ?? "Nothing that can still go back"}</Line>;
  return (
    <section
      aria-label="What can still go back"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <Undo2Icon className="size-3.5" />
        What can still go back
      </p>
      {note && <p className="text-rose mt-2 text-sm">{note}</p>}
      <ReturnList returns={returns} />
    </section>
  );
};
