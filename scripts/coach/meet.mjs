#!/usr/bin/env node
import { readFile, writeFile, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validateMeet, validateMeets } from "../../src/lib/coach/validate.ts";

const registry = fileURLToPath(new URL("../../src/lib/coach/meets.json", import.meta.url));
const [command, input, option] = process.argv.slice(2);
try {
  if (!["validate", "add"].includes(command) || (command === "add" && !input) || (option && option !== "--replace")) {
    throw new Error("Usage: node scripts/coach/meet.mjs validate [meet.json] | add meet.json [--replace]");
  }
  const existing = JSON.parse(await readFile(registry, "utf8"));
  validateMeets(existing);
  if (!input) {
    console.log(`Validated ${existing.length} meet tab(s).`);
  } else {
    const meet = JSON.parse(await readFile(input, "utf8"));
    validateMeet(meet);
    if (command === "validate") console.log(`Validated ${meet.name}.`);
    else {
      const found = existing.findIndex(item => item.id === meet.id);
      if (found !== -1 && option !== "--replace") throw new Error(`Meet ${meet.id} already exists. Use --replace for an intentional revision.`);
      if (found === -1) existing.push(meet); else existing[found] = meet;
      validateMeets(existing);
      await writeFile(`${registry}.tmp`, JSON.stringify(existing, null, 2) + "\n", { flag: "wx" });
      await rename(`${registry}.tmp`, registry);
      console.log(`${found === -1 ? "Added" : "Replaced"} ${meet.name}. Review the diff and run Coach tests before deployment.`);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not update the meet registry.");
  process.exitCode = 1;
}
