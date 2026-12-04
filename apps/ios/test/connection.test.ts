import { describe, expect, it } from "vitest";
import { displayAddress, parseHostAddress, parseScannedCode } from "../src/computers/connection.ts";

describe("parseHostAddress", () => {
  it("accepts the loopback address the desktop simulator connection shows", () => {
    const connection = parseHostAddress({ name: " My Mac ", url: " http://127.0.0.1:53211/ " });
    expect(connection).toEqual({ name: "My Mac", url: "http://127.0.0.1:53211" });
    expect(displayAddress(connection)).toBe("127.0.0.1:53211");
  });

  it("normalizes bare Tailscale hostnames to HTTPS and derives a default computer name", () => {
    const connection = parseHostAddress({ name: "", url: " my-mac.tail1234.ts.net " });
    expect(connection).toEqual({ name: "my-mac", url: "https://my-mac.tail1234.ts.net" });
    expect(displayAddress(connection)).toBe("my-mac.tail1234.ts.net");
  });

  it("allows plain HTTP only to loopback, not to LAN or Tailscale addresses", () => {
    expect(parseHostAddress({ name: "m", url: "http://localhost:8787" }).url).toBe(
      "http://localhost:8787",
    );
    expect(parseHostAddress({ name: "m", url: "http://[::1]:8787" }).url).toBe("http://[::1]:8787");
    for (const url of [
      "http://192.168.1.20:8787",
      "http://10.0.0.2",
      "http://172.16.0.1",
      "http://mac.local:8787",
      "http://100.126.254.2:8787",
      "http://mac.tail1234.ts.net",
      "http://127.example.com",
    ]) {
      expect(() => parseHostAddress({ name: "m", url })).toThrow(/HTTPS/);
    }
    expect(parseHostAddress({ name: "m", url: "https://mac.tail1234.ts.net" }).url).toBe(
      "https://mac.tail1234.ts.net",
    );
  });

  it("rejects credentials, queries, and fragments in the address", () => {
    for (const url of [
      "http://user:secret@127.0.0.1:1",
      "http://127.0.0.1:1/?token=t",
      "https://mac.example/#token=t",
    ]) {
      expect(() => parseHostAddress({ name: "m", url })).toThrow(/only the Mac's address/);
    }
  });

  it("removes empty query and fragment delimiters before the sdk appends its routes", () => {
    for (const suffix of ["?", "#", "?#"]) {
      const connection = parseHostAddress({
        name: "My Mac",
        url: `https://mac.example/nyte/${suffix}`,
      });
      expect(connection.url).toBe("https://mac.example/nyte");
    }
  });
});

const ADDRESS = "https://mac.tail1234.ts.net";

describe("parseScannedCode", () => {
  it.each([
    { code: " https://mac.tail1234.ts.net/ ", reads: ADDRESS },
    { code: `nyte://connect?url=${encodeURIComponent(ADDRESS)}`, reads: ADDRESS },
    { code: "nyte://connect?url=mac.tail1234.ts.net", reads: ADDRESS },
    {
      code: `nyte://connect?name=${encodeURIComponent("Kim's Mac")}&url=${encodeURIComponent(ADDRESS)}&code=123456&token=t`,
      reads: ADDRESS,
    },
  ])("reads $code as the address alone", ({ code, reads }) => {
    expect(parseScannedCode(code)).toEqual({ name: "mac", url: reads });
  });

  it.each([
    { code: "nyte://chat/session_1", refusal: /isn't a Nyte connection/ },
    { code: "not a url", refusal: /isn't a Nyte address/ },
    { code: "", refusal: /isn't a Nyte address/ },
    { code: "nyte://connect?name=Mac", refusal: /missing the Mac's address/ },
    { code: "nyte://connect?url=http://93.184.216.34", refusal: /HTTPS/ },
    { code: "http://93.184.216.34", refusal: /HTTPS/ },
  ])("refuses $code", ({ code, refusal }) => {
    expect(() => parseScannedCode(code)).toThrow(refusal);
  });
});
