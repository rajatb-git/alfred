import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import type { FC } from "react";
import ShikiHighlighter from "react-shiki";

/**
 * Code blocks in replies, coloured by Shiki. Rosé Pine's gold, pine and rose sit close to the
 * app's brass, verdigris and rose, in both the light and the dark theme.
 */
export const SyntaxHighlighter: FC<SyntaxHighlighterProps> = ({ code, language }) => (
  <ShikiHighlighter
    language={language}
    theme={{ light: "rose-pine-dawn", dark: "rose-pine" }}
    defaultColor="light-dark()"
    addDefaultStyles={false}
    showLanguage={false}
    delay={150}
    className="aui-md-pre border-border/50 bg-muted/30 overflow-x-auto rounded-t-none rounded-b-xl border border-t-0 p-3.5 font-mono text-[13px] leading-relaxed [&_pre]:bg-transparent!"
  >
    {code.replace(/\n$/, "")}
  </ShikiHighlighter>
);
