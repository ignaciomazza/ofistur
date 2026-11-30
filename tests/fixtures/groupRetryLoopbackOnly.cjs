const { Socket } = require("node:net");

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
