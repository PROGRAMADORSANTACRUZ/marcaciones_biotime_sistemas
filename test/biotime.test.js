"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { buscarEmpleado, registrarMarcacion } = require("../biotime");

test("consulta la API HTTPS y valida las respuestas sin acceder a SQL", async (t) => {
  const originalFetch = global.fetch;
  const names = ["BIOTIME_API_URL", "BIOTIME_API_TOKEN", "BIOTIME_API_TOKEN_FILE", "MODO_PRUEBA"];
  const originalEnv = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "biotime-token-"));
  const tokenFile = path.join(dir, "token");
  t.after(async () => {
    global.fetch = originalFetch;
    for (const name of names) {
      if (originalEnv[name] === undefined) delete process.env[name];
      else process.env[name] = originalEnv[name];
    }
    await fs.unlink(tokenFile);
    await fs.rmdir(dir);
  });
  await fs.writeFile(tokenFile, "token-de-archivo\n");
  process.env.BIOTIME_API_URL = "https://example.test/biotime/";
  process.env.BIOTIME_API_TOKEN = "token-de-entorno";
  process.env.BIOTIME_API_TOKEN_FILE = tokenFile;
  delete process.env.MODO_PRUEBA;
  let response = { status: 200, body: { empleado: { id: 1, codigo: "123", nombre: "Persona" } } };
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(response.body), { status: response.status });
  };

  const employee = await buscarEmpleado("123");
  assert.equal(employee.codigo, "123");
  assert.equal(calls[0].url, "https://example.test/biotime/empleados/validar");
  assert.equal(calls[0].options.headers.Authorization, "Bearer token-de-entorno");
  assert.equal(calls[0].options.redirect, "error");
  assert.deepEqual(JSON.parse(calls[0].options.body), { cedula: "123" });
  response = { status: 200, body: { empleado: null } };
  assert.equal(await buscarEmpleado("123"), null);
  response = { status: 200, body: { empleado: { codigo: "456", nombre: "Persona" } } };
  await assert.rejects(buscarEmpleado("123"), /empleado inválida/);

  delete process.env.BIOTIME_API_TOKEN;
  for (const [resultado, status] of Object.entries({ registrada: 201, simulada: 200, futura: 400, empleado: 403, duplicada: 409 })) {
    response = { status, body: { resultado, fecha: "2026-01-01 08:00:00", id: 1 } };
    assert.equal((await registrarMarcacion(employee, "entrada", "08:00")).resultado, resultado);
  }
  assert.equal(calls.at(-1).options.headers.Authorization, "Bearer token-de-archivo");
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { cedula: "123", tipo: "entrada", hora: "08:00" });
  process.env.MODO_PRUEBA = "1";
  response = { status: 200, body: { resultado: "simulada", fecha: "2026-01-01 08:00:00" } };
  assert.equal((await registrarMarcacion(employee, "entrada", "08:00")).resultado, "simulada");
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { cedula: "123", tipo: "entrada", hora: "08:00", prueba: true });
  response = { status: 201, body: { resultado: "registrada", id: 1, fecha: "2026-01-01 08:00:00" } };
  await assert.rejects(registrarMarcacion(employee, "entrada", "08:00"), /real en modo de prueba/);
  response = { status: 403, body: { resultado: "simulada" } };
  await assert.rejects(registrarMarcacion(employee, "entrada", "08:00"), /inesperada/);
  response = { status: 401, body: { detail: "No autorizado" } };
  await assert.rejects(buscarEmpleado("123"), /validar el empleado/);
  process.env.BIOTIME_API_URL = "http://example.test/biotime";
  await assert.rejects(buscarEmpleado("123"), /HTTPS/);
});
