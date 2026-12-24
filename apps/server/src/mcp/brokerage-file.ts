/**
 * Reads a brokerage's history export into rows for Portfolio Dashboard's importer, which checks the
 * values itself. This only finds the header and which column is which, the way its Import page does.
 */
type Field =
  "date" | "action" | "symbol" | "name" | "qty" | "price" | "amount" | "assetType" | "account";

/** What brokers call each column, without spaces and signs. The first match wins. */
const COLUMNS: Record<Field, string[]> = {
  date: [
    "rundate",
    "tradedate",
    "activitydate",
    "transactiondate",
    "date",
    "timestamp",
    "processdate",
    "settlementdate",
    "settledate",
  ],
  action: [
    "action",
    "transcode",
    "transactiontype",
    "activity",
    "activitytype",
    "side",
    "transaction",
  ],
  symbol: [
    "symbol",
    "ticker",
    "tickersymbol",
    "instrument",
    "asset",
    "securitysymbol",
    "coin",
    "currency",
  ],
  name: [
    "description",
    "securitydescription",
    "investmentname",
    "name",
    "securityname",
    "security",
  ],
  qty: ["quantity", "quantitytransacted", "qty", "shares", "units"],
  price: [
    "price",
    "priceusd",
    "pricepershare",
    "shareprice",
    "priceattransaction",
    "executionprice",
    "tradeprice",
  ],
  amount: [
    "amount",
    "amountusd",
    "netamount",
    "principalamount",
    "totalinclusiveoffeesandorspread",
    "total",
    "subtotal",
    "value",
  ],
  assetType: ["assettype", "securitytype", "assetclass", "investmenttype"],
  account: ["account", "accountname", "accountnumber"],
};
const KNOWN = new Set(Object.values(COLUMNS).flat());
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

export type HistoryRow = Partial<Record<Exclude<Field, "account">, string>>;
export type History = {
  rows: { row: HistoryRow; account?: string }[];
  /** The accounts in the file, when it says. */
  accounts: string[];
  dateOrder: "MDY" | "DMY";
};

/** The cells of a table in text, with quotes and line breaks inside them as they should be. */
function cellsOf(text: string, delimiter: string): string[][] {
  const lines: string[][] = [[""]];
  let quoted = false;
  for (const char of text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")) {
    const line = lines.at(-1)!;
    // A doubled quote inside quotes closes and opens again, which leaves out one: rare, and only in names.
    if (char === '"') quoted = !quoted;
    else if (char === delimiter && !quoted) line.push("");
    else if (char === "\n" && !quoted) lines.push([""]);
    else line[line.length - 1] += char;
  }
  return lines.map((line) => line.map((cell) => cell.trim()));
}

/** The history in a file's text, or undefined when it isn't a table of transactions. */
export function readHistory(text: string): History | undefined {
  const headerScore = (cells: string[]) => cells.filter((cell) => KNOWN.has(plain(cell))).length;
  let table: string[][] = [];
  let header = -1;
  let best = 2;
  for (const delimiter of [",", "\t", ";", "|"]) {
    const cells = cellsOf(text, delimiter);
    for (const [i, line] of cells.slice(0, 40).entries()) {
      if (headerScore(line) <= best) continue;
      best = headerScore(line);
      header = i;
      table = cells;
    }
  }
  if (header < 0) return undefined;

  const names = table[header]!.map(plain);
  const column = Object.fromEntries(
    Object.entries(COLUMNS).flatMap(([field, called]) => {
      const found = called.map((name) => names.indexOf(name)).find((index) => index >= 0);
      return found === undefined ? [] : [[field, found]];
    }),
  ) as Partial<Record<Field, number>>;
  if (column.date === undefined || column.action === undefined) return undefined;

  const { account: accountColumn, ...fields } = column;
  // Notes and totals under the table fill one cell; a transaction fills more.
  const lines = table.slice(header + 1).filter((line) => line.filter(Boolean).length >= 2);
  const rows = lines.map((line) => ({
    row: Object.fromEntries(
      Object.entries(fields).flatMap(([field, i]) => (line[i] ? [[field, line[i]]] : [])),
    ) as HistoryRow,
    account: accountColumn === undefined ? undefined : line[accountColumn] || undefined,
  }));
  // 03/04 can be either; a first number above 12 can only be a day.
  const isDayFirst = rows.some(
    ({ row }) => Number(/^(\d{1,2})[/.-]\d/.exec(row.date ?? "")?.[1]) > 12,
  );
  return {
    rows,
    accounts: [...new Set(rows.flatMap(({ account }) => account ?? []))],
    dateOrder: isDayFirst ? "DMY" : "MDY",
  };
}
