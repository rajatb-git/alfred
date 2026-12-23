import type { TripDocument } from "@alfred/shared";
import { toBuffer } from "bwip-js/node";
import JSZip from "jszip";
import { renderPageAsImage } from "unpdf";
import type { Db } from "../db/client";
import { attachmentsOf, bodyText, header } from "../google/gmail/format";
import type { NewMail } from "../google/gmail/new-mail";
import { GMAIL } from "../google/gmail/tools";
import { newId } from "../lib/ids";
import { extractText } from "../uploads/extract";
import { prepareImage } from "../uploads/image";
import { normaliseMime } from "../uploads/kinds";
import { saveUpload } from "../uploads/store";
import { flightNumber } from "./flights";
import { changeBooking, listTrips } from "./store";

const PAGES_SHOWN = 6;

export const DOCUMENT_TITLES = { pass: "Boarding pass", bag: "Bag receipt", other: "" };

type File = { name: string; mime?: string; data: Buffer };
type NewDocument = Pick<TripDocument, "kind" | "title" | "account" | "threadId">;

const BARCODES: Record<string, string> = {
  PKBarcodeFormatAztec: "azteccode",
  PKBarcodeFormatPDF417: "pdf417",
  PKBarcodeFormatQR: "qrcode",
  PKBarcodeFormatCode128: "code128",
};
type PassField = { label?: string; value?: string | number };

/** A wallet pass's barcode as a picture, and what it says about the seat. */
async function readWalletPass(data: Buffer): Promise<{ picture: Buffer; details?: string }> {
  const pass = JSON.parse(
    (await (await JSZip.loadAsync(data)).file("pass.json")?.async("text")) ?? "",
  );
  const code = pass.barcodes?.[0] ?? pass.barcode;
  const bcid = BARCODES[code?.format];
  if (!bcid) throw new Error("no barcode");
  // Scanners need the white around it.
  const picture = await toBuffer({
    bcid,
    text: String(code.message),
    scale: 6,
    padding: 10,
    backgroundcolor: "FFFFFF",
  });
  const card = pass.boardingPass ?? pass.eventTicket ?? pass.generic ?? {};
  const fields = [card.headerFields, card.auxiliaryFields, card.secondaryFields].flatMap(
    (list?: PassField[]) => list ?? [],
  );
  const details = fields
    .filter(({ label, value }) => label && value !== undefined && String(value).length < 30)
    .slice(0, 5)
    .map(
      ({ label, value }) =>
        `${label!.charAt(0).toUpperCase()}${label!.slice(1).toLowerCase()} ${value}`,
    )
    .join(", ");
  return { picture, details: details || undefined };
}

/** Keeps a file for a booking, as pictures that show at once. Gives back what's wrong with it. */
export async function keepDocument(
  db: Db,
  dataDir: string,
  bookingId: string,
  file: File,
  about: NewDocument,
): Promise<{ document?: TripDocument; error?: string }> {
  const booking = (await listTrips(db))
    .flatMap((trip) => trip.bookings)
    .find((item) => item.id === bookingId);
  if (!booking) return { error: "That booking isn't on a trip any more." };
  const mime = normaliseMime(file.mime, file.name);
  const isPdf = file.data.subarray(0, 5).toString() === "%PDF-";
  const isZip = file.data.subarray(0, 2).toString() === "PK";
  const pictures: Buffer[] = [];
  let details: string | undefined;
  try {
    if (isPdf) {
      const { pages = [] } = await extractText(file.data, "application/pdf", file.name);
      for (let page = 1; page <= Math.min(pages.length, PAGES_SHOWN); page++) {
        const picture = await renderPageAsImage(new Uint8Array(file.data), page, {
          canvasImport: () => import("@napi-rs/canvas"),
          scale: 2,
        });
        pictures.push(Buffer.from(picture));
      }
    } else if (isZip) {
      const pass = await readWalletPass(file.data);
      pictures.push(pass.picture);
      details = pass.details;
    } else pictures.push(file.data);
  } catch {
    return { error: "Alfred can't show that file. Use a picture, a PDF or a wallet pass." };
  }

  const images: string[] = [];
  try {
    for (const [i, data] of pictures.entries()) {
      // A barcode is kept as it's drawn; making it smaller could blur it.
      const picture = isZip ? { data, mime: "image/png" } : await prepareImage(data);
      const name = `${about.title}${pictures.length > 1 ? `, page ${i + 1}` : ""}.${picture.mime === "image/png" ? "png" : "jpg"}`;
      images.push((await saveUpload(db, dataDir, { ...picture, name })).id);
    }
  } catch {
    return { error: "Alfred can't show that file. Use a picture, a PDF or a wallet pass." };
  }
  const fileId = isPdf ? (await saveUpload(db, dataDir, { ...file, mime })).id : undefined;
  const document: TripDocument = { id: newId("doc", 8), ...about, details, images, fileId };
  await addTo(db, bookingId, document);
  return { document };
}

async function addTo(db: Db, bookingId: string, document: TripDocument): Promise<void> {
  // Read again, as making the pictures takes a moment and another may have come meanwhile.
  const booking = (await listTrips(db))
    .flatMap((trip) => trip.bookings)
    .find((item) => item.id === bookingId);
  await changeBooking(db, bookingId, {
    documents: [...(booking?.documents ?? []), document],
  });
}

const PASS = /\b(boarding pass|mobile pass|boarding document)/i;
const BAG = /\b(bags?|baggage|luggage)\b/i;

/** Keeps the boarding passes and bag receipts that come by email with the flight they're for. */
export async function keepFromEmail(db: Db, dataDir: string, { client, message }: NewMail) {
  const subject = header(message, "Subject");
  const kind = PASS.test(subject) ? "pass" : BAG.test(subject) ? "bag" : undefined;
  if (!kind) return;
  const squeeze = (value: string) => value.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const text = squeeze(`${subject} ${bodyText(message)}`);
  const flights = (await listTrips(db))
    .flatMap((trip) => trip.bookings)
    .filter((b) => b.kind === "flight" && b.start >= new Date().toISOString().slice(0, 10));
  const numbered = flights.filter((b) => {
    const number = flightNumber(b.title);
    return number && text.includes(`${number.airline}${number.number}`);
  });
  const [flight] = numbered.length
    ? numbered
    : flights.filter((b) => b.confirmation && text.includes(squeeze(b.confirmation)));
  if (!flight || flight.documents?.some((d) => d.threadId === message.threadId)) return;

  const about: NewDocument = {
    kind,
    title: DOCUMENT_TITLES[kind],
    account: client.account.email,
    threadId: message.threadId,
  };
  let kept = 0;
  for (const info of attachmentsOf(message)) {
    // Small pictures are logos.
    const isPicture = info.mimeType.startsWith("image/") && info.size > 15_000;
    if (!isPicture && !/\.(pdf|pkpass)$/i.test(info.filename)) continue;
    const { data } = await client.request<{ data: string }>(
      "GET",
      `${GMAIL}/messages/${message.id}/attachments/${info.attachmentId}`,
    );
    const file = {
      name: info.filename,
      mime: info.mimeType,
      data: Buffer.from(data, "base64url"),
    };
    if ((await keepDocument(db, dataDir, flight.id, file, about)).document) kept++;
  }
  // Many airlines only link to it, so the email itself is what's at hand.
  if (!kept) await addTo(db, flight.id, { id: newId("doc", 8), ...about, images: [] });
}
