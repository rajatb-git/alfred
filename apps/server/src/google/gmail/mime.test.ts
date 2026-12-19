import { simpleParser } from "mailparser";
import { describe, expect, it } from "vitest";
import { buildMime, encodeHeader, MimeError, parseAddressList } from "./mime";

const decode = (raw: string) => Buffer.from(raw, "base64url");

describe("buildMime", () => {
  it("builds text and HTML with an attachment that parse back exactly", async () => {
    const pdf = Buffer.from("%PDF-1.4 fake bytes \u0000\u0001\u00ff", "latin1");
    const raw = buildMime({
      from: { name: "Rajat B", email: "owner@example.com" },
      to: ["Sam Lee <sam@example.com>"],
      cc: ["ops@example.com"],
      subject: "Café plans — Friday",
      markdown: "Hi Sam,\n\nThe **plan** is below:\n\n- coffee\n- cake",
      attachments: [{ filename: "menü.pdf", mimeType: "application/pdf", data: pdf }],
    });
    const mail = await simpleParser(decode(raw));
    expect(mail.subject).toBe("Café plans — Friday");
    expect(mail.from?.value[0]).toMatchObject({ name: "Rajat B", address: "owner@example.com" });
    expect(mail.to && "value" in mail.to && mail.to.value[0]).toMatchObject({
      name: "Sam Lee",
      address: "sam@example.com",
    });
    expect(mail.cc && "value" in mail.cc && mail.cc.value[0]?.address).toBe("ops@example.com");
    expect(mail.text?.trim()).toBe("Hi Sam,\n\nThe **plan** is below:\n\n- coffee\n- cake");
    expect(mail.html).toContain("<strong>plan</strong>");
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]!.filename).toBe("menü.pdf");
    expect(mail.attachments[0]!.contentType).toBe("application/pdf");
    expect(Buffer.compare(mail.attachments[0]!.content, pdf)).toBe(0);
  });

  it("threads a reply", async () => {
    const raw = buildMime({
      from: { email: "owner@example.com" },
      to: ["sam@example.com"],
      subject: "Re: Lunch",
      markdown: "Sounds good.",
      inReplyTo: "<abc@mail.example.com>",
      references: ["<root@mail.example.com>", "<abc@mail.example.com>"],
    });
    const mail = await simpleParser(decode(raw));
    expect(mail.inReplyTo).toBe("<abc@mail.example.com>");
    expect(mail.references).toEqual(["<root@mail.example.com>", "<abc@mail.example.com>"]);
    expect(mail.attachments).toHaveLength(0);
  });

  it("keeps header injection out", async () => {
    const raw = buildMime({
      from: { email: "owner@example.com" },
      to: ["sam@example.com"],
      subject: "Hello\r\nBcc: evil@example.com",
      markdown: "x",
    });
    const mail = await simpleParser(decode(raw));
    expect(mail.bcc).toBeUndefined();
    expect(mail.subject).toBe("Hello Bcc: evil@example.com");
  });

  it("refuses addresses it can't read and messages without recipients", () => {
    expect(() =>
      buildMime({
        from: { email: "o@example.com" },
        to: ["not an address"],
        subject: "x",
        markdown: "y",
      }),
    ).toThrow(MimeError);
    expect(() =>
      buildMime({ from: { email: "o@example.com" }, to: [], subject: "x", markdown: "y" }),
    ).toThrow("at least one recipient");
  });

  it("parses address lists and encodes headers only when needed", () => {
    expect(parseAddressList(['"Lee, Sam" <sam@example.com>, kim@example.com'])).toEqual([
      { name: "Lee, Sam", email: "sam@example.com" },
      { email: "kim@example.com" },
    ]);
    expect(encodeHeader("Plain words")).toBe("Plain words");
    expect(encodeHeader("Café")).toBe("=?UTF-8?B?Q2Fmw6k=?=");
  });
});
