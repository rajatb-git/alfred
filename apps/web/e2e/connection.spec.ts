import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test("a reply whose connection is cut still arrives, by itself", async ({ page, baseURL }) => {
  // Stands in for a proxy that hangs up part way through a reply.
  let cut = true;
  const proxy = createServer((req, res) => {
    const { hostname, port } = new URL(baseURL!);
    const onward = request(
      { hostname, port, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
        if (req.url === "/api/chat" && cut) setTimeout(() => res.destroy(), 700);
      },
    );
    onward.on("error", () => res.destroy());
    req.pipe(onward);
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  const { port } = proxy.address() as AddressInfo;
  await page.goto(baseURL!);
  await signIn(page);
  await page.goto(`http://127.0.0.1:${port}/`);
  await send(page, "Write it slowly over a bad line");
  await expect(page.getByText(/Alfred is still writing this reply/)).toBeVisible();
  cut = false;
  await expect(page.getByText(/^word0 .* word119$/)).toBeVisible();
  proxy.closeAllConnections();
  proxy.close();
});
