import { unseal } from "../crypto/secret-box";
import { services } from "../services";
import { getSetting, SETTING } from "../settings/store";
import { live } from "../trips/live";
import { googleProblem } from "../trips/traffic";

/** The id in a YouTube link of any kind. */
export const videoIdOf = (url: string): string | undefined =>
  /^https?:\/\/(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/i.exec(
    url,
  )?.[1];

/**
 * What YouTube says about a video. What's said in it isn't there: YouTube gives captions only to
 * the video's owner, and turns away programs that read its pages.
 */
export async function readVideo(
  id: string,
): Promise<{ url: string; title: string; content: string }> {
  const url = `https://www.youtube.com/watch?v=${id}`;
  const about = JSON.parse(
    await live(
      `https://www.youtube.com/oembed?${new URLSearchParams({ url, format: "json" })}`,
      3600,
    ),
  ) as { title: string; author_name: string };

  let description = "";
  let problem = "Add a Google Maps key in Settings, Connections, to see its description.";
  const saved = await getSetting<{ key: string }>(services().db, SETTING.googleMaps);
  if (saved) {
    try {
      const said = JSON.parse(
        await live(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${id}`, 3600, {
          "x-goog-api-key": unseal(saved.key),
        }),
      );
      description = said.items?.[0]?.snippet?.description ?? "";
      problem = "It has no description.";
    } catch (error) {
      problem = googleProblem(error);
    }
  }
  return {
    url,
    title: about.title,
    content: [
      `A YouTube video by ${about.author_name}.`,
      "Alfred can't watch it or read its captions, so say plainly that this is only from its title and description. For a real summary, ask them to paste the transcript: in YouTube, open the description and press Show transcript.",
      description ? `Description:\n\n${description.slice(0, 6000)}` : problem,
    ].join("\n\n"),
  };
}
