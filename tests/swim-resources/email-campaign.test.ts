import { describe, expect, it } from "vitest";
import { draftIssues, isAddress, reopenChanged, resolveDraft, type Draft, type Shared } from "@/lib/email/campaign";
import { contentSchema } from "@/lib/email/schema";

const shared: Shared = {
  from: "coach@example.test", cc: "assistant@example.test", bcc: "archive@example.test",
  subject: "Practice for {{name}}", body: "Hi {{ firstName }},\n\n{{note}}",
};
const draft: Draft = {
  id: "00000000-0000-4000-8000-000000000001", to: "alex@example.test",
  name: " Alex Jones ", note: "Bring $5.\nMeet in lane 4.", done: true,
};

describe("Private campaign drafts", () => {
  it("personalizes shared text without interpreting notes or filling in missing facts", () => {
    const message = resolveDraft(shared, draft);
    expect(message.subject).toBe("Practice for Alex Jones");
    expect(message.body).toBe("Hi Alex,\n\nBring $5.\nMeet in lane 4.");
    expect(draftIssues(message)).toEqual({});
    const unfilled = resolveDraft(shared, { ...draft, name: "", note: "{{name}}" });
    expect(unfilled.body).toBe("Hi {{ firstName }},\n\n{{name}}");
    expect(Object.keys(draftIssues(unfilled))).toEqual(["subject", "body"]);
  });

  it("distinguishes an override, a cleared copy list, and inherited values", () => {
    const custom = resolveDraft(shared, { ...draft, cc: "", body: "Hi {{name}}" });
    expect(custom.cc).toBe("");
    expect(custom.bcc).toBe(shared.bcc);
    expect(custom.body).toBe("Hi Alex Jones");
    expect(resolveDraft(shared, draft).cc).toBe(shared.cc);
  });

  it("reopens only previously completed drafts whose resolved text changed", () => {
    const other = { ...draft, id: crypto.randomUUID(), subject: "Personal" };
    const before = { name: "Weekend", shared, drafts: [draft, other] };
    const next = { ...before, shared: { ...shared, subject: "New time" } };
    expect(reopenChanged(before, next).drafts.map(row => row.done)).toEqual([false, true]);
    expect(reopenChanged(before, { ...before, name: "Renamed" }).drafts).toEqual(before.drafts);
    expect(reopenChanged(before, { ...before, drafts: [{ ...draft, note: "New lane" }] }).drafts[0].done).toBe(false);
    expect(reopenChanged({ ...before, drafts: [{ ...draft, done: false }] }, before).drafts[0].done).toBe(true);
  });

  it("identifies each unsafe visible and hidden duplicate, including case variants", () => {
    const message = resolveDraft(shared, { ...draft, bcc: "other@example.test; ALEX@example.test" });
    const issues = draftIssues(message);
    expect(issues.to).toMatch(/duplicate/);
    expect(issues.bcc).toBe(issues.to);
    expect(issues.cc).toBeUndefined();
    expect(draftIssues({ ...message, bcc: "", cc: "office@example.test," }).cc).toBeTruthy();
  });

  it("guards incomplete headers and expanded notes in the subject or body", () => {
    const message = resolveDraft({ ...shared, subject: "{{note}}" }, draft);
    expect(draftIssues(message).subject).toMatch(/one line/);
    expect(draftIssues({ ...message, subject: "x".repeat(501) }).subject).toMatch(/Shorten/);
    const huge = resolveDraft({ ...shared, body: "{{note}}".repeat(100) }, { ...draft, note: "x".repeat(10000) });
    expect(huge.body.length).toBeLessThanOrEqual(30000);
    expect(draftIssues(huge).body).toBeTruthy();
    expect(draftIssues({ ...message, from: "", to: "", subject: "", body: " " }))
      .toMatchObject({ from: expect.any(String), to: expect.any(String), subject: expect.any(String), body: expect.any(String) });
  });

  it("catches malformed addresses without rejecting aliases or subdomains", () => {
    expect(isAddress("coach+2@team.example.test")).toBe(true);
    for (const bad of ["a@b.-", "a@b-.test", "a@b.-test", "..a@example.test", "a.@example.test",
      "a@" + "b".repeat(64) + ".test", "a@@example.test", "a@example.test;other@example.test"]) {
      expect(isAddress(bad)).toBe(false);
    }
  });

  it("requires stable unique IDs and rejects extra instructions or header injection", () => {
    const content = { name: "Weekend", shared, drafts: [draft] };
    expect(contentSchema.safeParse(content).success).toBe(true);
    for (const input of [
      { ...content, drafts: [draft, draft] },
      { ...content, drafts: [{ ...draft, send: true }] },
      { ...content, drafts: [{ ...draft, to: "a@example.test\nCc: b@example.test" }] },
      { ...content, shared: { ...shared, scheduledFor: "tomorrow" } },
    ]) expect(contentSchema.safeParse(input).success).toBe(false);
  });
});
