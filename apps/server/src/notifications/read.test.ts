import { describe, expect, it } from "vitest";
import { type FrigateSeen, readFrigate, readPlain, topicMatches } from "./read";

const review = (type: string, objects: string[]) =>
  JSON.stringify({
    type,
    after: {
      id: "1718.5-xyz",
      camera: "front_door",
      severity: "alert",
      data: { objects, zones: ["porch"], detections: ["1718.5-abc"] },
    },
  });

describe("topicMatches", () => {
  it("follows MQTT's wildcards", () => {
    expect(topicMatches("frigate/reviews", "frigate/reviews")).toBe(true);
    expect(topicMatches("portfolio/#", "portfolio/market")).toBe(true);
    expect(topicMatches("portfolio/#", "portfolio")).toBe(true);
    expect(topicMatches("a/+/c", "a/b/c")).toBe(true);
    expect(topicMatches("a/+", "a/b/c")).toBe(false);
    expect(topicMatches("frigate/reviews", "frigate/events")).toBe(false);
  });
});

describe("readPlain", () => {
  it("uses a title and message, or the text as it came, cut to 2000 characters", () => {
    expect(readPlain('{"title":"AAPL up 5%","message":"Above your alert"}')).toEqual({
      title: "AAPL up 5%",
      message: "Above your alert",
    });
    const url = "https://news.example.com/aapl";
    expect(readPlain(JSON.stringify({ title: "News", message: "Hi", url }))).toMatchObject({ url });
    const script = JSON.stringify({ message: "Hi", url: "javascript:alert(1)" });
    expect(readPlain(script)).toEqual({ title: "", message: "Hi" });
    expect(readPlain("plain text")).toEqual({ title: "", message: "plain text" });
    expect(readPlain("x".repeat(5000)).message).toHaveLength(2000);
  });
});

describe("readFrigate", () => {
  it("notifies a review when it starts and once more for something new, then stops", () => {
    const seen: FrigateSeen = new Map();
    expect(readFrigate(review("new", ["person"]), seen)).toEqual({
      title: "Front door: person",
      message: "In porch. Alert.",
      image: "/api/frigate/notifications/1718.5-abc/snapshot.jpg",
    });
    expect(readFrigate(review("update", ["person"]), seen)).toBeNull();
    expect(readFrigate(review("update", ["person", "car"]), seen)?.title).toBe(
      "Front door: person, car",
    );
    expect(readFrigate(review("update", ["person", "car", "dog"]), seen)).toBeNull();
    expect(readFrigate(review("end", ["person"]), seen)).toBeNull();
    expect(seen.size).toBe(0);
    expect(readFrigate("not json", seen)).toBeNull();
  });

  it("reads Frigate's events too, which name one object", () => {
    const seen: FrigateSeen = new Map();
    const event = (type: string, label: string) =>
      JSON.stringify({
        type,
        after: {
          id: "1700000000.1-abc",
          camera: "driveway",
          label,
          sub_label: ["Alex", 0.9],
          current_zones: ["front_yard"],
          has_snapshot: true,
        },
      });
    expect(readFrigate(event("new", "person"), seen)).toEqual({
      title: "Driveway: person",
      message: "In front yard. Recognised: Alex.",
      image: "/api/frigate/notifications/1700000000.1-abc/snapshot.jpg",
    });
    expect(readFrigate(event("update", "person"), seen)).toBeNull();
  });
});
