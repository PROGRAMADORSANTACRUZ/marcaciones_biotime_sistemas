"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const scrypt = promisify(crypto.scrypt);
const usersPath = process.env.USUARIOS_FILE || path.join(__dirname, "usuarios.local.json");

function pinValido(pin) {
  return typeof pin === "string" && /^\d{4,12}$/.test(pin) &&
    (process.env.NODE_ENV !== "production" || pin.length >= 8);
}

async function leerUsuarios() {
  try {
    const usuarios = JSON.parse(await fs.readFile(usersPath, "utf8"));
    if (!Array.isArray(usuarios)) throw new Error("Formato de usuarios inválido.");
    return usuarios;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function verificarPin(cedula, pin) {
  const usuarios = await leerUsuarios();
  const usuario = usuarios.find((item) => item.cedula === cedula);
  if (!usuario || !/^[a-f0-9]{32}$/.test(usuario.salt) ||
      !/^[a-f0-9]{128}$/.test(usuario.hash)) return false;
  const hash = await scrypt(pin, Buffer.from(usuario.salt, "hex"), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(usuario.hash, "hex"));
}

async function guardarUsuario(cedula, pin) {
  if (!/^\d{1,20}$/.test(cedula) || !pinValido(pin)) {
    const minimo = process.env.NODE_ENV === "production" ? 8 : 4;
    throw new Error(`La cédula debe ser numérica y el PIN debe tener entre ${minimo} y 12 dígitos.`);
  }
  const usuarios = await leerUsuarios();
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pin, salt, 64);
  const actualizados = usuarios.filter((item) => item.cedula !== cedula);
  actualizados.push({ cedula, salt: salt.toString("hex"), hash: hash.toString("hex") });
  await fs.writeFile(usersPath, JSON.stringify(actualizados, null, 2) + "\n", { mode: 0o600 });
}

module.exports = { verificarPin, guardarUsuario, pinValido };
