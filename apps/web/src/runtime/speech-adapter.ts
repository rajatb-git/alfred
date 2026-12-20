import { type SpeechSynthesisAdapter, WebSpeechSynthesisAdapter } from "@assistant-ui/react";
import { toast } from "sonner";

/** Reads replies aloud with the browser's voices, and says so when the browser has none. */
export class AlfredSpeechAdapter extends WebSpeechSynthesisAdapter {
  constructor() {
    super();
    // Some browsers only load their voices once asked for them.
    window.speechSynthesis.getVoices();
  }

  override speak(text: string): SpeechSynthesisAdapter.Utterance {
    if (window.speechSynthesis.getVoices().length > 0) return super.speak(text);
    toast.error("This browser has no voice to read aloud with", {
      description:
        "Add a text-to-speech voice in your computer's settings, or try another browser.",
    });
    return {
      status: { type: "ended", reason: "error" },
      cancel: () => {},
      subscribe: () => () => {},
    };
  }
}
