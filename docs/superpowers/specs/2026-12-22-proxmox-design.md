# Proxmox

Approved by the owner on December 22, 2026.

**Why:** ask "is anything down?" or "how full is the backup disk?", and say "restart the
Frigate container", in chat or by voice, without opening the Proxmox page.

## Design

- **Connecting:** Settings, Connections, Proxmox: address, token ID and secret (sealed).
  Nothing is saved until it works.
- **Certificate:** Proxmox signs its own. When you connect, Alfred keeps the certificate it
  was shown and from then on trusts only that one. Saving the connection again trusts a new
  one. A certificate that is already trusted (Let's Encrypt) is checked the normal way, as it
  changes every few months.
- **Tools**, loaded on demand like the others: `proxmox_status` (servers, machines,
  storage, last backups), `proxmox_power` (start, shutdown, stop, reboot), `proxmox_backup`.
- **Asking first:** shut down, stop and reboot. Status, starting and backing up just run.
- **Alfred's own container:** the question also says Alfred will go quiet. It's recognised by
  its name being this computer's hostname, so not when Alfred runs in Docker inside it.
- **Results are real.** Proxmox answers "accepted" and works in the background, so Alfred
  waits for the task and passes on its error.
- **Backing up** uses the storage that holds the machine's last backup, or the only one
  there is; otherwise Alfred asks which. Older backups are left alone.

**Left out:** creating or deleting machines, moving them, snapshots, the console.

**A limit of Proxmox:** the permission to make backups also allows deleting them and
restoring one over an existing machine. Alfred has no tool for either, but the token could.
