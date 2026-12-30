import type { Db } from "./client";

/**
 * Ordered schema migrations. Never edit a migration that has shipped: append a new one.
 * The database's `PRAGMA user_version` records how many have run.
 */
export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      user_agent TEXT
    )`,
    `CREATE TABLE threads (
      id TEXT PRIMARY KEY,
      title TEXT,
      status TEXT NOT NULL DEFAULT 'regular',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE messages (
      id TEXT NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      parent_id TEXT,
      format TEXT NOT NULL,
      content TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, id)
    )`,
    "CREATE INDEX messages_thread_idx ON messages(thread_id, created_at)",
    `CREATE TABLE uploads (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      kind TEXT NOT NULL,
      sha256 TEXT,
      pages INTEGER,
      chars INTEGER,
      extract_error TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE google_accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT,
      picture TEXT,
      label TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ok',
      scopes TEXT NOT NULL DEFAULT '[]',
      refresh_token TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE oauth_states (
      state TEXT PRIMARY KEY,
      code_verifier TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE mcp_servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      url TEXT NOT NULL,
      transport TEXT NOT NULL DEFAULT 'http',
      token TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      approval TEXT NOT NULL DEFAULT 'ask-actions',
      tool_overrides TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE memory_facts (
      id TEXT PRIMARY KEY,
      fact TEXT NOT NULL,
      category TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE feedback (
      message_id TEXT PRIMARY KEY,
      thread_id TEXT,
      rating TEXT NOT NULL,
      comment TEXT,
      created_at TEXT NOT NULL
    )`,
  ],
  // When each signed-in browser was last used, for the list of signed-in devices.
  [`ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER`],
  // Home Assistant moved from MCP to its own REST connection: carry its address and token over.
  [
    `INSERT OR IGNORE INTO settings (key, value)
      SELECT 'home.assistant', json_object('name', name, 'url', replace(url, '/api/mcp', ''),
        'token', token, 'connectedAt', created_at)
      FROM mcp_servers WHERE kind = 'home-assistant' AND token IS NOT NULL
      ORDER BY created_at LIMIT 1`,
    `DELETE FROM mcp_servers WHERE kind = 'home-assistant'`,
  ],
  // Signing in to MCP servers that use OAuth: the registration and tokens, sealed.
  [`ALTER TABLE mcp_servers ADD COLUMN oauth TEXT`],
  // Browsers and phones that asked for notifications, with the keys a push is encrypted for.
  [
    `CREATE TABLE push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      device TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  ],
  // What Alfred did with each notification from the MQTT broker, for the owner to check.
  [
    `CREATE TABLE notification_log (
      id TEXT PRIMARY KEY,
      source_name TEXT NOT NULL,
      topic TEXT NOT NULL,
      received_at TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      action TEXT NOT NULL,
      sent_title TEXT,
      sent_message TEXT,
      delivered TEXT,
      reason TEXT NOT NULL
    )`,
  ],
  // Prompts the owner set to run on a schedule, and how the last run went.
  [
    `CREATE TABLE schedules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      repeat TEXT NOT NULL,
      time TEXT NOT NULL,
      weekday INTEGER NOT NULL,
      timezone TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      next_run_at TEXT,
      last_run_at TEXT,
      last_chat_id TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL
    )`,
  ],
  // A scheduled prompt can stay quiet when its answer needs nothing from the owner.
  [
    `ALTER TABLE schedules ADD COLUMN only_when_needed INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE schedules ADD COLUMN last_quiet INTEGER NOT NULL DEFAULT 0`,
  ],
  // Parcels on their way, and the emails already read for them.
  [
    `CREATE TABLE packages (
      id TEXT PRIMARY KEY,
      sender TEXT NOT NULL,
      items TEXT,
      carrier TEXT,
      tracking TEXT,
      order_number TEXT,
      status TEXT NOT NULL,
      expected TEXT,
      updated_at TEXT NOT NULL,
      account TEXT NOT NULL,
      thread_id TEXT NOT NULL
    )`,
    `CREATE TABLE package_emails (id TEXT PRIMARY KEY)`,
  ],
  // The manuals of things the owner has. Each file is an upload.
  [
    `CREATE TABLE manuals (
      id TEXT PRIMARY KEY,
      product TEXT NOT NULL,
      model TEXT NOT NULL,
      upload_id TEXT NOT NULL,
      source_url TEXT,
      created_at TEXT NOT NULL
    )`,
  ],
  // Lines of text sent to the phone at a time. `starts` is the first one, on the owner's clock.
  [
    `CREATE TABLE reminders (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      starts TEXT NOT NULL,
      timezone TEXT NOT NULL,
      every INTEGER,
      unit TEXT,
      next_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  ],
  // A product can be kept without its manual, and has dates and upkeep of its own.
  [
    `CREATE TABLE manuals_new (
      id TEXT PRIMARY KEY,
      product TEXT NOT NULL,
      model TEXT NOT NULL,
      upload_id TEXT,
      source_url TEXT,
      bought_on TEXT,
      warranty_until TEXT,
      created_at TEXT NOT NULL
    )`,
    `INSERT INTO manuals_new (id, product, model, upload_id, source_url, created_at)
      SELECT id, product, model, upload_id, source_url, created_at FROM manuals`,
    `DROP TABLE manuals`,
    `ALTER TABLE manuals_new RENAME TO manuals`,
    `CREATE TABLE upkeep (
      id TEXT PRIMARY KEY,
      manual_id TEXT NOT NULL REFERENCES manuals(id) ON DELETE CASCADE,
      task TEXT NOT NULL,
      every INTEGER NOT NULL,
      unit TEXT NOT NULL,
      last_done TEXT,
      due TEXT NOT NULL,
      timezone TEXT NOT NULL,
      notify_at TEXT NOT NULL
    )`,
  ],
  // Trips, their bookings, and the booking emails already read for them.
  [
    `CREATE TABLE trips (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      destination TEXT NOT NULL,
      starts_on TEXT NOT NULL,
      ends_on TEXT NOT NULL,
      from_email INTEGER NOT NULL DEFAULT 0,
      page TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE trip_bookings (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      booking TEXT NOT NULL,
      starts TEXT NOT NULL,
      notified INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE trip_emails (id TEXT PRIMARY KEY)`,
  ],
  // What Alfred asks about trips, kept once answered so it isn't asked again, and how it read the
  // calendar events that might belong to one.
  [
    `CREATE TABLE trip_questions (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      trip_id TEXT,
      booking_id TEXT,
      question TEXT NOT NULL,
      answered INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE trip_events (id TEXT PRIMARY KEY, reading TEXT NOT NULL)`,
  ],
  // Bills and subscriptions, and the billing emails already read for them.
  [
    `CREATE TABLE bills (id TEXT PRIMARY KEY, bill TEXT NOT NULL)`,
    `CREATE TABLE bill_emails (id TEXT PRIMARY KEY)`,
  ],
  // What went wrong with a chat's replies, for its export.
  [`CREATE TABLE chat_errors (thread_id TEXT NOT NULL, at TEXT NOT NULL, error TEXT NOT NULL)`],
  // The banks connected through Plaid, and what was spent on their cards.
  [
    `CREATE TABLE spending_banks (id TEXT PRIMARY KEY, bank TEXT NOT NULL)`,
    `CREATE TABLE spending_accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL)`,
    `CREATE TABLE spending (
      id TEXT PRIMARY KEY,
      bank_id TEXT NOT NULL,
      date TEXT NOT NULL,
      spent TEXT NOT NULL
    )`,
    `CREATE INDEX spending_date_idx ON spending(date)`,
  ],
  // What can still be returned, tax forms, and the emails already read for them. A conversation is
  // read again when it has a new last email.
  [
    `CREATE TABLE returns (id TEXT PRIMARY KEY, item TEXT NOT NULL)`,
    `CREATE TABLE return_emails (id TEXT PRIMARY KEY)`,
    `CREATE TABLE tax_papers (id TEXT PRIMARY KEY, paper TEXT NOT NULL)`,
    `CREATE TABLE tax_emails (id TEXT PRIMARY KEY)`,
    `CREATE TABLE replies (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      at TEXT NOT NULL,
      waiting TEXT
    )`,
  ],
  // The emails Alfred read wrongly, by what the owner said.
  [`CREATE TABLE misreads (id TEXT PRIMARY KEY, misread TEXT NOT NULL)`],
  // What each investment account was worth at the end of a day.
  [
    `CREATE TABLE account_worth (day TEXT NOT NULL, account TEXT NOT NULL, worth REAL NOT NULL, PRIMARY KEY (day, account))`,
  ],
  // The days of the week a reminder comes on, as "1,2,3,5", when it isn't all of them.
  ["ALTER TABLE reminders ADD COLUMN days TEXT"],
  // The films and series the owner watches, and the news of each they've been told.
  [`CREATE TABLE shows (id TEXT PRIMARY KEY, show TEXT NOT NULL, told TEXT NOT NULL)`],
];

export async function migrate(db: Db): Promise<number> {
  const result = await db.execute("PRAGMA user_version");
  const current = Number(result.rows[0]?.user_version ?? 0);
  for (let index = current; index < MIGRATIONS.length; index++) {
    const statements = MIGRATIONS[index]!;
    await db.batch([...statements, `PRAGMA user_version = ${index + 1}`], "write");
  }
  return MIGRATIONS.length;
}
