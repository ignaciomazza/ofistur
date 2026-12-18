/* eslint-disable @typescript-eslint/no-require-imports -- Node loads this CommonJS fixture with --require before Next starts. */
const { Socket } = require("node:net");
const { createRequire } = require("node:module");
/* eslint-enable @typescript-eslint/no-require-imports */

// Both the Next dev CLI and its server load Workflow's watch process.
// Stop their own copy before closing the pipes. Vite uses another esbuild.
if (
  process.argv[2] === "dev" ||
  process.argv[1] === require.resolve("next/dist/server/lib/start-server")
) {
  const builders = createRequire(require.resolve("@workflow/builders"));
  const esbuild = builders.resolve("esbuild");
  process.once("SIGTERM", () => {
    void require.cache[esbuild]?.exports.stop();
  });
}

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const [options] = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof options === "number" ? args[1] : options?.host;
  if (
    typeof host === "string" &&
    !["127.0.0.1", "localhost", "::1"].includes(host)
  ) {
    throw new Error(`El servidor de pruebas solo admite loopback (${host})`);
  }
  return connect.apply(this, args);
};
