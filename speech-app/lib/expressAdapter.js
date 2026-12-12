/**
 * Bridge Web Fetch Request/Response ↔ Express app (Node IncomingMessage style).
 * Required for Grok Build / Vercel-style hosts that only invoke web handlers.
 */

import { Readable, Writable } from "node:stream";
import { readFile } from "node:fs/promises";

/**
 * @param {import("express").Express} app
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export async function dispatchToExpress(app, request) {
  const url = new URL(request.url);
  const pathWithQuery = `${url.pathname}${url.search}`;
  const bodyBuf = Buffer.from(await request.arrayBuffer());

  /** @type {Record<string, string>} */
  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  if (bodyBuf.length > 0 && headers["content-length"] == null) {
    headers["content-length"] = String(bodyBuf.length);
  }
  // Host publish gateway: prefer https for Secure cookies when proto missing.
  if (!headers["x-forwarded-proto"]) {
    headers["x-forwarded-proto"] = url.protocol.replace(":", "") || "https";
  }

  const clientIp = resolveClientIp(headers);

  return new Promise((resolve, reject) => {
    const req = Readable.from(bodyBuf.length ? [bodyBuf] : []);
    req.method = request.method;
    req.url = pathWithQuery;
    req.originalUrl = pathWithQuery;
    req.headers = headers;
    req.httpVersion = "1.1";
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;
    // Prefer real client IP (x-forwarded-for / x-real-ip). Never collapse all
    // traffic to 127.0.0.1 — that breaks per-IP rate limits behind the gateway.
    req.ip = clientIp;
    req.secure = headers["x-forwarded-proto"] === "https";
    req.socket = {
      remoteAddress: clientIp,
      encrypted: req.secure,
    };
    req.connection = req.socket;

    const chunks = [];
    let statusCode = 200;
    const outHeaders = new Headers();
    let settled = false;

    const settle = () => {
      if (settled) return;
      settled = true;
      resolve(
        new Response(Buffer.concat(chunks), {
          status: statusCode,
          headers: outHeaders,
        })
      );
    };

    const res = new Writable({
      autoDestroy: false,
      write(chunk, encoding, callback) {
        collectChunk(chunks, chunk, encoding);
        callback();
      },
      final(callback) {
        settle();
        callback();
      },
    });
    // Express swaps the prototype; retain Writable destruction instead of
    // ServerResponse.destroy(), whose private HTTP state does not exist here.
    res.destroy = res.destroy.bind(res);
    res._destroy = res._destroy.bind(res);
    // Express init replaces this object's prototype with http.ServerResponse.
    // Keep collection on an own write() so streamed bodies still reach the Fetch Response.
    res.write = (chunk, encoding, callback) => {
      let cb = callback;
      let enc = encoding;
      if (typeof encoding === "function") {
        cb = encoding;
        enc = undefined;
      }
      collectChunk(chunks, chunk, enc);
      if (typeof cb === "function") cb();
      return true;
    };

    Object.defineProperty(res, "statusCode", {
      get() {
        return statusCode;
      },
      set(value) {
        statusCode = Number(value) || 200;
      },
      configurable: true,
    });
    res.headersSent = false;

    res.setHeader = (name, value) => {
      const key = String(name);
      if (key.toLowerCase() === "set-cookie") {
        const values = Array.isArray(value) ? value : [value];
        for (const v of values) outHeaders.append("set-cookie", String(v));
        return;
      }
      outHeaders.set(key, Array.isArray(value) ? value.join(", ") : String(value));
    };
    res.getHeader = (name) => {
      const key = String(name).toLowerCase();
      if (key === "set-cookie") {
        return outHeaders.getSetCookie?.() || outHeaders.get("set-cookie");
      }
      return outHeaders.get(name);
    };
    res.removeHeader = (name) => {
      outHeaders.delete(name);
    };
    res.writeHead = (code, maybeHeaders) => {
      statusCode = Number(code) || 200;
      if (maybeHeaders && typeof maybeHeaders === "object") {
        for (const [k, v] of Object.entries(maybeHeaders)) {
          res.setHeader(k, v);
        }
      }
      res.headersSent = true;
      return res;
    };
    res.status = (code) => {
      statusCode = Number(code) || 200;
      return res;
    };
    res.type = (t) => {
      const map = {
        text: "text/plain; charset=utf-8",
        html: "text/html; charset=utf-8",
        json: "application/json; charset=utf-8",
      };
      res.setHeader("Content-Type", map[t] || t);
      return res;
    };
    res.json = (obj) => {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(obj));
      return res;
    };
    res.send = (data) => {
      if (data == null) return res.end();
      if (Buffer.isBuffer(data) || typeof data === "string") return res.end(data);
      if (typeof data === "object") return res.json(data);
      if (typeof data === "number") {
        statusCode = data;
        return res.end();
      }
      return res.end(String(data));
    };
    res.sendFile = (filePath, _options, cb) => {
      const done = typeof _options === "function" ? _options : cb;
      readFile(filePath)
        .then((data) => {
          if (!outHeaders.has("content-type")) {
            res.setHeader("Content-Type", guessMime(filePath));
          }
          res.end(data);
          if (typeof done === "function") done();
        })
        .catch((err) => {
          statusCode = 404;
          res.end("Not found");
          if (typeof done === "function") done(err);
        });
      return res;
    };

    const writableEnd = res.end.bind(res);
    res.end = (chunk, encoding, cb) => {
      let callback = cb;
      let enc = encoding;
      let data = chunk;
      if (typeof chunk === "function") {
        callback = chunk;
        data = undefined;
        enc = undefined;
      } else if (typeof encoding === "function") {
        callback = encoding;
        enc = undefined;
      }
      if (data != null) {
        chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data, enc));
      }
      res.headersSent = true;
      settle();
      if (typeof callback === "function") callback();
      // Also end the writable so pipe() callers complete.
      try {
        writableEnd();
      } catch {
        /* already ended */
      }
      return res;
    };

    try {
      app(req, res, (err) => {
        if (err) {
          if (!settled) {
            settled = true;
            reject(err);
          }
          return;
        }
        if (!settled) settle();
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Client IP for rate limits behind Grok Build / Vercel / proxies.
 * @param {Record<string, string>} headers
 */
export function resolveClientIp(headers) {
  const xff = headers["x-forwarded-for"];
  if (xff) {
    const first = String(xff).split(",")[0].trim();
    if (first) return first;
  }
  const real = headers["x-real-ip"];
  if (real && String(real).trim()) return String(real).trim();
  // Unknown — use a distinct sentinel so many clients are not keyed as one loopback IP.
  return "0.0.0.0";
}

function collectChunk(chunks, chunk, encoding) {
  if (chunk == null || chunk === "") return;
  chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
}

function guessMime(filePath) {
  const lower = String(filePath).toLowerCase();
  if (lower.endsWith(".html")) return "text/html; charset=utf-8";
  if (lower.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (lower.endsWith(".css")) return "text/css; charset=utf-8";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}
