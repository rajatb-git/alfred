import type { AuthStatus } from "@alfred/shared";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { type FormEvent, useId, useState } from "react";
import { LampOrb } from "@/components/alfred/LampOrb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api, jsonBody } from "@/lib/api";
import { greeting } from "@/lib/greeting";
import { queryKeys } from "@/lib/query";

const MIN_LENGTH = 8;

export function LoginScreen({
  mode,
  setupCodeFile,
}: {
  mode: "setup" | "login";
  setupCodeFile?: string;
}) {
  const client = useQueryClient();
  const passwordId = useId();
  const confirmId = useId();
  const codeId = useId();
  const codeHintId = useId();
  const [setupCode, setSetupCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setup = mode === "setup";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (setup && password.length < MIN_LENGTH) {
      setError(`Use at least ${MIN_LENGTH} characters.`);
      return;
    }
    if (setup && password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setBusy(true);
    try {
      if (setup) await api("/api/auth/setup", jsonBody({ password, setupCode }));
      await api("/api/auth/login", jsonBody({ password }));
      client.setQueryData<AuthStatus>(queryKeys.auth, { authenticated: true, passwordSet: true });
      await client.invalidateQueries();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "That password isn't right."
          : err instanceof Error
            ? err.message
            : "Couldn't sign in.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="study-backdrop" />
      <motion.form
        onSubmit={submit}
        initial={{ opacity: 0, y: 14, filter: "blur(6px)" }}
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-sm"
      >
        <motion.div
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 1.2, ease: [0.22, 1.2, 0.36, 1], delay: 0.1 }}
          className="mb-10 flex justify-center"
        >
          <LampOrb size={72} state={busy ? "thinking" : "idle"} />
        </motion.div>
        <h1 className="text-center font-display text-5xl font-medium tracking-tight text-foreground">
          {setup ? "Welcome to Alfred" : `${greeting()}.`}
        </h1>
        <p className="mt-3 text-center text-muted-foreground">
          {setup
            ? "Choose a password. It keeps this Alfred yours, wherever you open it."
            : "Enter your password to continue."}
        </p>

        <div className="mt-10 space-y-4">
          {setup && (
            <div className="space-y-2">
              <Label htmlFor={codeId}>Setup code</Label>
              <Input
                id={codeId}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                autoFocus
                value={setupCode}
                onChange={(e) => setSetupCode(e.target.value)}
                aria-describedby={codeHintId}
                className="h-11 font-mono tracking-wider"
                required
              />
              <p id={codeHintId} className="text-muted-foreground text-xs leading-relaxed">
                Three groups of four letters and numbers, such as one written ABCD-EFGH-JKLM. Alfred
                printed it in its log when it started
                {setupCodeFile ? (
                  <>
                    , and keeps it in{" "}
                    <code className="font-mono text-foreground/80">{setupCodeFile}</code>
                  </>
                ) : null}
                . It proves the person choosing the password can reach the machine Alfred runs on.
              </p>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor={passwordId}>Password</Label>
            <Input
              id={passwordId}
              type="password"
              autoComplete={setup ? "new-password" : "current-password"}
              autoFocus={!setup}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11"
              required
            />
          </div>
          {setup && (
            <div className="space-y-2">
              <Label htmlFor={confirmId}>Confirm password</Label>
              <Input
                id={confirmId}
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="h-11"
                required
              />
            </div>
          )}
          <div aria-live="polite" className="min-h-5 text-sm text-destructive">
            {error}
          </div>
          <Button type="submit" size="lg" className="h-11 w-full text-base" disabled={busy}>
            {setup ? "Set password" : "Sign in"}
          </Button>
        </div>
      </motion.form>
    </main>
  );
}
