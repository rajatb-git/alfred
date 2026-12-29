import type { ManualRecord, ManualSaveResult, UploadRecord } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, TrashIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BlockedLinks } from "@/features/tools/manuals/ManualCards";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { ApiError, api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { uploadUrl } from "@/runtime/attachment-adapter";
import { ProductDetails } from "./ProductDetails";
import { Field, FormButtons, PageHeading, Section, shortDate } from "./parts";

/** "Breville BES500, 72 pages, warranty until 3 Jun 2028. Descale due 1 Jan". */
function aboutOf({ product, model, pages, warrantyUntil, upkeep }: ManualRecord): string {
  const day = (iso: string) => shortDate(`${iso}T12:00:00`);
  const about = [
    model !== product && model,
    pages && `${pages} pages`,
    warrantyUntil && `warranty until ${day(warrantyUntil)}`,
  ];
  const next = upkeep[0] && `${upkeep[0].task} due ${day(upkeep[0].due)}`;
  return [about.filter(Boolean).join(", "), next].filter(Boolean).join(". ");
}

function AddManual({ onDone }: { onDone: () => void }) {
  const client = useQueryClient();
  const [product, setProduct] = useState("");
  const [model, setModel] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [noManual, setNoManual] = useState(false);
  const noManualId = useId();
  const save = useMutation({
    mutationFn: async () => {
      if (!file)
        return api<ManualSaveResult>(
          "/api/manuals",
          // The label can be behind the cooker, and without a manual to find nothing needs it.
          jsonBody({ product, model: model || product, noManual, ...(url.trim() && { url }) }),
        );
      const form = new FormData();
      form.append("file", file);
      const upload = await api<UploadRecord>("/api/uploads", { method: "POST", body: form });
      return api<ManualSaveResult>(
        "/api/manuals",
        jsonBody({ product, model, uploadId: upload.id }),
      );
    },
    onSuccess: ({ manual, warning }) => {
      void client.invalidateQueries({ queryKey: queryKeys.manuals });
      if (warning) toast.warning(`Saved ${manual?.model}`, { description: warning });
      else toast.success(`Saved ${manual?.model}`);
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form
      onSubmit={submit}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="border-border bg-background/30 mt-4 rounded-xl border p-4"
    >
      <div className="space-y-3.5">
        <Field label="Product">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={product}
              maxLength={80}
              onChange={(e) => setProduct(e.target.value)}
              placeholder="Espresso machine"
            />
          )}
        </Field>
        <Field
          label="Make and model"
          hint="The exact model is on a label, often under or behind the product."
        >
          {(id) => (
            <Input
              id={id}
              required={!noManual}
              value={model}
              maxLength={80}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Breville BES500"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field
          label="Manual file"
          hint="Leave this and the address empty, and Alfred looks for the manual online."
        >
          {(id) => (
            <Input
              id={id}
              type="file"
              accept=".pdf,.docx,.txt,.md,.html"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          )}
        </Field>
        <Field label="Or its web address" hint="The address of the PDF itself.">
          {(id) => (
            <Input
              id={id}
              disabled={Boolean(file)}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
      </div>
      <label htmlFor={noManualId} className="mt-3.5 flex items-center gap-2.5 text-sm">
        <input
          id={noManualId}
          type="checkbox"
          checked={noManual}
          disabled={Boolean(file) || Boolean(url.trim())}
          onChange={(e) => setNoManual(e.target.checked)}
          className="accent-brass size-4"
        />
        It has no manual, just keep the product
      </label>
      {save.isError && (
        <p role="alert" className="text-rose mt-3.5 text-sm leading-relaxed">
          {save.error.message}
          {save.error instanceof ApiError && (
            <BlockedLinks links={(save.error.body as ManualSaveResult | null)?.blocked} />
          )}
        </p>
      )}
      <FormButtons
        busy={save.isPending}
        label="Save"
        busyLabel={file || url.trim() || noManual ? "Saving" : "Looking for it"}
        onCancel={onDone}
      />
    </form>
  );
}

export function ManualsSettings() {
  const client = useQueryClient();
  const manuals = useQuery({
    queryKey: queryKeys.manuals,
    queryFn: () => api<ManualRecord[]>("/api/manuals"),
  });
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);
  const [deleting, setDeleting] = useState<ManualRecord | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (manual: ManualRecord) => api(`/api/manuals/${manual.id}`, { method: "DELETE" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.manuals }),
    onError: (error) => toast.error(error.message),
  });

  return (
    <div>
      <PageHeading
        title="Manuals and upkeep"
        more={
          <>
            <p>
              Give the make and model once, here or in a chat, and Alfred finds the right manual.
              Then ask how to clean, use or fix it.
            </p>
            <p>Alfred can also say when something is due, such as descaling.</p>
          </>
        }
      >
        How to use and look after the things you own.
      </PageHeading>
      {adding ? (
        <AddManual onDone={() => setAdding(false)} />
      ) : (
        <Button ref={addRef} variant="outline" className="mt-5" onClick={() => setAdding(true)}>
          <PlusIcon />
          Add a product
        </Button>
      )}
      <Section title="Your things">
        {manuals.isError && (
          <p className="text-rose mt-2 text-sm">Couldn't load manuals: {manuals.error.message}</p>
        )}
        {manuals.data?.length === 0 && (
          <p className="text-muted-foreground mt-1 text-sm">None yet.</p>
        )}
        <ul className="mt-1">
          {manuals.data?.map((manual) => (
            <li key={manual.id} className="border-border/70 border-b py-2.5 last:border-b-0">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1 text-sm">
                  {manual.uploadId ? (
                    <a
                      href={uploadUrl(manual.uploadId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-foreground underline-offset-4 hover:underline"
                    >
                      {manual.product}
                    </a>
                  ) : (
                    <p className="text-foreground">{manual.product}</p>
                  )}
                  <p className="text-muted-foreground">{aboutOf(manual)}</p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={open === manual.id}
                  onClick={() => setOpen(open === manual.id ? null : manual.id)}
                >
                  Upkeep
                  <span className="sr-only"> of {manual.product}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 pointer-coarse:size-10 shrink-0"
                  aria-label={`Delete ${manual.model || manual.product}`}
                  onClick={() => setDeleting(manual)}
                >
                  <TrashIcon />
                </Button>
              </div>
              {open === manual.id && <ProductDetails manual={manual} />}
            </li>
          ))}
        </ul>
      </Section>
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.product}?</AlertDialogTitle>
            <AlertDialogDescription>
              Alfred deletes its manual, dates and upkeep, and can't answer about it any more.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => deleting && remove.mutate(deleting)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
