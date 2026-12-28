import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers";

type Pretend = Window & { said: string[]; hear: (text: string) => void };

/** Browsers in tests can't hear or speak, so these stand in, and the test says the words. */
async function pretendSpeech(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Pretend & Record<string, unknown>;
    w.said = [];
    type Ears = { onresult?: (e: object) => void; onend?: () => void };
    let listening: Ears | null = null;
    w.SpeechRecognition = class {
      start() {
        listening = this as Ears;
      }
      abort() {
        listening = null;
      }
    };
    w.hear = (text) => {
      const ears = listening;
      if (!ears) throw new Error("He isn't listening.");
      listening = null;
      ears.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      ears.onend?.();
    };
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [],
        cancel: () => {},
        speak: (utterance: SpeechSynthesisUtterance) => {
          w.said.push(utterance.text);
          setTimeout(() => {
            utterance.onstart?.({} as never);
            utterance.onend?.({} as never);
          }, 30);
        },
      },
    });
  });
}

const hear = (page: Page, text: string) =>
  page.evaluate((words) => (window as unknown as Pretend).hear(words), text);
const said = (page: Page) => page.evaluate(() => (window as unknown as Pretend).said.join(" "));

test("talks hands-free: listens, says the answer, and takes a spoken yes or no", async ({
  page,
}) => {
  await pretendSpeech(page);
  await signIn(page);
  await page.evaluate(async () => {
    const body = JSON.stringify({ url: "http://homeassistant.local:8123", token: "good-token" });
    const headers = { "content-type": "application/json" };
    await fetch("/api/home", { method: "PUT", headers, body });
  });
  await page.reload();
  await page.getByRole("button", { name: "Talk hands-free" }).click();
  const talk = page.getByRole("dialog", { name: "Talking with Alfred" });
  await expect(talk.getByRole("status")).toHaveText("Listening");

  await hear(page, "good evening to you");
  await expect.poll(() => said(page)).toContain("You said: good evening to you.");
  await expect(talk.getByRole("status")).toHaveText("Listening");

  // An action that needs an OK is asked about, and only a yes does it.
  await hear(page, "unlock the front door");
  await expect.poll(() => said(page)).toContain("Should I unlock the front door?");
  await expect(talk.getByRole("status")).toHaveText("Listening");
  // The question stays up until they speak, and the keyboard stays with him.
  await expect(talk.getByText("Should I unlock the front door?")).toBeVisible();
  await expect(talk.getByRole("button", { name: "Pause" })).toBeFocused();
  await hear(page, "no, leave it");
  await expect(talk.getByRole("status")).toHaveText("Listening");
  await hear(page, "unlock the front door");
  await expect
    .poll(async () => (await said(page)).split("Should I unlock the front door?").length)
    .toBe(3);
  await expect(talk.getByRole("status")).toHaveText("Listening");
  await hear(page, "yes please");
  await expect(talk.getByRole("status")).toHaveText("Listening");

  // Saying goodbye ends it, with the whole conversation in the chat.
  await hear(page, "That's all.");
  await expect(talk).toHaveCount(0);
  await expect(page.getByText("unlock the front door", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/^Unlocked Front Door/)).toBeVisible();
  await page.evaluate(() => fetch("/api/home", { method: "DELETE" }));
});

test("Escape ends it after they've talked, and Tab stays inside", async ({ page }) => {
  await pretendSpeech(page);
  await signIn(page);
  await page.getByRole("button", { name: "Talk hands-free" }).click();
  const talk = page.getByRole("dialog", { name: "Talking with Alfred" });
  await hear(page, "good evening to you");
  await expect.poll(() => said(page)).toContain("You said: good evening to you.");
  await expect(talk.getByRole("status")).toHaveText("Listening");
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Tab");
    expect(await talk.evaluate((view) => view.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(talk).toHaveCount(0);
});

test("the Talk to Alfred shortcut starts talking", async ({ page }) => {
  await pretendSpeech(page);
  await signIn(page);
  await page.goto("/?talk");
  await expect(page.getByRole("dialog", { name: "Talking with Alfred" })).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Tap to talk" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
