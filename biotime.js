"use strict";

const fs = require("node:fs/promises");

async function configuracion() {
  const url = new URL(process.env.BIOTIME_API_URL || "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("BIOTIME_API_URL debe ser una URL HTTPS válida.");
  }
  const token = (process.env.BIOTIME_API_TOKEN ||
    (process.env.BIOTIME_API_TOKEN_FILE && await fs.readFile(process.env.BIOTIME_API_TOKEN_FILE, "utf8")) || "").trim();
  if (!token || /\s/.test(token)) throw new Error("Token de BioTime no configurado o inválido.");
  return { base: url.toString().replace(/\/+$/, ""), token };
}

async function solicitar(ruta, datos) {
  const { base, token } = await configuracion();
  const response = await fetch(`${base}${ruta}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(datos),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  let cuerpo;
  try {
    cuerpo = await response.json();
  } catch {
    throw new Error("Respuesta inválida de la API de BioTime.");
  }
  if (!cuerpo || typeof cuerpo !== "object" || Array.isArray(cuerpo)) {
    throw new Error("Respuesta inválida de la API de BioTime.");
  }
  return { status: response.status, cuerpo };
}

async function buscarEmpleado(cedula) {
  const { status, cuerpo } = await solicitar("/empleados/validar", { cedula });
  if (status !== 200 || !Object.hasOwn(cuerpo, "empleado")) {
    throw new Error("No se pudo validar el empleado en BioTime.");
  }
  const empleado = cuerpo.empleado;
  if (empleado === null) return null;
  if (!empleado || typeof empleado !== "object" || empleado.codigo !== cedula ||
      typeof empleado.nombre !== "string" || !empleado.nombre.trim()) {
    throw new Error("Respuesta de empleado inválida de BioTime.");
  }
  return empleado;
}

async function registrarMarcacion(empleado, tipo, hora) {
  const prueba = process.env.MODO_PRUEBA === "1";
  const datos = { cedula: empleado.codigo, tipo, hora };
  if (prueba) datos.prueba = true;
  const { status, cuerpo } = await solicitar("/marcaciones", datos);
  const estados = { registrada: 201, simulada: 200, futura: 400, empleado: 403, duplicada: 409 };
  if (!Object.hasOwn(estados, cuerpo.resultado) || estados[cuerpo.resultado] !== status) {
    throw new Error("Respuesta de marcación inesperada de BioTime.");
  }
  if (prueba && cuerpo.resultado === "registrada") {
    throw new Error("BioTime confirmó una marcación real en modo de prueba.");
  }
  return cuerpo;
}

module.exports = { buscarEmpleado, registrarMarcacion };
