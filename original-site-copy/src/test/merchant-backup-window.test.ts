import { describe, expect, it } from "vitest";
import { formatRemaining, remainingMs, serverClockOffsetMs } from "@/lib/backup-window";

describe("merchant backup window", () => {
  it("uses the server clock instead of the device clock", () => {
    const deviceNow = Date.parse("2026-12-22T06:00:00.000Z");
    const serverNow = "2026-12-22T08:00:00.000Z"; // device clock is two hours behind
    const offset = serverClockOffsetMs(serverNow, deviceNow);
    expect(offset).toBe(2 * 60 * 60 * 1000);

    // A window that opened at server 08:30 is still closed for the device.
    const nextAvailable = "2026-12-22T08:30:00.000Z";
    expect(remainingMs(nextAvailable, offset, deviceNow)).toBe(30 * 60 * 1000);
    expect(remainingMs(nextAvailable, 0, deviceNow)).toBe(150 * 60 * 1000); // a device clock alone would misreport the wait
  });

  it("is open when there is no previous backup", () => {
    expect(remainingMs(null, 0, Date.now())).toBe(0);
    expect(remainingMs(undefined, 0, Date.now())).toBe(0);
  });

  it("never returns a negative countdown", () => {
    expect(remainingMs("2026-12-21T00:00:00.000Z", 0, Date.parse("2026-12-22T00:00:00.000Z"))).toBe(0);
  });

  it("formats the countdown as HH:MM:SS", () => {
    expect(formatRemaining(23 * 3600 * 1000 + 59 * 60 * 1000 + 12 * 1000)).toBe("23:59:12");
    expect(formatRemaining(0)).toBe("00:00:00");
    expect(formatRemaining(-1000)).toBe("00:00:00");
    expect(formatRemaining(61_000)).toBe("00:01:01");
  });

  it("ignores an unparsable timestamp", () => {
    expect(serverClockOffsetMs("not-a-date", 0)).toBe(0);
    expect(remainingMs("not-a-date", 0, 0)).toBe(0);
  });
});
