import type { ManualFindResult, ManualSaveResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { BookOpenTextIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Line, Problem, Waiting } from "@/features/tools/home/HomeCards";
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
  const { manual } = result;
  if (result.error || !manual) {
    return <Problem icon={icon}>This manual wasn't kept: {result.error}</Problem>;
  }
  return (
    <Line icon={icon}>
      Saved the manual:{" "}
      <FileLink href={uploadUrl(manual.uploadId)}>
        {manual.product}, {manual.model}
      </FileLink>
      {result.warning && <span className="text-rose"> {result.warning}</span>}
    </Line>
  );
};
