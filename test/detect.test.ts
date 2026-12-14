import { describe, expect, it } from "vitest";
import { detectCreator } from "../src/core/detect.js";
import { CreatorCheckError } from "../src/core/provider.js";

describe("detectCreator", () => {
  it.each([
    ["https://www.youtube.com/@mkbhd", "youtube", "mkbhd"],
    ["youtube.com/@Fireship/videos", "youtube", "Fireship"],
    ["https://m.youtube.com/c/LinusTechTips", "youtube", "LinusTechTips"],
    ["https://www.tiktok.com/@charlidamelio", "tiktok", "charlidamelio"],
    ["https://www.tiktok.com/@some.user/video/7234567890123456789", "tiktok", "some.user"],
    ["https://www.instagram.com/natgeo/", "instagram", "natgeo"],
    ["instagram.com/nasa", "instagram", "nasa"],
  ] as const)("reads %s", (input, platform, handle) => {
    const d = detectCreator(input);
    expect(d.platform).toBe(platform);
    expect(d.handle).toBe(handle);
  });

  it("reads a YouTube channel URL and a bare channel id", () => {
    const id = "UCBJycsmduvYEL83R_U4JriQ";
    expect(detectCreator(`https://www.youtube.com/channel/${id}`)).toMatchObject({
      platform: "youtube",
      channelId: id,
    });
    expect(detectCreator(id).channelId).toBe(id);
  });

  it("uses the platform hint for a bare @handle and defaults to YouTube", () => {
    expect(detectCreator("@khaby.lame", "tiktok")).toEqual({
      platform: "tiktok",
      handle: "khaby.lame",
      url: "https://www.tiktok.com/@khaby.lame",
    });
    expect(detectCreator("@veritasium").platform).toBe("youtube");
    expect(detectCreator("natgeo", "instagram").url).toBe("https://www.instagram.com/natgeo/");
  });

  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://www.instagram.com/p/C1234567/",
    "https://www.instagram.com/reel/C1234567/",
    "https://twitter.com/jack",
    "@bad handle!",
    "",
  ])("rejects %s", (input) => {
    expect(() => detectCreator(input)).toThrow(CreatorCheckError);
  });

  it("rejects a URL whose platform contradicts the hint", () => {
    expect(() => detectCreator("https://www.tiktok.com/@x", "youtube")).toThrow(/tiktok link/);
  });
});
