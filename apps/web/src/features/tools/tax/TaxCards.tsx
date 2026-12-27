import type { TaxPaperView, TaxResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";
import { gmailThreadUrl } from "@/features/tools/google/format";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { useLivelyList } from "@/hooks/use-lively-list";
import { cn } from "@/lib/utils";

const ICONS = { ready: CircleCheckIcon, coming: CircleDashedIcon, late: CircleAlertIcon };

/** Tax forms, each with whether it's here. */
export function TaxList({
  papers,
  action,
}: {
  papers: TaxPaperView[];
  action?: (paper: TaxPaperView) => ReactNode;
}) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-2">
      {papers.map((paper) => {
        const Icon = ICONS[paper.status];
        const name = [paper.payer, paper.forms.join(", ")].filter(Boolean).join(", ");
        return (
          <li
            key={paper.id}
            className="border-border/70 flex items-start gap-3 border-b py-2.5 last:border-b-0"
          >
            <Icon
              aria-hidden
              className={cn(
                "mt-0.5 size-4 shrink-0",
                paper.status === "late" ? "text-rose" : "text-brass",
              )}
            />
            <div className="min-w-0 flex-1 text-sm">
              {paper.threadId ? (
                <a
                  href={gmailThreadUrl(paper.account ?? "", paper.threadId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  {name}
                </a>
              ) : (
                <p className="text-foreground">{name}</p>
              )}
              <p className="text-muted-foreground">{paper.says}</p>
            </div>
            {action?.(paper)}
          </li>
        );
      })}
    </ul>
  );
}

/** tax_list, tax_add and tax_mark. */
export const TaxCard: ToolCallMessagePartComponent<Record<string, unknown>, TaxResult> = ({
  result,
  status,
}) => {
  const icon = <FileTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at your tax forms
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  const { papers, year, summary, note } = result;
  if (!papers?.length) return <Line icon={icon}>{note ?? summary}</Line>;
  return (
    <section
      aria-label="Your tax forms"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <FileTextIcon className="size-3.5" />
        Your tax forms for {year}
      </p>
      {note && <p className="text-rose mt-2 text-sm">{note}</p>}
      <TaxList papers={papers} />
    </section>
  );
};
