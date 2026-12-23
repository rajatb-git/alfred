import type { ManualSaveResult } from "@alfred/shared";
import { parseHTML } from "linkedom";
import { services } from "../services";
import { deleteUpload, getUpload, readExtract, saveUpload } from "../uploads/store";
import { safeFetch } from "../web/http";
import { webOverride } from "../web/override";
import { articleFromHtml } from "../web/read-page";
import { pickProvider, webSearch } from "../web/search";
import { addManual, listManuals } from "./store";

/** A page with less text than this is a product or download page, not instructions. */
const MIN_PAGE_CHARS = 1500;
const PDFS_LISTED = 8;
/** A PDF with less text than this is a leaflet or a data sheet. */
const MIN_MANUAL_CHARS = 4000;
const FILES_TRIED = 8;
const BLOCKED_LISTED = 3;

/**
 * Whether a manual is for a model. Labels and manuals often write a number at different lengths
 * (BES500BSS and BES500), so one inside the other counts. A model with no number, such as
 * "Breville Bambino Plus", needs all its words.
 */
export function mentionsModel(text: string, model: string): boolean {
  const squeeze = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const whole = squeeze(text);
  const numbers = (value: string) =>
    (value.match(/[\p{L}\p{N}][\p{L}\p{N}./-]{2,}/gu) ?? [])
      .map(squeeze)
      .filter((word) => word.length >= 4 && /\d/.test(word) && /\p{L}/u.test(word));
  const wanted = numbers(model);
  if (!wanted.length) return model.split(/\s+/).every((word) => whole.includes(squeeze(word)));
  const inText = new Set(numbers(text));
  return wanted.some(
    (number) => whole.includes(number) || [...inText].some((word) => number.includes(word)),
  );
}

