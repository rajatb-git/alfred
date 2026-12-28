/** The browser's own speech recognition, which TypeScript doesn't know. */
export type Recognition = {
  lang: string;
  interimResults: boolean;
  start(): void;
  abort(): void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionEvent = {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
};
type WithSpeech = {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const recognizer = () => {
  const { SpeechRecognition, webkitSpeechRecognition } = window as WithSpeech;
  return SpeechRecognition ?? webkitSpeechRecognition;
};

/** Whether this browser can both listen and speak. */
export const canTalk = () => Boolean(recognizer()) && "speechSynthesis" in window;

export function newRecognition(): Recognition {
  const recognition = new (recognizer()!)();
  recognition.lang = navigator.language;
  recognition.interimResults = true;
  return recognition;
}

/** A reply as it's said: without the marks of Markdown, links or code. */
export const spoken = (text: string) =>
  text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, "")
    .replace(/[#*_>`|]/g, "");

/**
 * How far into a reply there are whole sentences to say, so he starts talking before it's all
 * written. "$64,010.55" isn't the end of one, as no space follows its dot.
 */
export function wholeSentences(text: string): number {
  const ends = [...text.matchAll(/[.!?:]["')\]*_]*(?=\s)|\n/g)];
  const last = ends.at(-1);
  return last ? last.index + last[0].length : 0;
}
