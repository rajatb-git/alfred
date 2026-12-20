import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config";

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig({});
    expect(config.port).toBe(4111);
    expect(config.ollamaUrl).toBe("http://127.0.0.1:11434");
    expect(config.publicUrl).toBe("http://localhost:4111");
    expect(config.dataDir).toBe(path.resolve(".data"));
    expect(config.uploadMaxBytes).toBe(50 * 1024 * 1024);
    expect(config.secureCookies).toBe(false);
    expect(config.fakeModel).toBe(false);
  });

  it("uses /var/lib/alfred in production", () => {
    expect(loadConfig({ NODE_ENV: "production" }).dataDir).toBe("/var/lib/alfred");
  });

  it("treats empty strings as unset and strips trailing slashes", () => {
    const config = loadConfig({
      PORT: "",
      SEARXNG_URL: "",
      OLLAMA_URL: "http://gpu-box:11434/",
      PUBLIC_URL: "https://alfred.example.com/",
    });
    expect(config.port).toBe(4111);
    expect(config.searxngUrl).toBeUndefined();
    expect(config.ollamaUrl).toBe("http://gpu-box:11434");
    expect(config.publicUrl).toBe("https://alfred.example.com");
    expect(config.secureCookies).toBe(true);
  });

  it("rejects a bad URL", () => {
    expect(() => loadConfig({ OLLAMA_URL: "not a url" })).toThrow(ConfigError);
  });

  it("parses flags", () => {
    expect(loadConfig({ ALFRED_FAKE_MODEL: "1" }).fakeModel).toBe(true);
    expect(loadConfig({ ALFRED_FAKE_MODEL: "false" }).fakeModel).toBe(false);
    expect(loadConfig({ ALFRED_FAKE_SERVICES: "1" })).toMatchObject({
      fakeServices: true,
      fakeModel: false,
    });
    expect(loadConfig({ ALFRED_FAKE_MODEL: "1" }).fakeServices).toBe(true);
  });
});
