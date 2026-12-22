export type PackageStatus = "ordered" | "shipped" | "out_for_delivery" | "delivered" | "delayed";

/** A parcel on its way to the owner, as read from shipping emails. */
export type PackageRecord = {
  id: string;
  /** The shop or sender. */
  sender: string;
  items?: string;
  carrier?: string;
  tracking?: string;
  order?: string;
  status: PackageStatus;
  /** The day it should arrive, as 2026-12-24. */
  expected?: string;
  /** When the newest email about it came. */
  updatedAt: string;
  /** That email, to open in Gmail. */
  account: string;
  threadId: string;
};

export type PackagesState = {
  enabled: boolean;
  /** When the mail was last looked through, and what went wrong if it wasn't. */
  checkedAt: string | null;
  error: string | null;
  packages: PackageRecord[];
};

export type PackagesListResult = {
  /** Today where the owner is, as 2026-12-22. */
  today?: string;
  packages: (PackageRecord & { arrives?: string })[];
  note?: string;
  error?: string;
};
