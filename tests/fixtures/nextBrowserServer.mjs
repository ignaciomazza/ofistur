import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";

const resolve = createRequire(import.meta.url).resolve;

export function startBrowserServer({ cwd, port, env, preload = [] }) {
  const modules = [resolve("./groupRetryLoopbackOnly.cjs"), ...preload];
  const server = spawn(
    process.execPath,
    [
      resolve("next/dist/bin/next"),
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd,
      env: {
        ...env,
        // Give the server time to stop its own watcher before Next sends SIGKILL.
        NEXT_EXIT_TIMEOUT_MS: "5000",
        NODE_OPTIONS: modules
          .map((file) => `--require=${JSON.stringify(file)}`)
          .join(" "),
      },
      stdio: ["inherit", "inherit", "pipe"],
    },
  );

  // Next can exit with status 0 even if its esbuild subprocess crashed.
  server.stderr.pipe(process.stderr, { end: false });
  createInterface({ input: server.stderr }).on("line", (line) => {
    if (/^fatal error:|all goroutines are asleep - deadlock!/i.test(line)) {
      process.exitCode = 1;
    }
  });
  const closed = new Promise((done) => {
    server.once("close", (code, signal) => {
      if (code !== 0 || signal) {
        console.error("Next terminó inesperadamente", signal ?? code);
        process.exitCode = 1;
      }
      done();
    });
  });

  // Wait for inherited stderr to drain before finishing the test.
  server.stop = async () => {
    if (
      server.exitCode === null &&
      server.signalCode === null &&
      !server.killed
    ) {
      server.kill("SIGTERM");
    }
    await closed;
  };
  return server;
}
