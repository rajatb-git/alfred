import readline from "node:readline";
import { Writable } from "node:stream";
import { hashPassword, MIN_PASSWORD_LENGTH } from "./auth/password";
import { setPassword } from "./auth/password-store";
import { deleteAllSessions } from "./auth/sessions";
import { finishSetup } from "./auth/setup-code";
import { bootstrap } from "./bootstrap";
import { sendPush } from "./push/push";

async function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8").trim();
  }
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function readNewPassword(argument?: string): Promise<string> {
  const password =
    argument ?? process.env.ALFRED_NEW_PASSWORD ?? (await promptHidden("New password: "));
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (!argument && !process.env.ALFRED_NEW_PASSWORD && process.stdin.isTTY) {
    const again = await promptHidden("Repeat it: ");
    if (again !== password) throw new Error("The passwords don't match.");
  }
  return password;
}

const HELP = `Alfred command line

  alfred set-password [password]   Set the owner password (prompts if omitted)
  alfred hash-password [password]  Print a hash for ALFRED_PASSWORD_HASH
  alfred logout-everywhere         End every login session
  alfred notify <title> <text>     Send a notification to your devices
`;

async function main() {
  const [command, argument, text = ""] = process.argv.slice(2);
  switch (command) {
    case "set-password": {
      const password = await readNewPassword(argument);
      const services = await bootstrap();
      await setPassword(services, password);
      await finishSetup(services);
      await deleteAllSessions(services.db);
      console.log("Password saved. Existing sessions were signed out.");
      break;
    }
    case "hash-password": {
      console.log(await hashPassword(await readNewPassword(argument)));
      break;
    }
    case "logout-everywhere": {
      const services = await bootstrap();
      await deleteAllSessions(services.db);
      console.log("Every session was signed out.");
      break;
    }
    case "notify": {
      const { db } = await bootstrap();
      const { sent, error } = await sendPush(db, {
        title: argument ?? "Alfred",
        body: text,
        url: "/",
      });
      console.log(sent ? `Sent to ${sent} of your devices.` : error);
      break;
    }
    default:
      console.log(HELP);
      process.exitCode = command && command !== "help" ? 1 : 0;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
