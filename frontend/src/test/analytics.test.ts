import { describe, expect, it } from "vitest";

import { classifyDevice, externalReferrer, trackingAllowed } from "@/lib/analytics";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SAMSUNG = "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36";

describe("analytics device classification", () => {
  it("recognises phones, tablets and iPads that report a Mac user-agent", () => {
    expect(classifyDevice(IPHONE)).toEqual({ device: "phone", os: "ios", browser: "safari" });
    expect(classifyDevice(IPAD_AS_MAC, 5)).toEqual({ device: "tablet", os: "ipados", browser: "safari" });
    expect(classifyDevice(IPAD_AS_MAC, 0)).toEqual({ device: "desktop", os: "macos", browser: "safari" });
    expect(classifyDevice(ANDROID_TABLET)).toMatchObject({ device: "tablet", os: "android", browser: "chrome" });
    expect(classifyDevice(SAMSUNG)).toMatchObject({ device: "phone", browser: "samsung" });
  });

  it("uses client hints when the user-agent is reduced", () => {
    expect(classifyDevice("Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0.0.0", 0, "Android", true).device).toBe("phone");
    expect(classifyDevice("Mozilla/5.0 (X11) Chrome/131.0.0.0", 0, "Chrome OS").os).toBe("chromeos");
  });
});

describe("analytics privacy rules", () => {
  it("keeps only external referrer hosts", () => {
    expect(externalReferrer("https://www.linkedin.com/feed/?trk=abc", "nexusai.example.dev")).toBe("www.linkedin.com");
    expect(externalReferrer("https://nexusai.example.dev/features", "nexusai.example.dev")).toBeUndefined();
    expect(externalReferrer("", "nexusai.example.dev")).toBeUndefined();
    expect(externalReferrer("not a url", "nexusai.example.dev")).toBeUndefined();
  });

  it("sends nothing with Do Not Track, Global Privacy Control or automation", () => {
    const nav = (extra: Record<string, unknown>) => ({ doNotTrack: null, webdriver: false, ...extra }) as unknown as Navigator;
    expect(trackingAllowed(nav({}))).toBe(true);
    expect(trackingAllowed(nav({ doNotTrack: "1" }))).toBe(false);
    expect(trackingAllowed(nav({ globalPrivacyControl: true }))).toBe(false);
    expect(trackingAllowed(nav({ webdriver: true }))).toBe(false);
  });
});
