import { LogOutIcon, SettingsIcon } from "lucide-react";
import { LampOrb } from "@/components/alfred/LampOrb";
import { ThreadList } from "@/components/assistant-ui/elements/thread-list.aui";
import { Button } from "@/components/ui/button";
import { signOut } from "@/features/auth/useAuth";
import { openSettings } from "@/features/settings/route";

export function Sidebar() {
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex items-center gap-3 px-2 pt-1 pb-2">
        <LampOrb size={26} />
        <span className="font-display text-2xl font-medium tracking-tight">Alfred</span>
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <ThreadList />
      </div>
      <div className="flex items-center justify-between border-t border-sidebar-border pt-3">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => openSettings()}
        >
          <SettingsIcon />
          Settings
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-8"
          aria-label="Sign out"
          title="Sign out"
          onClick={signOut}
        >
          <LogOutIcon />
        </Button>
      </div>
    </div>
  );
}
