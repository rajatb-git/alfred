import type { ICloudState } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { Field, Section } from "./parts";

/** The owner's iCloud Mail, which Alfred reads next to Gmail. */
export function ICloudAccount() {
  const client = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isRemoving, setRemoving] = useState(false);
  const { data, error } = useQuery({
    queryKey: queryKeys.icloud,
    queryFn: () => api<ICloudState>("/api/icloud"),
  });
  const keep = (state: ICloudState) => {
    client.setQueryData(queryKeys.icloud, state);
    setPassword("");
    setRemoving(false);
  };
  const save = useMutation({
    mutationFn: () =>
      api<ICloudState>("/api/icloud", jsonBody({ email: data?.email ?? email, password }, "PUT")),
    onSuccess: keep,
  });
  const remove = useMutation({
    mutationFn: () => api<ICloudState>("/api/icloud", { method: "DELETE" }),
    onSuccess: keep,
    onError: (problem) => toast.error(problem.message),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Section title="iCloud Mail">
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        Alfred can search and read it, and finds bills, packages and trips in it like in Gmail. It
        can't send from iCloud or change anything there.
      </p>
      {error && (
        <p className="text-rose mt-3 text-sm">Couldn't check iCloud Mail: {error.message}</p>
      )}
      {data?.email && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <p className="min-w-0 flex-1">
            <span className="text-foreground block truncate">{data.email}</span>
            {data.needsSignIn && (
              <span className="text-rose">
                Apple no longer takes the password. Make a new one and paste it below.
              </span>
            )}
          </p>
          {isRemoving ? (
            <>
              <Button
                variant="destructive"
                size="sm"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Remove iCloud Mail
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setRemoving(false)}>
                Keep it
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setRemoving(true)}>
              Remove
            </Button>
          )}
        </div>
      )}
      {data && (!data.email || data.needsSignIn) && (
        <>
          <ol className="text-muted-foreground mt-3 max-w-prose list-decimal space-y-1.5 ps-5 text-sm leading-relaxed">
            <li>
              Sign in at{" "}
              <a
                className="text-foreground underline underline-offset-4"
                href="https://account.apple.com/account/manage"
                target="_blank"
                rel="noopener noreferrer"
              >
                account.apple.com
              </a>
              , and open App-Specific Passwords.
            </li>
            <li>Make one named Alfred, and paste it here. Your Apple password doesn't work.</li>
          </ol>
          <form onSubmit={submit} className="mt-4 max-w-md space-y-3">
            {!data.email && (
              <Field label="iCloud address">
                {(id) => (
                  <Input
                    id={id}
                    type="email"
                    autoComplete="off"
                    placeholder="name@icloud.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                )}
              </Field>
            )}
            <Field label="App-specific password">
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
            {save.isError && (
              <p role="alert" className="text-rose text-sm">
                {save.error.message}
              </p>
            )}
            <Button
              type="submit"
              disabled={save.isPending || !password.trim() || !(data.email ?? email.trim())}
            >
              {save.isPending ? "Checking with iCloud" : "Connect iCloud Mail"}
            </Button>
          </form>
        </>
      )}
    </Section>
  );
}
