"use strict";

const time = document.querySelector("#time");
const date = document.querySelector("#date");
const form = document.querySelector("#punch-form");
const message = document.querySelector("#message");
const submit = document.querySelector("#submit");
const loginForm = document.querySelector("#login-form");
const loginMessage = document.querySelector("#login-message");
const loginSubmit = document.querySelector("#login-submit");
let serverOffset = 0;
let timeEdited = false;
let clockDate = "";
const hourInput = document.querySelector("#hora");

function currentTime(now = new Date(Date.now() + serverOffset)) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
}

function resetTime() {
  const now = new Date(Date.now() + serverOffset);
  updateTimeLimit(now);
  hourInput.value = currentTime(now);
  timeEdited = false;
}

function updateTimeLimit(now) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const current = currentTime(now);
  const changedDay = clockDate && today !== clockDate;
  hourInput.max = current;
  if (changedDay) {
    if (!document.querySelector("#punch-section").hidden) {
      form.querySelectorAll('input[name="tipo"]').forEach((input) => { input.checked = false; });
      message.classList.remove("success");
      message.textContent = "Cambió la fecha. Revisa la hora antes de marcar.";
    }
    timeEdited = false;
  }
  if (!timeEdited) hourInput.value = current;
  clockDate = today;
}

hourInput.addEventListener("input", () => { timeEdited = true; });
hourInput.addEventListener("change", () => { timeEdited = true; });

function updateClock() {
  const now = new Date(Date.now() + serverOffset);
  updateTimeLimit(now);
  const parts = new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: true,
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  time.replaceChildren(document.createTextNode(`${get("hour")}:${get("minute")}`));
  const period = document.createElement("span");
  period.textContent = ` ${get("dayPeriod").toUpperCase()}`;
  time.append(period);
  date.textContent = new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota", weekday: "long", day: "numeric", month: "long", year: "numeric",
  }).format(now);
}

function showSession(empleado) {
  const loggedIn = Boolean(empleado);
  document.querySelector("#login-section").hidden = loggedIn;
  document.querySelector("#punch-section").hidden = !loggedIn;
  document.querySelector("#logout").hidden = !loggedIn;
  document.querySelector("#employee-name").textContent = loggedIn ? empleado.nombre : "";
  document.querySelector("#employee-code").textContent = loggedIn ? `Código: ${empleado.codigo}` : "";
  message.textContent = "";
  message.classList.remove("success");
  form.reset();
  if (loggedIn) resetTime();
}

async function checkStatus() {
  try {
    const response = await fetch("/api/estado", { cache: "no-store" });
    if (!response.ok) throw new Error("No disponible");
    const status = await response.json();
    const serverTime = Date.parse(status.horaServidor);
    if (!Number.isFinite(serverTime)) throw new Error("Estado inválido");
    serverOffset = serverTime - Date.now();
    updateClock();
    if (!document.querySelector("#punch-section").hidden && !timeEdited) resetTime();
  } catch {
    loginMessage.textContent = "No se pudo consultar la hora del servidor.";
  }
}

async function restoreSession() {
  try {
    const response = await fetch("/api/sesion", { cache: "no-store" });
    if (response.status === 401) return;
    if (!response.ok) throw new Error("No disponible");
    const result = await response.json();
    showSession(result.empleado);
  } catch {
    loginMessage.textContent = "No se pudo consultar la sesión. Intenta nuevamente.";
  }
}

updateClock();
setInterval(updateClock, 1000);
checkStatus();
restoreSession();

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginMessage.textContent = "";
  const data = new FormData(loginForm);
  loginSubmit.disabled = true;
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cedula: String(data.get("cedula")).trim(), pin: data.get("pin") }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "No se pudo iniciar sesión.");
    loginForm.reset();
    showSession(result.empleado);
  } catch (error) {
    loginMessage.textContent = error instanceof TypeError
      ? "No se pudo conectar al servidor. Intenta nuevamente."
      : error.message;
    document.querySelector("#pin").value = "";
  } finally {
    loginSubmit.disabled = false;
  }
});

document.querySelector("#logout").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (!response.ok) throw new Error("No se pudo cerrar la sesión.");
    showSession(null);
  } catch {
    message.textContent = "No se pudo cerrar la sesión. Intenta nuevamente.";
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  message.textContent = "";
  message.classList.remove("success");
  const data = new FormData(form);
  submit.disabled = true;
  try {
    const response = await fetch("/api/marcaciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tipo: data.get("tipo"), hora: data.get("hora") }),
    });
    const result = await response.json();
    if (response.status === 401) {
      showSession(null);
      throw new Error("Tu sesión terminó. Ingresa nuevamente.");
    }
    if (!response.ok) throw new Error(result.error || "No se pudo registrar la marcación.");
    message.textContent = `${result.mensaje} ${result.fecha}`;
    message.classList.add("success");
    form.reset();
    resetTime();
  } catch (error) {
    const target = document.querySelector("#login-section").hidden ? message : loginMessage;
    target.textContent = error instanceof TypeError
      ? "No se pudo confirmar el registro. Revisa BioTime antes de volver a intentarlo."
      : error.message;
  } finally {
    submit.disabled = false;
  }
});
