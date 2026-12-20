import { describe, expect, it } from "vitest";
import { formatAssetDisplay, toMinorUnits } from "./assets";

describe("asset minor-unit parsing", () => {
  it("parses exact USDT amounts without float arithmetic", () => {
    expect(toMinorUnits("1.5", "USDT")).toBe(1_500_000n);
    expect(toMinorUnits("0.00000001", "BTC")).toBe(1n);
  });

  it("rejects malformed and over-precise amounts", () => {
    expect(() => toMinorUnits("-1", "USDT")).toThrow();
    expect(() => toMinorUnits("1e3", "USDT")).toThrow();
    expect(() => toMinorUnits("1.1234567", "USDT")).toThrow();
  });

  it("formats compact crypto balances", () => {
    expect(formatAssetDisplay(1_500_000n, "USDT")).toBe("₮1.5");
    expect(formatAssetDisplay(1n, "BTC")).toBe("₿0.00000001");
  });
});
