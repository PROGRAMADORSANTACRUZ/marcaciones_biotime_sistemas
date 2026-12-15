"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const sql = require("mssql");

async function conectar() {
  const configPath = process.env.BIOTIME_CONFIG ||
    path.resolve(__dirname, "..", "..", "suite-santacruz", "SIGNOM", "secrets.ini");
  const text = await fs.readFile(configPath, "utf8");
  const config = {};
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^\s*\[([^\]]+)\]/);
    if (header) section = header[1];
    else if (section === "source_db") {
      const entry = line.match(/^\s*([^#;=]+?)\s*=\s*(.*?)\s*$/);
      if (entry) config[entry[1].trim()] = entry[2];
    }
  }
  if (!config.host || !config.database || !config.sql_user || !config.sql_password ||
      (config.auth && config.auth !== "sql")) {
    throw new Error("Configuración SQL de BioTime incompleta o no compatible.");
  }
  const port = Number(config.port || 1433);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Puerto SQL inválido.");
  const pool = new sql.ConnectionPool({
    server: process.env.BIOTIME_HOST || config.host,
    port,
    database: config.database,
    user: config.sql_user,
    password: config.sql_password,
    connectionTimeout: 5000,
    requestTimeout: 5000,
    options: { encrypt: true, trustServerCertificate: true },
  });
  await pool.connect();
  return pool;
}

async function buscarEmpleado(cedula) {
  const pool = await conectar();
  try {
    const result = await pool.request().input("codigo", sql.NVarChar(20), cedula).query(`
      SELECT id, emp_code, first_name, last_name, emp_status
      FROM dbo.personnel_employee
      WHERE LTRIM(RTRIM(emp_code)) = @codigo
    `);
    if (result.recordset.length !== 1 || Number(result.recordset[0].emp_status) !== 1) return null;
    const empleado = result.recordset[0];
    return {
      id: empleado.id,
      codigo: empleado.emp_code.trim(),
      nombre: [empleado.first_name, empleado.last_name].filter(Boolean).join(" ").trim(),
    };
  } finally {
    await pool.close();
  }
}

async function registrarMarcacion(empleado, tipo, hora, { prueba = false } = {}) {
  if (typeof hora !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
    throw new Error("Hora de marcación inválida.");
  }
  const [horas, minutos] = hora.split(":").map(Number);
  const pool = await conectar();
  try {
    const result = await pool.request()
      .input("id", sql.Int, empleado.id)
      .input("codigo", sql.NVarChar(20), empleado.codigo)
      .input("estado", sql.NVarChar(5), tipo === "entrada" ? "0" : "1")
      .input("minutos", sql.Int, horas * 60 + minutos)
      .input("prueba", sql.Bit, prueba)
      .query(`
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;
        DECLARE @lock_result int, @ahora datetime = DATEADD(hour, -5, GETUTCDATE());
        DECLARE @marca datetime = DATEADD(minute, @minutos, CONVERT(datetime, CONVERT(date, @ahora)));
        DECLARE @recurso nvarchar(255) = N'marcaciones-web:' + @codigo;
        EXEC @lock_result = sys.sp_getapplock
          @Resource = @recurso, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000;
        IF @lock_result < 0
          THROW 51000, 'No se pudo bloquear la marcacion.', 1;
        IF @marca > @ahora
        BEGIN
          ROLLBACK TRANSACTION;
          SELECT 'futura' AS resultado;
          RETURN;
        END;
        IF (SELECT COUNT(*) FROM dbo.personnel_employee WITH (UPDLOCK, HOLDLOCK)
            WHERE LTRIM(RTRIM(emp_code)) = @codigo) <> 1
           OR NOT EXISTS (SELECT 1 FROM dbo.personnel_employee
                          WHERE id = @id AND LTRIM(RTRIM(emp_code)) = @codigo AND emp_status = 1)
        BEGIN
          ROLLBACK TRANSACTION;
          SELECT 'empleado' AS resultado;
          RETURN;
        END;
        IF EXISTS (SELECT 1 FROM dbo.iclock_transaction
                   WHERE emp_code = @codigo
                     AND punch_time BETWEEN DATEADD(minute, -2, @marca) AND DATEADD(minute, 2, @marca))
        BEGIN
          ROLLBACK TRANSACTION;
          SELECT 'duplicada' AS resultado;
          RETURN;
        END;
        INSERT INTO dbo.iclock_transaction
          (emp_code, emp_id, punch_time, punch_state, verify_type, terminal_alias, upload_time)
        VALUES (@codigo, @id, @marca, @estado, 0, N'WEB SISTEMAS', @ahora);
        DECLARE @marcacion_id int = SCOPE_IDENTITY();
        IF @prueba = 1 ROLLBACK TRANSACTION;
        ELSE COMMIT TRANSACTION;
        SELECT CASE WHEN @prueba = 1 THEN 'simulada' ELSE 'registrada' END AS resultado, @marcacion_id AS id,
               CONVERT(varchar(19), @marca, 120) AS fecha;
      `);
    return result.recordset[0];
  } finally {
    await pool.close();
  }
}

module.exports = { buscarEmpleado, registrarMarcacion };
