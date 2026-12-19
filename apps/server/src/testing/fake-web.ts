import { FetchError } from "../web/http";
import type { WebOverride } from "../web/override";

type FakePage = { url: string; title: string; siteName: string; snippet: string; content: string };

/** Three small pages about sourdough starters, served instead of the web in fake mode. */
export const FAKE_PAGES: FakePage[] = [
  {
    url: "https://bread-notes.example/keeping-a-starter",
    title: "Keeping a sourdough starter alive",
    siteName: "Bread Notes",
    snippet: "Feed a starter equal weights of flour and water once a day at room temperature.",
    content:
      "A sourdough starter is a culture of wild yeast and bacteria.\n\nFeed it equal weights of flour and water once a day when it lives at room temperature. In the fridge, once a week is enough.\n\nA healthy starter doubles within six to eight hours of a feed and smells pleasantly sour.",
  },
  {
    url: "https://kitchen-science.example/fermentation-temperature",
    title: "How temperature changes fermentation",
    siteName: "Kitchen Science",
    snippet: "Yeast is most active between 24 and 28 °C; below 20 °C a starter slows right down.",
    content:
      "Fermentation speed depends mostly on temperature.\n\nWild yeast is most active between 24 and 28 °C. Below 20 °C a starter slows right down, and above 32 °C the bacteria take over and it turns sharp.\n\nA warm spot, such as the top of the fridge, often helps a sluggish starter.",
  },
  {
    url: "https://baking-forum.example/threads/sluggish-starter",
    title: "Why is my starter sluggish?",
    siteName: "Baking Forum",
    snippet: "Most sluggish starters are too cold or fed with bleached flour.",
    content:
      "Most sluggish starters are simply too cold, or are fed with bleached white flour.\n\nSwitching to a feed with some wholemeal rye usually brings a starter back within two or three days.",
  },
];

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const fakeWeb: Required<WebOverride> = {
  search: async (_config, _query, options) => {
    await pause(120);
    return FAKE_PAGES.slice(0, options?.count ?? 8).map(({ url, title, snippet }) => ({
      url,
      title,
      snippet,
      engine: "fake",
    }));
  },
  read: async (url) => {
    await pause(250);
    const page = FAKE_PAGES.find((p) => p.url === url);
    if (!page) throw new FetchError("That page doesn't exist (404).");
    return {
      url: page.url,
      title: page.title,
      siteName: page.siteName,
      content: page.content,
      truncated: false,
      totalChars: page.content.length,
    };
  },
};
