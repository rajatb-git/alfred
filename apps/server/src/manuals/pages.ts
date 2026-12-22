import type { ManualFindResult, ManualRecord } from "@alfred/shared";
import { services } from "../services";
import { readExtract } from "../uploads/store";

export type Page = ManualFindResult["pages"][number];

const PAGES = 5;
const SMALL_WORDS = new Set(
  "a an and are can do does for from get how i in is it my of on or should the this to what when where which why with you your".split(
    " ",
  ),
);

/** The words that matter, without their endings, so "cleaning" finds "clean". */
const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1 && !SMALL_WORDS.has(word))
    .map((word) => (word.length > 4 ? word.replace(/(ing|ed|es|s|e)$/, "") : word));

export const nameOf = ({ product, model }: Pick<ManualRecord, "product" | "model">) =>
  model ? `${product}, ${model}` : product;

/** The products whose name has the most of the words asked for; two can share a name. */
export function matchProducts(saved: ManualRecord[], asked: string): ManualRecord[] {
  const words = new Set(wordsOf(asked));
  const matches = saved.map((manual) => ({
    manual,
    hits: new Set(wordsOf(nameOf(manual)).filter((word) => words.has(word))).size,
  }));
  const most = Math.max(0, ...matches.map(({ hits }) => hits));
  return most ? matches.filter(({ hits }) => hits === most).map(({ manual }) => manual) : [];
}

/** A manual's text, page by page. */
export async function pagesOf(manual: ManualRecord): Promise<Page[]> {
  if (!manual.uploadId) return [];
  const extracted = await readExtract(services().config.dataDir, manual.uploadId);
  const base = { manual: nameOf(manual), uploadId: manual.uploadId };
  if (extracted?.pages) return extracted.pages.map((text, i) => ({ ...base, page: i + 1, text }));
  // A web page has no pages, so it's cut into pieces of about one.
  const pieces = extracted?.text.match(/[\s\S]{1,2500}(?:\n|$)|[\s\S]{1,2500}/g) ?? [];
  return pieces.map((text) => ({ ...base, text }));
}

/** The pages that best match a question: rare words count for more than common ones. */
export function bestPages(pages: Page[], question: string): Page[] {
  const wanted = [...new Set(wordsOf(question))];
  const counted = pages.map((page) => {
    const counts = new Map<string, number>();
    for (const word of wordsOf(page.text)) counts.set(word, (counts.get(word) ?? 0) + 1);
    return { page, counts };
  });
  const weights = wanted.map((word) => {
    const having = counted.filter(({ counts }) => counts.has(word)).length;
    return Math.log(1 + pages.length / (having || 1));
  });
  return counted
    .map(({ page, counts }) => {
      const score = wanted.reduce((sum, word, i) => {
        const times = counts.get(word) ?? 0;
        return sum + (weights[i]! * times) / (times + 1);
      }, 0);
      return { page, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, PAGES)
    .map(({ page }) => page)
    .sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
}
