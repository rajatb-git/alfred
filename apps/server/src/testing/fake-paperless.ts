import { setPaperlessFetch } from "../paperless/connection";

const DOCUMENTS = [
  {
    id: 41,
    title: "Car insurance renewal 2026",
    created: "2026-03-02",
    correspondent: 1,
    document_type: 1,
    tags: [1],
    content: `Harbour Mutual. Your car insurance renews on 14 March 2027. The premium is £412.${" Terms.".repeat(2000)} The end.`,
  },
  {
    id: 57,
    title: "Boiler guarantee",
    created: "2025-11-20",
    correspondent: null,
    document_type: null,
    tags: [],
    content: "This boiler is guaranteed for seven years.",
  },
];

/** A pretend Paperless with two documents. A token of `wrong-token` is refused. */
export async function fakePaperless(address: string, init: RequestInit): Promise<Response> {
  if (new Headers(init.headers).get("authorization") !== "Token good-token") {
    return Response.json({ detail: "Invalid token." }, { status: 401 });
  }
  const url = new URL(address);
  const page = (results: unknown[]) => Response.json({ count: results.length, results });
  const id = /^\/api\/documents\/(\d+)\/$/.exec(url.pathname)?.[1];
  if (id) {
    const found = DOCUMENTS.find((doc) => String(doc.id) === id);
    return found ? Response.json(found) : Response.json({}, { status: 404 });
  }
  if (url.pathname === "/api/correspondents/") return page([{ id: 1, name: "Harbour Mutual" }]);
  if (url.pathname === "/api/document_types/") return page([{ id: 1, name: "Insurance" }]);
  if (url.pathname === "/api/tags/") return page([{ id: 1, name: "car" }]);
  const words = (url.searchParams.get("query") ?? "").toLowerCase().split(/\s+/);
  return page(
    DOCUMENTS.filter((doc) =>
      words.every((word) => `${doc.title} ${doc.content}`.toLowerCase().includes(word)),
    ).map((doc) => ({
      ...doc,
      __search_hit__: {
        highlights: doc.content.slice(0, 80).replace("insurance", "<b>insurance</b>"),
      },
    })),
  );
}

export function installFakePaperless(): void {
  setPaperlessFetch(fakePaperless);
}
