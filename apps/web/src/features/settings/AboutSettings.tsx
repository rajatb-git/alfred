import type { AboutInfo } from "@alfred/shared";
import { useQuery } from "@tanstack/react-query";
import { formatShortcut, SHORTCUTS } from "@/features/command/shortcuts";
import { api } from "@/lib/api";
import { CopyField } from "./CopyField";
import { PageHeading, Section, shortDate } from "./parts";

const SEARCH_NAMES: Record<AboutInfo["search"]["provider"], string> = {
  searxng: "SearXNG",
  brave: "Brave Search",
  tavily: "Tavily",
  wikipedia: "Wikipedia only",
};

const dateAndTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function AboutSettings() {
  const about = useQuery({ queryKey: ["about"], queryFn: () => api<AboutInfo>("/api/about") });
  const info = about.data;

  return (
    <div>
      <PageHeading title="About Alfred">
        Your private assistant, running on your own server.
      </PageHeading>

      {about.isError && (
        <p className="text-rose mt-4 text-sm">Couldn't load these details: {about.error.message}</p>
      )}

      {info && (
        <Section title="This server">
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Version</dt>
            <dd className="text-foreground">{info.version}</dd>
            {info.deployedAt && (
              <>
                <dt className="text-muted-foreground">Deployed on</dt>
                <dd className="text-foreground">{dateAndTime(info.deployedAt)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">Running since</dt>
            <dd className="text-foreground">{dateAndTime(info.startedAt)}</dd>
            <dt className="text-muted-foreground">Address</dt>
            <dd className="text-foreground [overflow-wrap:anywhere]">{info.publicUrl}</dd>
            <dt className="text-muted-foreground">Ollama</dt>
            <dd className="text-foreground [overflow-wrap:anywhere]">{info.ollamaUrl}</dd>
            <dt className="text-muted-foreground">Web search</dt>
            <dd className="text-foreground">{SEARCH_NAMES[info.search.provider]}</dd>
            <dt className="text-muted-foreground">Node.js</dt>
            <dd className="text-foreground">{info.node}</dd>
          </dl>
          {!info.search.configured && (
            <p className="text-muted-foreground mt-3 max-w-prose text-xs leading-relaxed">
              To search the whole web, add SEARXNG_URL, BRAVE_API_KEY or TAVILY_API_KEY to Alfred's
              settings file and restart it.
            </p>
          )}
        </Section>
      )}

      {info && info.changes.length > 0 && (
        <Section title="What's live">
          <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
            The middle number is the pull request on GitHub, so 0.12.0 has everything up to number
            12. A last number above 0 counts changes made after it.
          </p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {info.changes.map((change) => (
              <div key={change.version} className="contents">
                <dt className="text-foreground tabular-nums">{change.version}</dt>
                <dd>
                  <span className="text-foreground">{change.title}</span>
                  <span className="text-muted-foreground block text-xs">
                    {shortDate(`${change.date}T12:00:00`)}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      {info && (
        <Section title="Your data">
          <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
            Chats, memories, uploads and the keys for your accounts all live in this folder. To back
            Alfred up, stop it and copy the folder.
          </p>
          <CopyField label="Data folder" value={info.dataDir} />
        </Section>
      )}

      <Section title="Keyboard shortcuts">
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
          {SHORTCUTS.map((shortcut) => (
            <div key={shortcut.id} className="contents">
              <dt className="text-foreground">{shortcut.label}</dt>
              <dd>
                <kbd className="border-border bg-background/50 text-muted-foreground rounded border px-1.5 py-0.5 font-mono text-xs">
                  {formatShortcut(shortcut.id)}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}
