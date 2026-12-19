import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";

/** Parses an SSE UI-message stream response into its chunks. */
export async function readChunks(response: Response): Promise<UIMessageChunk[]> {
  const text = await response.text();
  const chunks: UIMessageChunk[] = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const data = line.slice(6).trim();
    if (!data || data === "[DONE]") continue;
    chunks.push(JSON.parse(data));
  }
  return chunks;
}

/** Folds chunks into the final assistant message, as the browser would. */
export async function toAssistantMessage(
  chunks: UIMessageChunk[],
  previous?: UIMessage,
): Promise<UIMessage> {
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  let last: UIMessage | undefined;
  for await (const message of readUIMessageStream({ stream, message: previous })) last = message;
  if (!last) throw new Error("No assistant message in stream");
  return last;
}

export const userMessage = (
  text: string,
  id = `u_${Math.random().toString(36).slice(2)}`,
): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});
