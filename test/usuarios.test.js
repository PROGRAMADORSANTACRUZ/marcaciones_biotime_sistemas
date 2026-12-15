"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("usa la ruta configurada para crear y verificar usuarios", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "acceso-usuarios-"));
  const usersFile = path.join(dir, "usuarios.json");
  t.after(async () => {
    try { await fs.unlink(usersFile); } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await fs.rmdir(dir);
  });
  const script = `
    const { guardarUsuario, verificarPin } = require('./usuarios');
    (async () => {
      await guardarUsuario('123', '0000');
      if (!await verificarPin('123', '0000') || await verificarPin('123', '1111')) {
        process.exitCode = 1;
      }
    })().catch((error) => { console.error(error); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, NODE_ENV: "test", USUARIOS_FILE: usersFile },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const users = JSON.parse(await fs.readFile(usersFile, "utf8"));
  assert.equal(users.length, 1);
  assert.equal(users[0].cedula, "123");
  assert.equal(Object.hasOwn(users[0], "pin"), false);
});

test("en producción rechaza el PIN corto de prueba", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "acceso-produccion-"));
  const usersFile = path.join(dir, "usuarios.json");
  t.after(async () => {
    try { await fs.unlink(usersFile); } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await fs.rmdir(dir);
  });
  const script = `
    const { guardarUsuario, verificarPin, pinValido } = require('./usuarios');
    (async () => {
      if (pinValido('0000') || !pinValido('12345678')) throw new Error('PIN inválido');
      try { await guardarUsuario('123', '0000'); throw new Error('Aceptó PIN corto'); }
      catch (error) { if (error.message === 'Aceptó PIN corto') throw error; }
      await guardarUsuario('123', '12345678');
      if (!await verificarPin('123', '12345678')) throw new Error('PIN no verificado');
    })().catch((error) => { console.error(error); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, NODE_ENV: "production", MODO_PRUEBA: "", USUARIOS_FILE: usersFile },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const prueba = spawnSync(process.execPath, ["-e", `
    const { guardarUsuario, verificarPin, pinValido } = require('./usuarios');
    (async () => {
      if (!pinValido('0000') || pinValido('12345')) throw new Error('PIN de prueba inválido');
      await guardarUsuario('123', '0000');
      if (!await verificarPin('123', '0000')) throw new Error('PIN no verificado');
    })().catch((error) => { console.error(error); process.exitCode = 1; });
  `], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, NODE_ENV: "production", MODO_PRUEBA: "1", USUARIOS_FILE: usersFile },
    encoding: "utf8",
  });
  assert.equal(prueba.status, 0, prueba.stderr);
});
