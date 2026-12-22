import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { createServer, request } from "node:http";
import type { IncomingMessage } from "node:http";
import { readFile, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, isAbsolute } from "node:path";
import { z } from "zod";
import { publishEndpoint } from "../system.ts";

type Side = "c4" | "goals";
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const descriptor = z.object({ version: z.literal(1), port: z.number().int().min(1024).max(65535), key: hex });
const host = "127.0.0.1";
const name = (side: Side) => side + "-v1.json";
function directory() {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  if (!isAbsolute(home)) throw Error();
  return join(home, "goal-link");
}
const max = 4 * 1024 * 1024;
// Even if an old port is reused, the new listener gets neither the capability nor the request.
// Bind each reply to this request, the protocol version and the direction.
function encode(key: Buffer, context: string, value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
async function decode(stream: IncomingMessage, key: Buffer, context: string) {
  const bytes: Buffer[] = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    if (size > max) throw Error();
    bytes.push(part);
  }
  const data = Buffer.concat(bytes);
  if (data.length < 29) throw Error();
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(data.subarray(12, 28));
  const raw = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
  return JSON.parse(raw.toString()) as unknown;
}
export async function serve(side: Side, read: (input: unknown) => Promise<unknown>) {
  const key = randomBytes(32);
  const server = createServer(async (req, res) => {
    try {
      if (
        req.method !== "POST" ||
        req.url !== "/v1" ||
        req.headers.origin !== undefined ||
        req.headers["content-type"] !== "application/octet-stream"
      )
        throw Error();
      const packet = z.object({ nonce: hex, input: z.unknown() }).parse(await decode(req, key, "v1/" + side));
      const value = encode(key, "reply/" + packet.nonce, await read(packet.input));
      if (!value || Buffer.byteLength(value) > max) throw Error();
      res.end(value);
    } catch {
      res.writeHead(503).end();
    }
  });
  server.timeout = 15000;
  server.maxConnections = 16;
  server.maxRequestsPerSocket = 1;
  const stop = () => {
    server.close();
    server.closeAllConnections();
  };
  try {
    await new Promise<void>((ok, fail) => {
      server.once("error", fail);
      server.listen(0, host, ok);
    });
    const bound = server.address();
    if (!bound || typeof bound === "string") throw Error();
    await publishEndpoint(directory(), name(side), JSON.stringify({ version: 1, port: bound.port, key: key.toString("hex") }));
    return stop;
  } catch {
    stop();
    throw new Error("Goal connection unavailable.");
  }
}

export async function query(side: Side, input: unknown): Promise<unknown> {
  const dir = directory(),
    file = join(dir, name(side));
  const d = await lstat(dir),
    f = await lstat(file);
  if (
    !d.isDirectory() ||
    !f.isFile() ||
    f.size > 512 ||
    (process.platform !== "win32" && ((d.mode & 0o077) !== 0 || (f.mode & 0o077) !== 0 || d.uid !== process.getuid?.() || f.uid !== d.uid))
  )
    throw Error();
  const info = descriptor.parse(JSON.parse(await readFile(file, "utf8")));
  const nonce = randomBytes(32).toString("hex"),
    key = Buffer.from(info.key, "hex");
  return new Promise((ok, fail) => {
    const req = request(
      { host, port: info.port, path: "/v1", method: "POST", agent: false, headers: { "content-type": "application/octet-stream" } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          fail(new Error());
          return;
        }
        decode(res, key, "reply/" + nonce).then(ok, fail);
      },
    );
    const timeout = setTimeout(() => req.destroy(new Error()), 12500);
    req.on("close", () => clearTimeout(timeout));
    req.on("error", fail);
    req.end(encode(key, "v1/" + side, { nonce, input }));
  });
}

// Peers send an authenticated invalidation, never a command or a goal. A version
// check repairs missed events. Old peers keep their original four-second cadence.
const changed = z.object({ kind: z.literal("changed") }).strict();
export function maintain(
  side: Side,
  enabled: () => Promise<boolean>,
  read: (input: unknown) => Promise<unknown>,
  sync: () => Promise<"legacy" | void>,
) {
  const peer = side === "c4" ? "goals" : "c4";
  let stop: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let notification: ReturnType<typeof setTimeout> | undefined;
  let busy = false,
    again = false,
    closed = false,
    legacy = false;
  function signal() {
    if (!stop || closed || notification || legacy) return;
    notification = setTimeout(() => {
      notification = undefined;
      if (stop && !closed) void query(peer, { kind: "changed" }).catch(() => {});
    }, 60);
    notification.unref();
  }
  function disconnect() {
    clearTimeout(notification);
    notification = undefined;
    if (!stop) return;
    stop();
    stop = undefined;
    if (!legacy) void query(peer, { kind: "changed" }).catch(() => {});
    legacy = false;
  }
  function wake() {
    if (closed) return;
    if (busy) {
      again = true;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => void tick(), 10);
    timer.unref();
  }
  async function tick() {
    if (closed || busy) return;
    busy = true;
    try {
      if (!(await enabled())) {
        disconnect();
        return;
      }
      if (closed) return;
      if (!stop) {
        stop = await serve(side, async (input) => {
          if (closed || !(await enabled())) throw Error();
          if (changed.safeParse(input).success) {
            legacy = false;
            wake();
            return true;
          }
          return read(input);
        });
        if (closed) {
          disconnect();
          return;
        }
        signal();
      }
      legacy = (await sync()) === "legacy";
    } catch {
      // The peer may be absent or restarting.
    } finally {
      busy = false;
      if (!closed) {
        timer = setTimeout(() => void tick(), again ? 10 : legacy ? 4000 : 30000);
        timer.unref();
        again = false;
      }
    }
  }
  void tick();
  return {
    wake,
    signal,
    stop() {
      closed = true;
      clearTimeout(timer);
      disconnect();
    },
  };
}
