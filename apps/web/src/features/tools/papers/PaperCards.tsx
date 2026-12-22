import type {
  ManualFindResult,
  ManualSaveResult,
  PackagesListResult,
  PaperlessReadResult,
  PaperlessSearchResult,
} from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { BookOpenTextIcon, FileTextIcon, PackageIcon } from "lucide-react";
import type { ReactNode } from "react";
import { shortDate } from "@/features/settings/parts";
import { Line, Problem, Waiting } from "@/features/tools/home/HomeCards";
import { uploadUrl } from "@/runtime/attachment-adapter";
import { PackageList } from "./PackageList";

/** A titled card with a list in it. */
function ListCard({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs [&_svg]:size-3.5">
        {icon}
        {title}
      </p>
      {children}
    </section>
  );
}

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

/** packages_list: what's on its way, and what came. */
export const PackagesCard: ToolCallMessagePartComponent<
  Record<string, never>,
  PackagesListResult
> = ({ result, status }) => {
  const icon = <PackageIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking for shipping emails
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  if (!result.packages.length) return <Line icon={icon}>No packages on their way</Line>;
  return (
    <ListCard title="Your packages" icon={icon}>
      {result.note && <p className="text-rose mt-2 text-sm">{result.note}</p>}
      <PackageList packages={result.packages} />
    </ListCard>
  );
};

/** paperless_search: the documents found, each opening in Paperless. */
export const PaperlessSearchCard: ToolCallMessagePartComponent<
  { query?: string },
  PaperlessSearchResult
> = ({ args, result, status }) => {
  const icon = <FileTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Searching Paperless
      </Waiting>
    );
  }
  if (result.error) {
    return <Problem icon={icon}>Couldn't search Paperless: {result.error}</Problem>;
  }
  const what = args?.query ? ` for “${args.query}”` : "";
  if (!result.documents.length) return <Line icon={icon}>Nothing in Paperless{what}</Line>;
  return (
    <ListCard title={args?.query ? `Paperless${what}` : "Newest in Paperless"} icon={icon}>
      <ul className="mt-2 space-y-2 text-sm">
        {result.documents.map((doc) => (
          <li key={doc.id}>
            <FileLink href={doc.url}>{doc.title}</FileLink>
            <p className="text-muted-foreground text-xs">
              {[doc.correspondent, doc.type, doc.date && shortDate(`${doc.date}T12:00:00`)]
                .filter(Boolean)
                .join(", ")}
            </p>
          </li>
        ))}
      </ul>
      {result.total > result.documents.length && (
        <p className="text-muted-foreground mt-2 text-xs">
          The first {result.documents.length} of {result.total}
        </p>
      )}
    </ListCard>
  );
};

/** paperless_read: one line that opens the document. */
export const PaperlessReadCard: ToolCallMessagePartComponent<
  { id?: number },
  PaperlessReadResult
> = ({ result, status }) => {
  const icon = <FileTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Reading a document
      </Waiting>
    );
  }
  if (result.error || !result.url) {
    return <Problem icon={icon}>Couldn't read the document: {result.error}</Problem>;
  }
  return (
    <Line icon={icon}>
      Read <FileLink href={result.url}>{result.title}</FileLink>
    </Line>
  );
};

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
