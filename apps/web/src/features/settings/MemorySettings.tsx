import type { MemoryFact } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PencilIcon, SearchIcon, TrashIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { PageHeading, Section, shortDate } from "./parts";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
/** Past this many facts, a search box helps find one. */
const SEARCH_FROM = 7;
const MAX_LENGTH = 500;

/** Facts whose words include every word of the search, newest first. */
export function filterFacts(facts: MemoryFact[], search: string): MemoryFact[] {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  return facts
    .filter((f) => {
      const text = `${f.fact} ${f.category ?? ""}`.toLowerCase();
      return terms.every((t) => text.includes(t));
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function AddFact() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.memory });
  const [text, setText] = useState("");
  const add = useMutation({
    mutationFn: (fact: string) => api<MemoryFact>("/api/memory", jsonBody({ fact })),
    onSuccess: () => {
      setText("");
      void refresh();
    },
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) add.mutate(text.trim());
  };
  return (
    <form onSubmit={submit} className="mt-5 flex gap-2">
      <Input
        id="memory-add"
        value={text}
        maxLength={MAX_LENGTH}
        onChange={(e) => setText(e.target.value)}
        aria-label="Something for Alfred to remember"
        placeholder="I take my coffee black"
        className="h-9 flex-1"
      />
      <Button type="submit" disabled={!text.trim() || add.isPending}>
        Remember
      </Button>
    </form>
  );
}

function FactEditor({ fact, onDone }: { fact: MemoryFact; onDone: () => void }) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.memory });
  const [text, setText] = useState(fact.fact);
  const save = useMutation({
    mutationFn: (next: string) =>
      api<MemoryFact>(`/api/memory/${fact.id}`, jsonBody({ fact: next }, "PATCH")),
    onSuccess: () => {
      void refresh();
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = text.trim();
    if (!next || next === fact.fact) return onDone();
    save.mutate(next);
  };
  return (
    <form
      onSubmit={submit}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center"
    >
      <Input
        autoFocus
        value={text}
        maxLength={MAX_LENGTH}
        onChange={(e) => setText(e.target.value)}
        aria-label="Change this memory"
        className="h-8 flex-1"
      />
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={save.isPending}>
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function FactRow({ fact, index }: { fact: MemoryFact; index: number }) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.memory });
  const [editing, setEditing] = useState(false);
  const changeRef = useFocusOnClose<HTMLButtonElement>(editing);
  const rowRef = useRef<HTMLLIElement>(null);
  const forget = useMutation({
    mutationFn: () => api(`/api/memory/${fact.id}`, { method: "DELETE" }),
    onSuccess: () => {
      // The row goes away; keep focus nearby: the next fact, the one before, or the add box.
      const row = rowRef.current;
      const near = row?.nextElementSibling ?? row?.previousElementSibling;
      const target = near?.querySelector("button") ?? document.getElementById("memory-add");
      (target as HTMLElement | null)?.focus();
      void refresh();
      toast("Forgotten", {
        description: fact.fact,
        action: {
          label: "Undo",
          onClick: () =>
            void api("/api/memory", jsonBody({ fact: fact.fact, category: fact.category }))
              .then(refresh)
              .catch((error: Error) => toast.error(error.message)),
        },
      });
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <motion.li
      ref={rowRef}
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -12, transition: { duration: 0.18 } }}
      transition={{ duration: 0.28, delay: Math.min(index, 8) * 0.03, ease: EASE_OUT }}
      className="group/fact border-border/70 flex items-start gap-3 border-b py-3 last:border-b-0"
    >
      {editing ? (
        <FactEditor fact={fact} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <p className="text-foreground text-sm leading-relaxed [overflow-wrap:anywhere]">
              {fact.fact}
            </p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {fact.category
                ? `${fact.category}, added ${shortDate(fact.createdAt)}`
                : `Added ${shortDate(fact.createdAt)}`}
            </p>
          </div>
          <div className="flex shrink-0 gap-0.5 opacity-60 transition-opacity group-hover/fact:opacity-100 group-focus-within/fact:opacity-100">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              ref={changeRef}
              aria-label={`Change “${fact.fact}”`}
              onClick={() => setEditing(true)}
            >
              <PencilIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="hover:text-rose size-8"
              aria-label={`Forget “${fact.fact}”`}
              disabled={forget.isPending}
              onClick={() => forget.mutate()}
            >
              <TrashIcon />
            </Button>
          </div>
        </>
      )}
    </motion.li>
  );
}

export function MemorySettings() {
  const facts = useQuery({
    queryKey: queryKeys.memory,
    queryFn: () => api<MemoryFact[]>("/api/memory"),
  });
  const [search, setSearch] = useState("");
  const all = facts.data ?? [];
  const shown = useMemo(() => filterFacts(all, search), [all, search]);

  return (
    <div>
      <PageHeading
        title="Memory"
        more={
          <p>
            It adds to these when you ask it to remember something, and forgets when you ask. You
            can also change them here.
          </p>
        }
      >
        What Alfred knows about you in every chat.
      </PageHeading>

      <AddFact />

      <Section title={all.length ? `What Alfred knows (${all.length})` : "Nothing yet"}>
        {facts.isError && (
          <p className="text-rose mt-2 text-sm">Couldn't load memories: {facts.error.message}</p>
        )}
        {facts.isPending ? (
          <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
        ) : all.length === 0 ? (
          <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
            Tell Alfred something like “remember that my sister is called Maya” in any chat, or
            write it above.
          </p>
        ) : (
          <>
            {all.length >= SEARCH_FROM && (
              <div className="relative mt-3">
                <SearchIcon
                  aria-hidden
                  className="text-muted-foreground pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2"
                />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Find a memory"
                  placeholder="Find a memory"
                  className="h-8 ps-8 text-sm"
                />
              </div>
            )}
            <ul className="mt-1">
              <AnimatePresence initial={false}>
                {shown.map((fact, i) => (
                  <FactRow key={fact.id} fact={fact} index={i} />
                ))}
              </AnimatePresence>
            </ul>
            {search && shown.length === 0 && (
              <p className="text-muted-foreground mt-3 text-sm">No memory mentions that.</p>
            )}
          </>
        )}
      </Section>
    </div>
  );
}
