import { spawnSync } from "node:child_process";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import {
  localWebsiteEnvironment,
  assertLocalWebsiteDatabase,
} from "./websites-local.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const env = localWebsiteEnvironment(root, process.env, userInfo().username, {
  isolated: true,
});
assertLocalWebsiteDatabase(env);
// Tests create and remove only their own two agencies. No table resets or real accounts.
const result = spawnSync(
  process.execPath,
  [
    "node_modules/vitest/vitest.mjs",
    "run",
    "tests/websitesIntegration.test.ts",
  ],
  {
    cwd: root,
    env: { ...env, WEBSITES_TEST_DATABASE_URL: env.DATABASE_URL },
    stdio: "inherit",
  },
);
process.exit(result.status ?? 1);
