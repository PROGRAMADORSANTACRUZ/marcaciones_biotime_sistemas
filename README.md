# Marcaciones de Sistemas

Interfaz móvil con inicio de sesión por cédula y PIN. Al ingresar se consulta
en BioTime que exista exactamente un trabajador activo con ese código. El PIN
es independiente de BioTime y se almacena como hash local, no en texto plano.

La aplicación consulta y registra mediante la API HTTPS de BioTime; no se
conecta directamente a SQL Server. La API puede responder en modo de prueba:
en ese caso se muestra que la marcación fue validada, pero no guardada.

## Ejecutar

Requiere Node.js 18.19 o superior. Instala dependencias con `npm.cmd install` y
ejecuta:

```powershell
node server.js
```

Abre `http://127.0.0.1:3000`. Configura `BIOTIME_API_URL` con la URL HTTPS
de la API, y el token mediante `BIOTIME_API_TOKEN` o un archivo privado
indicado por `BIOTIME_API_TOKEN_FILE`. La variable de token tiene prioridad.
No compartas estos valores ni los subas al repositorio.

Para registrar o cambiar un PIN local, en una terminal privada:

```powershell
$env:NUEVO_PIN = Read-Host "PIN"
node crear-usuario.js CEDULA
Remove-Item Env:\NUEVO_PIN
```

El usuario solo podrá acceder si coincide con un empleado activo en BioTime.
Protege `usuarios.local.json` y el token con permisos de Windows; no los
compartas ni los subas al repositorio.
Opcionalmente, `USUARIOS_FILE` permite elegir otra ubicación para el archivo de
usuarios; la ruta debe existir y ser accesible para el proceso.

## Acceso desde celular

Por seguridad, el inicio de sesión solo acepta HTTP desde el propio equipo.
Para acceso desde el celular configura un proxy HTTPS autorizado, que escuche en
la red y reenvíe únicamente al servidor en `127.0.0.1:3000`. El proxy debe
reemplazar los encabezados `X-Forwarded-Proto` y `X-Forwarded-For`, y enviar
`X-Forwarded-Proto: https` solo para conexiones HTTPS. Inicia Node con
`$env:TRUST_HTTPS_PROXY="1"; node server.js`. Para un proxy en otra dirección,
configura además `TRUST_PROXY_ADDRESSES` con sus IP exactas separadas por comas.
Solo confía en proxies controlados que eliminen encabezados recibidos del
cliente. Si cambia la IP del proxy habrá que actualizarla. No expongas Node
directamente.
Usa un certificado confiable por el celular. El PIN de cuatro dígitos es solo
para pruebas y debe cambiarse por uno más robusto antes de desplegar.

Las sesiones duran ocho horas y se pierden al reiniciar el servidor. Después de
cinco intentos de ingreso desde una misma conexión se espera 15 minutos. Si se
usa un proxy, ese límite se aplica a todas las conexiones que lleguen desde él.
Antes de producción revisa la autenticación y los límites de intentos.

## Imagen para Dokploy

El `Dockerfile` ejecuta la aplicación sin privilegios. Configura el token en
Dokploy mediante `BIOTIME_API_TOKEN` o móntalo como secreto de solo lectura en
`/run/secrets/biotime_api_token`. Monta el archivo de usuarios como secreto de
solo lectura accesible por el usuario del contenedor, en
`/run/secrets/usuarios.json`. No incluyas credenciales en la imagen. El chequeo
de salud comprueba únicamente que el proceso HTTP responda; no verifica BioTime.

La interfaz está publicada en `https://acesso.grupo-santacruz.com`, pero el
inicio de sesión y las marcaciones requieren configurar la API y el archivo de
usuarios con PIN resistentes. Dokploy confía únicamente en la IP actual de
Traefik; si cambia, revisa y actualiza la IP autorizada.
El despliegue automático está desactivado porque el proxy de este servidor
requiere reaplicar las etiquetas de Traefik al servicio después de desplegar.
Usa una sola réplica: las sesiones y el límite de intentos están en memoria.
Valida la clasificación y el cálculo de las marcaciones antes de usarlas en
nómina.
La imagen usa `NODE_ENV=production` y exige un PIN de 8 a 12 dígitos. Para
pruebas, `MODO_PRUEBA=1` habilita también PIN de cuatro dígitos y envía todas
las marcaciones a la API con `prueba: true`: no deben guardarse en BioTime.
Desactiva ese modo y reemplaza los PIN antes de usar marcaciones reales.

## Pruebas y API

Ejecuta `node --test`. `POST /api/login` valida PIN y trabajador; `GET
/api/sesion` devuelve el usuario autenticado; `POST /api/logout` cierra la
sesión. `POST /api/marcaciones` requiere sesión y recibe `{"tipo":"entrada"}`
o `"salida"` junto con `"hora":"HH:MM"`; el trabajador se toma exclusivamente
de la sesión. El campo permite ingresar horas del día actual en
Colombia; la API asigna la fecha actual y rechaza horas futuras. En cada
marcación la API vuelve a verificar que el trabajador siga activo y rechaza
marcaciones cercanas duplicadas.

Si ocurre un error de conexión durante el registro, el resultado puede ser
incierto: consulta BioTime antes de intentar nuevamente.
En el agente continuo de SIGNOM, una marcación insertada con una hora anterior
puede tardar hasta la siguiente reconciliación completa en sincronizarse.
