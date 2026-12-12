// Tests for the stream parser (the <<DONE>> / <<ERROR>> handling).
import { describe, expect, it } from "vitest";
import { parseStreamText, readTextStream } from "./stream";

describe("parseStreamText", () => {
  it("passes normal text through", () => {
    expect(parseStreamText("Hello there")).toEqual({
      visible: "Hello there",
      done: false,
      error: false,
    });
  });

  it("strips <<DONE>> and reports done", () => {
    expect(parseStreamText("Thanks for your time! <<DONE>>")).toEqual({
      visible: "Thanks for your time!",
      done: true,
      error: false,
    });
  });

  it("hides a half-arrived marker so it never flashes on screen", () => {
    expect(parseStreamText("Thanks! <<DO").visible).toBe("Thanks!");
    expect(parseStreamText("Thanks! <").visible).toBe("Thanks!");
  });

  it("detects <<ERROR>>", () => {
    const s = parseStreamText("Partial answer<<ERROR>>");
    expect(s.error).toBe(true);
    expect(s.visible).toBe("Partial answer");
  });

  it("does not hide ordinary text that merely ends in '<'", () => {
    // "<" alone is hidden (could be a marker start) but a full word is kept
    expect(parseStreamText("a < b").visible).toBe("a < b");
  });
});

describe("readTextStream", () => {
  it("joins chunks (including a split emoji) and reports each update", async () => {
    const bytes = new TextEncoder().encode("Hi 👋 bye<<DONE>>");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 5)); // splits the emoji's bytes
        controller.enqueue(bytes.slice(5));
        controller.close();
      },
    });
    const updates: string[] = [];
    const final = await readTextStream(new Response(stream), (s) => updates.push(s.visible));
    expect(final).toEqual({ visible: "Hi 👋 bye", done: true, error: false });
    expect(updates.length).toBeGreaterThanOrEqual(2);
  });
});
