"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const net = require("node:net");
const dns = require("node:dns").promises;
const { buscarEmpleado, registrarMarcacion } = require("./biotime");
const { verificarPin, pinValido } = require("./usuarios");

const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
};
const SESSION_MS = 8 * 60 * 60 * 1000;
const LIMIT_MS = 15 * 60 * 1000;

function json(res, status, data, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(data));
}

async function readJson(req, res) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body, "utf8") > 4096) {
      json(res, 413, { error: "La solicitud es demasiado grande." });
      return null;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    json(res, 400, { error: "La solicitud no tiene un formato válido." });
    return null;
  }
}

function createServer({ consultarEmpleado = buscarEmpleado, comprobarPin = verificarPin,
  guardarMarcacion = registrarMarcacion, trustHttpsProxy = process.env.TRUST_HTTPS_PROXY === "1",
  trustedProxyAddresses = process.env.TRUST_PROXY_ADDRESSES || "",
  trustedProxyHostname = process.env.TRUST_PROXY_HOSTNAME || "",
  resolveProxyAddresses = dns.resolve4 } = {}) {
  const sessions = new Map();
  const attempts = new Map();
  const proxyAddresses = trustedProxyAddresses.split(",").map((address) => address.trim()).filter(Boolean);
  if (proxyAddresses.some((address) => !net.isIP(address))) {
    throw new Error("TRUST_PROXY_ADDRESSES debe contener direcciones IP válidas.");
  }
  if (trustedProxyHostname && !/^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(trustedProxyHostname)) {
    throw new Error("TRUST_PROXY_HOSTNAME debe ser un nombre DNS válido.");
  }

  function getSession(req) {
    const match = (req.headers.cookie || "").match(/(?:^|;\s*)sesion=([a-f0-9]{64})(?:;|$)/);
    const session = match && sessions.get(match[1]);
    if (!session) return null;
    if (session.expires <= Date.now()) {
      sessions.delete(match[1]);
      return null;
    }
    return { token: match[1], empleado: session.empleado };
  }

  return http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'");
    const url = new URL(req.url, "http://localhost");
    const remote = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    const isLocal = ["127.0.0.1", "::1"].includes(remote);
    const forwarded = Boolean(req.headers["x-forwarded-proto"] || req.headers["x-forwarded-for"]);
    try {
      const sensitive = ["/api/login", "/api/sesion", "/api/logout", "/api/marcaciones"].includes(url.pathname);
      let secureProxy = false;
      if (sensitive && trustHttpsProxy && req.headers["x-forwarded-proto"] === "https") {
        secureProxy = isLocal || proxyAddresses.includes(remote);
        if (!secureProxy && trustedProxyHostname) {
          secureProxy = (await resolveProxyAddresses(trustedProxyHostname)).includes(remote);
        }
      }
      const secure = Boolean(req.socket.encrypted || secureProxy);
      if (sensitive && !secure && !(isLocal && !forwarded)) {
        return json(res, 403, { error: "Se requiere una conexión HTTPS segura." });
      }
      if (req.method === "GET" && url.pathname === "/api/estado") {
        return json(res, 200, { horaServidor: new Date().toISOString() });
      }

      if (req.method === "POST" && url.pathname === "/api/login") {
        const now = Date.now();
        for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
        const attempt = attempts.get(remote);
        if (attempt && attempt.count >= 5) {
          return json(res, 429, { error: "Demasiados intentos. Espera 15 minutos." });
        }
        if (!(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
          return json(res, 415, { error: "La solicitud debe enviarse como JSON." });
        }
        const data = await readJson(req, res);
        if (res.writableEnded) return;
        if (!data || typeof data.cedula !== "string" || !/^\d{1,20}$/.test(data.cedula) ||
            !pinValido(data.pin)) {
          return json(res, 400, { error: "Ingresa una cédula y un PIN válidos." });
        }
        attempts.set(remote, { count: (attempt?.count || 0) + 1, until: attempt?.until || now + LIMIT_MS });
        if (!await comprobarPin(data.cedula, data.pin)) {
          return json(res, 401, { error: "Cédula o PIN incorrectos, o trabajador no habilitado." });
        }
        const empleado = await consultarEmpleado(data.cedula);
        if (!empleado || empleado.codigo !== data.cedula || !empleado.nombre) {
          return json(res, 401, { error: "Cédula o PIN incorrectos, o trabajador no habilitado." });
        }
        attempts.delete(remote);
        for (const [token, session] of sessions) if (session.expires <= now) sessions.delete(token);
        const existing = getSession(req);
        if (existing) sessions.delete(existing.token);
        const token = crypto.randomBytes(32).toString("hex");
        sessions.set(token, { empleado, expires: now + SESSION_MS });
        const secureCookie = secure ? "; Secure" : "";
        return json(res, 200, { empleado: { nombre: empleado.nombre, codigo: empleado.codigo } }, {
          "Set-Cookie": `sesion=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secureCookie}`,
        });
      }

      if (req.method === "GET" && url.pathname === "/api/sesion") {
        const session = getSession(req);
        if (!session) return json(res, 401, { error: "Inicia sesión para continuar." });
        return json(res, 200, { empleado: { nombre: session.empleado.nombre, codigo: session.empleado.codigo } });
      }

      if (req.method === "POST" && url.pathname === "/api/logout") {
        const session = getSession(req);
        if (session) sessions.delete(session.token);
        return json(res, 200, { mensaje: "Sesión cerrada." }, {
          "Set-Cookie": "sesion=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
        });
      }

      if (req.method === "POST" && url.pathname === "/api/marcaciones") {
        const session = getSession(req);
        if (!session) return json(res, 401, { error: "Inicia sesión para continuar." });
        if (!(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
          return json(res, 415, { error: "La solicitud debe enviarse como JSON." });
        }
        const data = await readJson(req, res);
        if (res.writableEnded) return;
        if (!data || !["entrada", "salida"].includes(data.tipo)) {
          return json(res, 400, { error: "Selecciona entrada o salida." });
        }
        if (typeof data.hora !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.hora)) {
          return json(res, 400, { error: "Ingresa una hora válida en formato HH:MM." });
        }
        try {
          const result = await guardarMarcacion(session.empleado, data.tipo, data.hora);
          if (result.resultado === "empleado") {
            sessions.delete(session.token);
            return json(res, 401, { error: "Tu usuario ya no está activo en BioTime. Ingresa nuevamente." });
          }
          if (result.resultado === "duplicada") {
            return json(res, 409, { error: "Ya tienes una marcación a dos minutos o menos de esa hora." });
          }
          if (result.resultado === "futura") {
            return json(res, 400, { error: "La hora no puede ser futura." });
          }
          if (result.resultado === "simulada" && result.fecha) {
            return json(res, 200, { mensaje: "Prueba: marcación validada, no se guardó en BioTime.", fecha: result.fecha });
          }
          if (result.resultado !== "registrada" || !result.id || !result.fecha) {
            throw new Error("Respuesta de registro inesperada.");
          }
          return json(res, 201, { mensaje: "Marcación registrada.", fecha: result.fecha, id: result.id });
        } catch (error) {
          console.error("No se pudo confirmar la marcación:", error.message);
          return json(res, 503, { error: "No se pudo confirmar el registro. Revisa BioTime antes de volver a intentarlo." });
        }
      }

      if (req.method === "GET" && files[url.pathname]) {
        const [filename, contentType] = files[url.pathname];
        const content = await fs.readFile(path.join(__dirname, "public", filename));
        res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-cache" });
        return res.end(content);
      }
      return json(res, 404, { error: "Recurso no encontrado." });
    } catch (error) {
      console.error("Error en el servidor:", error.message);
      if (!res.headersSent) return json(res, 503, { error: "No se pudo consultar BioTime o procesar la solicitud. Intenta nuevamente." });
      res.destroy();
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  createServer().listen(port, host, () => {
    console.log(`Interfaz disponible en http://${host}:${port}`);
    console.log("Las marcaciones se envían a la API de BioTime.");
  });
}

module.exports = { createServer };
