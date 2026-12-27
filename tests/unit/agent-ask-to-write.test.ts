import { describe, expect, test } from "vitest";
import { fixedReply } from "@/modules/agent/replies";

// Part 3d: voice notes are transcribed, so the "please write" reply must not claim the agent cannot hear them.
describe("askToWrite copy", () => {
  test("ar: says images/files can't be seen and voice notes sometimes can't be understood", () => {
    const text = fixedReply("ar", "askToWrite");
    expect(text).not.toMatch(/أستطيع سماع|ما أقدر أسمع/);
    expect(text).toContain("أحياناً لا أفهم الرسائل الصوتية");
    expect(text).toContain("الصور والملفات");
  });

  test("en: no 'can't listen to voice notes'; mentions images/files and voice notes", () => {
    const text = fixedReply("en", "askToWrite");
    expect(text).not.toMatch(/can't listen to voice notes/i);
    expect(text).toMatch(/sometimes I can't make out voice notes/);
    expect(text).toMatch(/images or files/);
  });
});
