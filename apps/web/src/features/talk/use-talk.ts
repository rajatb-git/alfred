import { saidYes } from "@alfred/shared";
import { useAui, useAuiState } from "@assistant-ui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, jsonBody } from "@/lib/api";
import { browserTimezone } from "@/stores/chat-settings";
import { newRecognition, type Recognition, spoken, wholeSentences } from "./speech";

export type TalkPhase = "listening" | "thinking" | "speaking" | "paused";

/** Said in silence this often, he stops listening until he's tapped. */
const MOST_SILENCES = 3;
const GOODBYE = /^(stop|goodbye|bye|that's all|that is all|stop listening)( alfred)?\W*$/i;

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Alfred isn't allowed to use the microphone. Allow it in this site's settings.",
  "audio-capture": "There's no microphone to listen with.",
  network: "The browser couldn't turn speech into text. Check the connection.",
};

/**
 * A conversation out loud, in the chat that's open: listen, send what was said, say the answer as
 * it's written, and listen again. An action that waits for an OK is asked about, and a plain yes
 * allows it.
 */
export function useTalk(close: () => void) {
  const aui = useAui();
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const last = useAuiState((s) => s.thread.messages.at(-1));
  const [phase, setPhase] = useState<TalkPhase>("listening");
  const [heard, setHeard] = useState("");
  const [saying, setSaying] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const recognition = useRef<Recognition | null>(null);
  const silences = useRef(0);
  /** How much of which reply has been said. What was there before isn't read out. */
  const said = useRef({ id: last?.id, upTo: Number.POSITIVE_INFINITY });
  /** Sentences still to be said, and whether more are coming. */
  const queued = useRef(0);
  const isOver = useRef(true);
  const wasRunning = useRef(false);

  const waiting =
    last?.role === "assistant"
      ? last.content.flatMap((part) =>
          part.type === "tool-call" && part.approval && part.approval.approved === undefined
            ? [part]
            : [],
        )
      : [];
  const waitingNow = useRef(waiting);
  waitingNow.current = waiting;
  /** What he asked about, such as "unlock the front door". */
  const askedFor = useRef("");

  const stopListening = useCallback(() => {
    const current = recognition.current;
    recognition.current = null;
    current?.abort();
  }, []);

  const pause = useCallback(() => {
    stopListening();
    window.speechSynthesis.cancel();
    queued.current = 0;
    setPhase("paused");
  }, [stopListening]);

  const answer = useCallback(
    (text: string) => {
      isOver.current = false;
      setPhase("thinking");
      const asked = waitingNow.current;
      if (!asked.length) {
        aui.thread().append(text);
        return;
      }
      const approved = saidYes(text, askedFor.current);
      const message = aui.thread().message({ index: aui.thread().getState().messages.length - 1 });
      for (const { toolCallId } of asked) {
        void message.part({ toolCallId }).respondToToolApproval({
          approved,
          ...(approved ? {} : { reason: `They said "${text}".` }),
        });
      }
    },
    [aui],
  );

  const listen = useCallback(() => {
    stopListening();
    window.speechSynthesis.cancel();
    queued.current = 0;
    setHeard("");
    setProblem(null);
    setPhase("listening");
    const current = newRecognition();
    recognition.current = current;
    let text = "";
    current.onresult = ({ results }) => {
      text = Array.from(results, (result) => result[0]?.transcript ?? "").join(" ");
      setHeard(text);
    };
    current.onerror = ({ error }) => {
      if (!PROBLEMS[error] || recognition.current !== current) return;
      recognition.current = null;
      setProblem(PROBLEMS[error]);
      setPhase("paused");
    };
    // It ends by itself once they stop talking.
    current.onend = () => {
      if (recognition.current !== current) return;
      recognition.current = null;
      const words = text.trim();
      // To a question, "stop" is a no.
      if (GOODBYE.test(words) && !waitingNow.current.length) return close();
      if (words) {
        silences.current = 0;
        return answer(words);
      }
      silences.current += 1;
      if (silences.current >= MOST_SILENCES) {
        silences.current = 0;
        setPhase("paused");
      } else listen();
    };
    current.start();
  }, [answer, close, stopListening]);

  const say = useCallback(
    (text: string) => {
      const words = spoken(text).trim();
      if (!words) return;
      const utterance = new SpeechSynthesisUtterance(words);
      utterance.lang = navigator.language;
      queued.current += 1;
      const done = () => {
        // One that was cancelled, by a tap, has already been counted out.
        if (!queued.current) return;
        queued.current -= 1;
        if (queued.current) return;
        if (isOver.current) listen();
        else setPhase("thinking");
      };
      utterance.onstart = () => setSaying(words);
      utterance.onend = done;
      utterance.onerror = ({ error }) => {
        if (error !== "not-allowed") return done();
        // Opened from a shortcut, a browser stays silent until the page is tapped.
        queued.current = 0;
        setSaying(words);
        setPhase("paused");
      };
      setPhase("speaking");
      window.speechSynthesis.speak(utterance);
    },
    [listen],
  );

  // Says each sentence as soon as it's written, and the rest once the reply is done.
  useEffect(() => {
    const isDone = wasRunning.current && !isRunning;
    wasRunning.current = isRunning;
    if (isOver.current || last?.role !== "assistant" || !(isRunning || isDone)) return;
    if (said.current.id !== last.id) said.current = { id: last.id, upTo: 0 };
    const text = last.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
    const from = Math.min(said.current.upTo, text.length);
    const upTo = isDone ? text.length : Math.max(from, wholeSentences(text));
    said.current.upTo = upTo;
    say(text.slice(from, upTo));
    if (!isDone) return;

    isOver.current = true;
    const asked = waitingNow.current;
    if (asked.length) {
      isOver.current = false;
      const parts = asked.map(({ toolName, args }) => ({ toolName, args }));
      const question = { parts, timezone: browserTimezone() };
      void api<{ speech: string; asked: string }>("/api/talk/question", jsonBody(question))
        .catch(() => ({ speech: "Should I go ahead?", asked: "" }))
        .then(({ speech, asked: action }) => {
          askedFor.current = action;
          isOver.current = true;
          say(speech);
        });
    } else if (last.status?.type === "incomplete") {
      say("Sorry, I didn't get an answer.");
    } else if (!queued.current) listen();
  }, [isRunning, last, listen, say]);

  // Starts by listening, keeps the screen on, and lets go of the microphone when it's over.
  useEffect(() => {
    listen();
    let lock: { release(): Promise<void> } | undefined;
    navigator.wakeLock
      ?.request("screen")
      .then((held) => {
        lock = held;
      })
      .catch(() => undefined);
    const onHide = () => document.hidden && pause();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void lock?.release();
      stopListening();
      window.speechSynthesis.cancel();
    };
  }, [listen, pause, stopListening]);

  return { phase, heard, saying, problem, listen, pause };
}
