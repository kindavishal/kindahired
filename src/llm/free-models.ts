/**
 * The free models kindahired falls back to, in one place so the engines and the hub's admin page
 * use the same ones. No imports: the hub's router loads this without the engine's database.
 */

/** OpenRouter's free models, in order; openrouter/free picks any free model that is up. */
export const OPENROUTER_FREE = "google/gemma-4-31b-it:free,google/gemma-4-26b-a4b-it:free,openrouter/free";

/** Gemini's model with a free tier. */
export const GEMINI_FREE_MODEL = () => process.env.JH_GEMINI_MODEL ?? "gemini-3.5-flash-lite";
