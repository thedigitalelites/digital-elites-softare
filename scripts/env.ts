/**
 * Reads ./.env for the command-line scripts (migrate, seed, worker, restore),
 * the way `next dev` and `next start` already do for the app. Values that are
 * already in the environment win, so Docker Compose and a hosting provider's
 * own settings are never overridden. No file is not an error.
 *
 * Import this before anything that reads process.env.
 */
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
