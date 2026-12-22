import type { DriveFileView, DriveReadResult, DriveSearchResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { FileTextIcon } from "lucide-react";
import { shortDate } from "@/features/settings/parts";
import { Line, Problem, Waiting } from "@/features/tools/home/HomeCards";
import { AccountErrors, AccountTag } from "./parts";

function FileName({ file }: { file: DriveFileView }) {
  return (
    <a
      href={file.link}
      target="_blank"
      rel="noopener noreferrer"
      className="text-foreground underline-offset-4 hover:underline"
    >
      {file.name}
    </a>
  );
}

/** drive_search: the files found, each opening in Drive. */
export const DriveSearchCard: ToolCallMessagePartComponent<
  { query?: string },
  DriveSearchResult
> = ({ args, result, status }) => {
  const icon = <FileTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Searching Google Drive
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>Couldn't search Drive: {result.error}</Problem>;
  const title = args?.query ? `Drive files for “${args.query}”` : "Newest in Drive";
  return (
    <section
      aria-label={title}
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <FileTextIcon className="size-3.5" />
        {title}
      </p>
      {result.files.length === 0 && !result.errors && (
        <p className="text-muted-foreground mt-2 text-sm">No files matched.</p>
      )}
      <ul className="mt-2 space-y-2 text-sm">
        {result.files.map((file) => (
          <li key={`${file.account} ${file.id}`}>
            <p className="flex items-baseline gap-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <FileName file={file} />
              </span>
              <AccountTag account={file.account} className="ms-auto shrink-0" />
            </p>
            <p className="text-muted-foreground text-xs">
              {file.kind}
              {file.modified && `, changed ${shortDate(`${file.modified}T12:00:00`)}`}
            </p>
          </li>
        ))}
      </ul>
      <AccountErrors errors={result.errors} />
    </section>
  );
};

/** drive_read: one line that opens the file. */
export const DriveReadCard: ToolCallMessagePartComponent<{ id?: string }, DriveReadResult> = ({
  result,
  status,
}) => {
  const icon = <FileTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Reading a file from Drive
      </Waiting>
    );
  }
  const { file, error } = result;
  if (error) {
    return (
      <Problem icon={icon}>
        Couldn't read {file ? <FileName file={file} /> : "the file"}: {error}
      </Problem>
    );
  }
  return <Line icon={icon}>Read {file && <FileName file={file} />}</Line>;
};
