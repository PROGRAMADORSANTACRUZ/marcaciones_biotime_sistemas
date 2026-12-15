"use strict";

const { guardarUsuario } = require("./usuarios");

const cedula = process.argv[2] || "";
const pin = process.env.NUEVO_PIN || "";
guardarUsuario(cedula, pin).then(() => {
  console.log("PIN configurado. El acceso también requiere que el trabajador esté activo en BioTime.");
}).catch((error) => {
  console.error("No se pudo configurar el usuario:", error.message);
  process.exitCode = 1;
});