/** Keeps a manual from a web address, or from a file that's already uploaded. */
export async function saveManual(
  input: {
    product: string;
    model: string;
    url?: string;
    uploadId?: string;
    /** Alfred picked the address itself, so only a proper PDF manual will do. */
    searched?: boolean;
  },
  signal?: AbortSignal,
): Promise<ManualSaveResult> {
  const { db, config } = services();
  const { product, model, url } = input;
  const saved = await listManuals(db);
  const already = saved.find(
    (m) =>
      m.model.toLowerCase() === model.toLowerCase() &&
      (url ? m.sourceUrl === url : m.uploadId === input.uploadId),
  );
  if (already) return { manual: already };

  let uploadId = input.uploadId;
  if (url) {
    let page: Awaited<ReturnType<typeof safeFetch>>;
    try {
      page = await (webOverride().fetch ?? safeFetch)(url, {
        maxBytes: config.uploadMaxBytes,
        timeoutMs: 60_000,
        signal,
      });
    } catch (error) {
      return { error: (error as Error).message };
    }
    if (page.status === 401 || page.status === 403) {
      return {
        error:
          "That site doesn't let Alfred download it. Open it in your browser, save the PDF, and give Alfred the file.",
        blocked: [{ url, title: `${model} manual` }],
      };
    }
    if (page.status >= 400) {
      return { error: `That site answered with error ${page.status}. Try another address.` };
    }
    if (page.truncated) return { error: "That file is too large for Alfred to keep." };
    const isPdf = page.body.subarray(0, 5).toString() === "%PDF-";
    let data = page.body;
    if (!isPdf) {
      const html = page.body.toString("utf8");
      const pdfs = [...parseHTML(html).document.querySelectorAll("a[href]")]
        .map((link) => ({
          href: link.getAttribute("href")!,
          title: link.textContent?.replace(/\s+/g, " ").trim() || "PDF",
        }))
        .filter(({ href }) => /\.pdf($|[?#])/i.test(href) && URL.canParse(href, page.url))
        .map(({ href, title }) => ({ url: new URL(href, page.url).toString(), title }))
        .slice(0, PDFS_LISTED);
      if (pdfs.length) {
        return { pdfs, error: "That's a web page, not a manual. It links to these files." };
      }
      if (input.searched) return { error: "That's a web page, not a manual." };
      const article = articleFromHtml(html, page.url).content;
      if (article.length < MIN_PAGE_CHARS) {
        return { error: "There's no manual on that page. Try the address of the PDF itself." };
      }
      data = Buffer.from(article);
    }
    const upload = await saveUpload(db, config.dataDir, {
      name: `${model} manual.${isPdf ? "pdf" : "md"}`,
      mime: isPdf ? "application/pdf" : "text/markdown",
      data,
    });
    uploadId = upload.id;
  }

  const upload = uploadId ? await getUpload(db, uploadId) : undefined;
  if (!uploadId || !upload) return { error: "Give the manual's web address, or a file." };
  const text = (await readExtract(config.dataDir, uploadId))?.text ?? "";
  // Only what Alfred fetched is thrown away; a file the owner gave is theirs.
  const refuse = async (error: string) => {
    if (url) await deleteUpload(db, config.dataDir, uploadId);
    return { error };
  };
  if (!text.trim()) {
    return refuse(
      "Alfred can't read this one: it has no text, so it may be a scan. Try another copy.",
    );
  }
  if (input.searched && text.length < MIN_MANUAL_CHARS) return refuse("That's only a leaflet.");
  const right = mentionsModel(text, model);
  if (!right && url) {
    return refuse(`That manual never mentions ${model}, so it's for something else. Try another.`);
  }
  const manual = await addManual(db, { product, model, uploadId, sourceUrl: url });
  return right
    ? { manual }
    : { manual, warning: `This manual never mentions ${model}, so check it's the right one.` };
}

/** Looks for a model's manual on the web, and keeps the first proper one that names the model. */
export async function findManual(
  input: { product: string; model: string },
  signal?: AbortSignal,
): Promise<ManualSaveResult> {
  const { config } = services();
  const { search } = webOverride();
  if (!search && pickProvider(config).id === "wikipedia") {
    return {
      error:
        "Alfred needs a web search engine to find manuals: SearXNG, Brave or Tavily. Or give it the manual's web address or file.",
    };
  }
  let results: Awaited<ReturnType<typeof webSearch>>;
  try {
    results = await (search ?? webSearch)(config, `${input.model} manual pdf`, {
      count: 10,
      signal,
    });
  } catch (error) {
    return { error: (error as Error).message };
  }
  const urls = results.map((result) => result.url);
  // PDFs first, then the ones that the other pages link to.
  const isPdf = (url: string) => /\.pdf($|[?#])/i.test(url);
  const queue = [...urls.filter(isPdf), ...urls.filter((url) => !isPdf(url))];
  const tried = new Set<string>();
  const refused = new Set<string>();
  while (queue.length && tried.size < FILES_TRIED && !signal?.aborted) {
    const url = queue.shift()!;
    if (tried.has(url)) continue;
    tried.add(url);
    const result = await saveManual({ ...input, url, searched: true }, signal);
    if (result.manual) return result;
    if (result.blocked) refused.add(url);
    queue.unshift(...(result.pdfs ?? []).slice(0, 2).map((pdf) => pdf.url));
  }
  const blocked = results.filter(({ url }) => refused.has(url));
  if (blocked.length) {
    const naming = blocked.filter(({ title, snippet }) =>
      mentionsModel(`${title} ${snippet}`, input.model),
    );
    return {
      error: `Alfred found no manual for ${input.model} that it could download. These pages may have it, but they don't let Alfred in. Open one in your browser, save the PDF, and give Alfred the file.`,
      blocked: (naming.length ? naming : blocked)
        .slice(0, BLOCKED_LISTED)
        .map(({ url, title }) => ({ url, title })),
    };
  }
  return {
    error: `Alfred looked at ${tried.size} places and found no manual that names ${input.model}. Check the model on the product's label, or give Alfred the manual's web address or file.`,
  };
}
