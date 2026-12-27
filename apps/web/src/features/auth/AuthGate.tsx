import type { ReactNode } from "react";
import { AlfredMark } from "@/components/alfred/AlfredMark";
import { Button } from "@/components/ui/button";
import { LoginScreen } from "./LoginScreen";
import { useAuthStatus } from "./useAuth";

export function AuthGate({ children }: { children: ReactNode }) {
  const status = useAuthStatus();
  if (status.isPending) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <div className="study-backdrop" />
        <AlfredMark size={48} isWorking />
      </div>
    );
  }
  if (status.isError) {
    return (
      <div className="grid min-h-dvh place-items-center px-6 text-center">
        <div className="study-backdrop" />
        <div className="max-w-sm space-y-4">
          <h1 className="font-display text-3xl">Alfred's server isn't answering</h1>
          <p className="text-muted-foreground">
            Check that the Alfred service is running, then try again.
          </p>
          <Button onClick={() => status.refetch()}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!status.data.passwordSet)
    return <LoginScreen mode="setup" setupCodeFile={status.data.setupCodeFile} />;
  if (!status.data.authenticated) return <LoginScreen mode="login" />;
  return <>{children}</>;
}
