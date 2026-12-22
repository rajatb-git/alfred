import type { ManualFindResult, PackagesListResult, PaperlessSearchResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import type { ScriptStep } from "./mock-model";

const call = (toolName: string, input: Record<string, unknown>): ScriptStep => ({
  toolCalls: [{ toolName, input }],
});

/** What the fake model does when asked about parcels, scanned papers or manuals. */
export function papersStep(text: string): ScriptStep | undefined {
  const lower = text.toLowerCase();
  if (/\b(arriving|parcels?|packages?)\b/.test(lower)) return call(TOOL.packagesList, {});
  const papers = /\bpapers about (.+?)\??$/.exec(lower);
  if (papers) return call(TOOL.paperlessSearch, { query: papers[1] });
  if (/\bread document (\d+)\b/.test(lower)) {
    return call(TOOL.paperlessRead, { id: Number(/\d+/.exec(lower)![0]) });
  }
  if (/\bsave the manual\b/.test(lower)) {
    return call(TOOL.manualsSave, {
      product: "Espresso machine",
      model: "Lumo EM500",
    });
  }
  if (/\bclean my espresso machine\b/.test(lower)) {
    return call(TOOL.manualsFind, { product: "espresso machine", question: "cleaning cycle" });
  }
  return undefined;
}

/** What the fake model says once one of those tools has answered. */
export function papersAnswer(toolName: string, value: Record<string, unknown>): string | undefined {
  if (!/^(packages|paperless|manuals)_/.test(toolName)) return undefined;
  if (typeof value.error === "string") return `That didn't work: ${value.error}`;
  if (toolName === TOOL.packagesList) {
    const due = (value as PackagesListResult).packages.filter((p) => p.arrives === "today");
    return due.length
      ? `Arriving today: ${due.map((p) => p.sender).join(", ")}.`
      : "Nothing today.";
  }
  if (toolName === TOOL.paperlessSearch) {
    const { documents, total } = value as PaperlessSearchResult;
    return documents[0] ? `I found ${total}. The likeliest is ${documents[0].title}.` : "Nothing.";
  }
  if (toolName === TOOL.paperlessRead) return `It says: ${String(value.text).slice(0, 80)}`;
  if (toolName === TOOL.manualsSave) return "I've kept it, so you can just ask me from now on.";
  const { pages } = value as ManualFindResult;
  return `Put the cleaning disc and a tablet in the basket (page ${pages[0]?.page}).`;
}

/** The fake model's reading of a shipping email. */
export function parcelsIn(prompt: string): string {
  const sent = /Sent: \w+ (\d+ \w+ \d+)/.exec(prompt)?.[1];
  const day = sent && new Date(`${sent} UTC`).toISOString().slice(0, 10);
  if (prompt.includes("Ridgeline")) {
    const parcel = {
      kind: "goods",
      sender: "Ridgeline Outdoor",
      carrier: "Parcel Post",
      expected: day,
    };
    // The number isn't in the email, as a model might make one up.
    return JSON.stringify({
      packages: [{ ...parcel, status: "out_for_delivery", tracking: "PP999999" }],
    });
  }
  if (prompt.includes("CK-20418")) {
    const status = prompt.includes("delivered") ? "delivered" : "ordered";
    const items = "Two stoneware mugs";
    return JSON.stringify({
      packages: [
        {
          kind: "goods",
          sender: "Clay & Kiln",
          items,
          order: "Order CK-20418",
          status,
          carrier: "N/A",
        },
        { kind: "meal", sender: "Thai Basil", status },
      ],
    });
  }
  return '{"packages": []}';
}
