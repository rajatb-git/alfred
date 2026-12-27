import { describe, expect, it } from "vitest";
import { spoken, wholeSentences } from "./speech";

describe("saying a reply", () => {
  it("stops at whole sentences, and not inside an amount", () => {
    const text = "It's worth $64,010.55 today. That's up a";
    expect(text.slice(0, wholeSentences(text))).toBe("It's worth $64,010.55 today.");
    expect(wholeSentences("Still writing this")).toBe(0);
  });

  it("leaves out the marks nobody says", () => {
    expect(
      spoken("**Two** things:\n- [Dentist](https://x.example) at 9\n```js\n1\n```").trim(),
    ).toBe("Two things:\nDentist at 9");
  });
});
