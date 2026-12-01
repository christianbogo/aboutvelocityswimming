import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve as resolvePath } from "node:path";
import { resolve as sharedResolve } from "../workshare/typescript-loader.mjs";
export { load } from "../workshare/typescript-loader.mjs";

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const root = fileURLToPath(new URL("../../src/", import.meta.url));
    return nextResolve(pathToFileURL(resolvePath(root, specifier.slice(2)) + ".ts").href, context);
  }
  return sharedResolve(specifier, context, nextResolve);
}
