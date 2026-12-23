import type {
  ManualFindResult,
  ManualListResult,
  ManualSaveResult,
  UpkeepRecord,
  UpkeepResult,
} from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { BookOpenTextIcon, WrenchIcon } from "lucide-react";
import type { ReactNode } from "react";
import { shortDate } from "@/features/settings/parts";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { uploadUrl } from "@/runtime/attachment-adapter";

function FileLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-foreground underline underline-offset-4"
    >
      {children}
    </a>
  );
}

/** manuals_find: which manual and pages the answer comes from, each opening at that page. */
export const ManualFindCard: ToolCallMessagePartComponent<
  { product?: string },
  ManualFindResult
> = ({ args, result, status }) => {
  const icon = <BookOpenTextIcon />;
  if (!result) {
    return (
      <Waiting
        icon={icon}
        status={status}
      >{`Looking in the ${args?.product ?? ""} manual`}</Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  const manuals = [...new Map(result.pages.map((p) => [p.uploadId, p.manual]))];
  return (
    <div className="my-1">
      {manuals.map(([uploadId, manual]) => {
        const pages = result.pages.flatMap((p) => (p.uploadId === uploadId && p.page) || []);
        return (
          <Line key={uploadId} icon={icon}>
            From the manual: <FileLink href={uploadUrl(uploadId)}>{manual}</FileLink>
            {pages.length > 0 && (pages.length === 1 ? ", page " : ", pages ")}
            {pages.map((page, i) => (
              <span key={page}>
                {i > 0 && ", "}
                <FileLink href={`${uploadUrl(uploadId)}#page=${page}`}>{page}</FileLink>
              </span>
            ))}
          </Line>
        );
      })}
    </div>
  );
};

/** Pages that refuse Alfred, for the owner to open. */
export function BlockedLinks({ links = [] }: { links?: ManualSaveResult["blocked"] }) {
  return links.map(({ url, title }) => (
    <span key={url} className="mt-1 block">
      <FileLink href={url}>{title}</FileLink>
    </span>
  ));
}

/** manuals_save: what was kept, or why it wasn't. */
export const ManualSaveCard: ToolCallMessagePartComponent<
  { product?: string; model?: string },
  ManualSaveResult
> = ({ args, result, status }) => {
  const icon = <BookOpenTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>{`Fetching the ${args?.model ?? ""} manual`}</Waiting>
    );
  }
  const { manual, suggestions = [] } = result;
  if (result.error || !manual) {
    return (
      <Problem icon={icon}>
        This manual wasn't kept: {result.error}
        <BlockedLinks links={result.blocked} />
      </Problem>
    );
  }
  return (
    <Line icon={icon}>
      {manual.uploadId ? (
        <>
          Saved the manual:{" "}
          <FileLink href={uploadUrl(manual.uploadId)}>
            {manual.product}, {manual.model}
          </FileLink>
        </>
      ) : (
        `Saved: ${manual.product}, ${manual.model}`
      )}
      {result.warning && <span className="text-rose"> {result.warning}</span>}
      <BlockedLinks links={result.blocked} />
      {suggestions.length > 0 && (
        <span className="mt-1 block">
          It asks for:{" "}
          {suggestions
            .map((s) => `${s.task}, ${everyWords(s)}${s.page ? ` (page ${s.page})` : ""}`)
            .join("; ")}
        </span>
      )}
    </Line>
  );
};

/** "every 3 months", "every week". */
export const everyWords = ({ every, unit }: Pick<UpkeepRecord, "every" | "unit">) =>
  every === 1 ? `every ${unit}` : `every ${every} ${unit}s`;

/** manuals_list: a quiet line, as the answer says what matters. */
export const ManualListCard: ToolCallMessagePartComponent<
  Record<string, never>,
  ManualListResult
> = ({ result, status }) => {
  const icon = <BookOpenTextIcon />;
  return result ? (
    <Line icon={icon}>Looked at your things and their upkeep</Line>
  ) : (
    <Waiting icon={icon} status={status}>
      Looking at your things
    </Waiting>
  );
};

/** manuals_upkeep and manuals_done: the task, and when it's next due. */
export const UpkeepCard: ToolCallMessagePartComponent<
  { product?: string; task?: string },
  UpkeepResult
> = ({ args, result, status }) => {
  const icon = <WrenchIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>{`Noting the upkeep of ${args?.product ?? ""}`}</Waiting>
    );
  }
  const { upkeep, product, error } = result;
  if (error || !upkeep) return <Problem icon={icon}>{error ?? "That didn't work."}</Problem>;
  return (
    <Line icon={icon}>
      {product}: {upkeep.task}, {everyWords(upkeep)}. Next due {shortDate(`${upkeep.due}T12:00:00`)}
    </Line>
  );
};
