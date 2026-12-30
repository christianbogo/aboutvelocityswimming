import { z } from "zod";
import { limits, MAX_DRAFTS } from "./campaign";

const text = (max: number) => z.string().max(max).refine((value) => !value.includes("\0"));
const line = (max: number) => text(max).refine((value) => !/[\p{Cc}\u2028\u2029]/u.test(value));

export const campaignName = line(120).refine((name) => Boolean(name.trim()), "Name the campaign.");
export const sharedSchema = z.strictObject({
  from: line(limits.from),
  cc: line(limits.cc),
  bcc: line(limits.bcc),
  subject: line(limits.subject),
  body: text(limits.body),
});
export const personalFields = {
  name: line(limits.name),
  note: text(limits.note),
  to: line(limits.to),
};
export const draftSchema = sharedSchema.partial().extend({
  ...personalFields,
  id: z.uuid(),
  done: z.boolean().optional(),
});
export const contentSchema = z.strictObject({
  name: campaignName,
  shared: sharedSchema,
  drafts: z.array(draftSchema).max(MAX_DRAFTS),
}).refine(({ drafts }) => new Set(drafts.map((draft) => draft.id.toLowerCase())).size === drafts.length,
  "Each draft must have a different ID.");

export const saveSchema = z.strictObject({
  id: z.uuid(),
  revision: z.int().nonnegative().max(2147483646),
  content: contentSchema,
});
export const savedSchema = saveSchema.extend({ updatedAt: z.string() });
export const summariesSchema = z.array(z.object({
  id: z.uuid(), revision: z.int().positive(), updatedAt: z.string(), name: campaignName, count: z.int().nonnegative(),
}));
export const connectionSchema = z.object({ expiresAt: z.string().nullable() });
