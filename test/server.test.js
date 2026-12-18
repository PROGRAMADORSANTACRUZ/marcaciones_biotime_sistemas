"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../server");

test("login valida al trabajador y registra solo para el usuario autenticado", async (t) => {
  let employee = { id: 1, codigo: "123", nombre: "Persona de prueba" };
  let consultas = 0;
  const guardadas = [];
  const server = createServer({
    comprobarPin: async (cedula, pin) => cedula === "123" && pin === "0000",
    consultarEmpleado: async () => { consultas++; return employee; },
    guardarMarcacion: async (trabajador, tipo, hora) => {
      guardadas.push({ trabajador, tipo, hora });
      return { resultado: "registrada", id: 99, fecha: "2026-01-01 08:00:00" };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, data, cookie) => fetch(`${base}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(data),
  });

  assert.equal((await post("/api/marcaciones", { tipo: "entrada" })).status, 401);
  assert.equal((await post("/api/login", { cedula: "123", pin: "1111" })).status, 401);
  assert.equal(consultas, 0);
  employee = null;
  assert.equal((await post("/api/login", { cedula: "123", pin: "0000" })).status, 401);
  employee = { id: 1, codigo: "otra", nombre: "Otra persona" };
  assert.equal((await post("/api/login", { cedula: "123", pin: "0000" })).status, 401);
  employee = { id: 1, codigo: "123", nombre: "Persona de prueba" };
  const login = await post("/api/login", { cedula: "123", pin: "0000" });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).empleado.nombre, "Persona de prueba");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.match(login.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  assert.equal((await fetch(`${base}/api/sesion`, { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await post("/api/marcaciones", { tipo: "otro" }, cookie)).status, 400);
  for (const hora of [undefined, "24:00", "12:60", "9:00", "09:00:00", 900]) {
    assert.equal((await post("/api/marcaciones", { tipo: "entrada", hora }, cookie)).status, 400);
  }
  const punch = await post("/api/marcaciones", { tipo: "entrada", hora: "08:00", codigo: "otra" }, cookie);
  assert.equal(punch.status, 201);
  assert.equal((await punch.json()).id, 99);
  assert.deepEqual(guardadas, [{ trabajador: employee, tipo: "entrada", hora: "08:00" }]);
  assert.equal((await post("/api/logout", {}, cookie)).status, 200);
  assert.equal((await fetch(`${base}/api/sesion`, { headers: { Cookie: cookie } })).status, 401);

  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Iniciar sesión/i);
  assert.equal((await fetch(`${base}/server.js`)).status, 404);
});

test("rechaza marcación duplicada y no confirma cuando falla la escritura", async (t) => {
  let resultado = "duplicada";
  const server = createServer({
    comprobarPin: async () => true,
    consultarEmpleado: async () => ({ id: 1, codigo: "123", nombre: "Persona" }),
    guardarMarcacion: async () => {
      if (resultado === "error") throw new Error("Conexión perdida");
      return { resultado, fecha: "2026-01-01 08:00:00" };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cedula: "123", pin: "0000" }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const punch = () => fetch(`${base}/api/marcaciones`, {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ tipo: "salida", hora: "08:00" }),
  });
  resultado = "simulada";
  const simulated = await punch();
  assert.equal(simulated.status, 200);
  assert.equal((await simulated.json()).mensaje, "Prueba: marcación validada, no se guardó en BioTime.");
  resultado = "duplicada";
  assert.equal((await punch()).status, 409);
  resultado = "futura";
  assert.equal((await punch()).status, 400);
  resultado = "error";
  const failed = await punch();
  assert.equal(failed.status, 503);
  assert.match((await failed.json()).error, /Revisa BioTime/);
  resultado = "empleado";
  assert.equal((await punch()).status, 401);
  assert.equal((await punch()).status, 401);
});

test("fallas de BioTime no permiten acceder y los intentos fallidos se limitan", async (t) => {
  const server = createServer({
    comprobarPin: async (cedula, pin) => pin === "0000",
    consultarEmpleado: async () => { throw new Error("Conexión no disponible"); },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = (pin) => fetch(`${base}/api/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cedula: "123", pin }),
  });
  assert.equal((await login("0000")).status, 503);
  for (let i = 0; i < 4; i++) assert.equal((await login("1111")).status, 401);
  assert.equal((await login("0000")).status, 429);
});

test("solo acepta encabezados HTTPS de un proxy habilitado", async (t) => {
  const dependencies = {
    comprobarPin: async () => true,
    consultarEmpleado: async () => ({ id: 1, codigo: "123", nombre: "Persona" }),
  };
  const untrusted = createServer({ ...dependencies, trustHttpsProxy: false });
  const trusted = createServer({ ...dependencies, trustHttpsProxy: true });
  await Promise.all([untrusted, trusted].map((server) =>
    new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  t.after(() => Promise.all([untrusted, trusted].map((server) =>
    new Promise((resolve) => server.close(resolve)))));

  const post = (server, proto) => fetch(`http://127.0.0.1:${server.address().port}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-Proto": proto },
    body: JSON.stringify({ cedula: "123", pin: "0000" }),
  });
  assert.equal((await post(untrusted, "https")).status, 403);
  assert.equal((await post(trusted, "http")).status, 403);
  const response = await post(trusted, "https");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /; Secure/);
  const insecureSession = await fetch(`http://127.0.0.1:${trusted.address().port}/api/sesion`, {
    headers: { "X-Forwarded-Proto": "http", Cookie: response.headers.get("set-cookie").split(";")[0] },
  });
  assert.equal(insecureSession.status, 403);
  assert.throws(() => createServer({ trustedProxyAddresses: "not-an-ip" }), /IP válidas/);
});

test("reconoce los cambios de IP del proxy por DNS y rechaza otros orígenes", async (t) => {
  let addresses = ["10.0.0.2"];
  let remote = "10.0.0.2";
  let failDns = false;
  const server = createServer({
    trustHttpsProxy: true,
    trustedProxyAddresses: "",
    trustedProxyHostname: "tasks.traefik",
    resolveProxyAddresses: async (name) => {
      assert.equal(name, "tasks.traefik");
      if (failDns) throw new Error("DNS no disponible");
      return addresses;
    },
  });
  server.on("connection", (socket) => {
    Object.defineProperty(socket, "remoteAddress", { value: remote });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const session = (proto = "https") => fetch(`http://127.0.0.1:${server.address().port}/api/sesion`, {
    headers: { "X-Forwarded-Proto": proto, Connection: "close" },
  });

  assert.equal((await session()).status, 401);
  addresses = ["10.0.0.3"];
  assert.equal((await session()).status, 403);
  remote = "10.0.0.3";
  assert.equal((await session()).status, 401);
  assert.equal((await session("http")).status, 403);
  failDns = true;
  assert.equal((await session()).status, 503);
  assert.throws(() => createServer({ trustedProxyHostname: "not a host" }), /nombre DNS válido/);
});
