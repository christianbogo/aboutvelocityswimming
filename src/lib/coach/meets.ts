import definitions from "./meets.json";
import { validateMeets } from "./validate";

const parsed: unknown = definitions;
validateMeets(parsed);
export const coachMeets = parsed;
