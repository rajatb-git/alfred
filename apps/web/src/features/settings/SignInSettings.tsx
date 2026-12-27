import type { AboutInfo, SignedInDevice } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MonitorIcon, SmartphoneIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, jsonBody } from "@/lib/api";
import { OpensForm, PageHeading, Section, shortDate, timeAgo } from "./parts";

const MIN_PASSWORD_LENGTH = 8;

function PasswordForm() {
  const client = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => api("/api/auth/password", jsonBody({ current, next })),
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setRepeat("");
      toast.success("Password changed. Every other browser has to sign in again.");
      void client.invalidateQueries({ queryKey: ["sessions"] });
    },
    onError: (error) => setProblem(error.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (next.length < MIN_PASSWORD_LENGTH) {
      setProblem(`Use at least ${MIN_PASSWORD_LENGTH} characters for the new password.`);
    } else if (next !== repeat) {
      setProblem("The new password and its repeat don't match.");
    } else {
      setProblem(null);
      change.mutate();
    }
  };

  return (
    <form onSubmit={submit} className="mt-3 grid max-w-sm gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="current-password">Current password</Label>
        <Input
          id="current-password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="new-password">New password</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="repeat-password">New password again</Label>
        <Input
          id="repeat-password"
          type="password"
          autoComplete="new-password"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      </div>
      {problem && (
        <p role="alert" className="text-rose text-sm">
          {problem}
        </p>
      )}
      <Button type="submit" className="justify-self-start" disabled={!current || change.isPending}>
        Change password
      </Button>
    </form>
  );
}

function DeviceRow({ device }: { device: SignedInDevice }) {
  const client = useQueryClient();
  const signOut = useMutation({
    mutationFn: () => api(`/api/sessions/${device.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(`Signed out ${device.device}`);
      void client.invalidateQueries({ queryKey: ["sessions"] });
    },
    onError: (error) => toast.error(error.message),
  });
  const phone = /iPhone|Android/.test(device.device);
  const Icon = phone ? SmartphoneIcon : MonitorIcon;

  return (
    <li className="border-border/70 flex items-center gap-3 border-b py-3.5 last:border-b-0">
      <Icon aria-hidden className="text-muted-foreground size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-foreground font-medium">{device.device}</span>
          {device.current && (
            <span className="text-brass bg-brass/10 rounded-full px-2 text-xs leading-5">
              This browser
            </span>
          )}
        </p>
        <p className="text-muted-foreground text-sm">
          {device.current
            ? `Signed in ${shortDate(device.signedInAt)}`
            : `Last used ${timeAgo(device.lastSeenAt)}, signed in ${shortDate(device.signedInAt)}`}
        </p>
      </div>
      {!device.current && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground shrink-0"
          disabled={signOut.isPending}
          aria-label={`Sign out ${device.device}`}
          onClick={() => signOut.mutate()}
        >
          Sign out
        </Button>
      )}
    </li>
  );
}

export function SignInSettings() {
  const client = useQueryClient();
  const about = useQuery({ queryKey: ["about"], queryFn: () => api<AboutInfo>("/api/about") });
  const devices = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api<SignedInDevice[]>("/api/sessions"),
  });
  const others = (devices.data ?? []).filter((d) => !d.current).length;

  const signOutOthers = useMutation({
    mutationFn: () =>
      api<{ signedOut: number }>("/api/sessions/sign-out-others", { method: "POST" }),
    onSuccess: ({ signedOut }) => {
      toast.success(signedOut === 1 ? "Signed out 1 browser" : `Signed out ${signedOut} browsers`);
      void client.invalidateQueries({ queryKey: ["sessions"] });
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <div>
      <PageHeading title="Sign-in">Your password, and the browsers that are signed in.</PageHeading>

      <Section title="Password">
        {about.data?.passwordInSettingsFile ? (
          <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
            Your password is set by ALFRED_PASSWORD_HASH in Alfred's settings file, so change it
            there and restart Alfred.
          </p>
        ) : (
          <OpensForm label="Change the password">
            <PasswordForm />
          </OpensForm>
        )}
      </Section>

      <Section title="Signed-in browsers">
        {devices.isError && (
          <p className="text-rose mt-2 text-sm">Couldn't load them: {devices.error.message}</p>
        )}
        {devices.isPending ? (
          <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
        ) : (
          <ul className="mt-1">
            {devices.data?.map((device) => (
              <DeviceRow key={device.id} device={device} />
            ))}
          </ul>
        )}
        {others > 0 && (
          <Button
            variant="secondary"
            className="mt-4"
            disabled={signOutOthers.isPending}
            onClick={() => signOutOthers.mutate()}
          >
            Sign out everywhere else
          </Button>
        )}
        <p className="text-muted-foreground mt-3 max-w-prose text-xs leading-relaxed">
          A browser stays signed in for 30 days after you sign in. Changing the password signs out
          every other browser.
        </p>
      </Section>
    </div>
  );
}
