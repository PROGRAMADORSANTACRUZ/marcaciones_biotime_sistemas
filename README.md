# Marcaciones de Sistemas

Interfaz móvil con inicio de sesión por cédula y PIN. Al ingresar se consulta
en BioTime que exista exactamente un trabajador activo con ese código. El PIN
es independiente de BioTime y se almacena como hash local, no en texto plano.

**Registro experimental:** al pulsar «Registrar marcación» se inserta una fila
real en `iclock_transaction` de la base configurada. La marcación se identifica
como `WEB SISTEMAS`, con verificación por contraseña (`verify_type = 0`) y sin
atribuirla a un dispositivo biométrico (`source` y terminal vacíos). La escritura
directa no está confirmada como mecanismo oficial de integración de BioTime.
En una muestra de la base, los ajustes nativos usan `source = 2` y están
vinculados a `att_punchadjustment`; esta aplicación no crea ese ajuste y **no
se ha comprobado que BioTime los clasifique como manuales**.
Comprueba en BioTime que aparezca y, antes de usarla para nómina, valida el
cálculo de asistencia y si hace falta recalcularlo. SIGNOM sincroniza marcas
desde esa tabla, pero las jornadas calculadas pueden necesitar recálculo.

## Ejecutar

Requiere Node.js 18.19 o superior. Instala dependencias con `npm.cmd install` y
ejecuta:

```powershell
node server.js
```

Abre `http://127.0.0.1:3000`. Por defecto se utiliza la sección `[source_db]`
del archivo `secrets.ini` de SIGNOM, sin copiar las contraseñas. Para usar otro
archivo, define `$env:BIOTIME_CONFIG` con su ruta antes de iniciar. Si el host
de ese archivo es local al servidor de BioTime, define también
`$env:BIOTIME_HOST` con la dirección accesible desde este equipo.

Para registrar o cambiar un PIN local, en una terminal privada:

```powershell
$env:NUEVO_PIN = Read-Host "PIN"
node crear-usuario.js CEDULA
Remove-Item Env:\NUEVO_PIN
```

El usuario solo podrá acceder si coincide con un empleado activo en BioTime.
Protege `usuarios.local.json` y el archivo de credenciales de SIGNOM con
permisos de Windows; no los compartas ni los subas al repositorio.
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
Antes de producción utiliza una cuenta SQL con los permisos mínimos necesarios
y revisa autenticación y límites de intentos para el despliegue.

## Imagen para Dokploy

El `Dockerfile` instala las dependencias y ejecuta la aplicación sin privilegios.
Monta los archivos de configuración SQL y usuarios como secretos de solo lectura
accesibles por el usuario del contenedor, en `/run/secrets/biotime.ini` y
`/run/secrets/usuarios.json`. No incluyas credenciales en la imagen. El chequeo
de salud comprueba únicamente que el proceso HTTP responda; no verifica BioTime.

El proyecto `ACCESO` y su aplicación están creados en Dokploy, pero **no están
publicados**: se necesita una ruta privada segura desde el servidor a BioTime,
el registro DNS del dominio, HTTPS y una configuración confiable del proxy.
También se debe reemplazar el PIN de prueba por credenciales resistentes antes
de exponer el servicio. Usa una sola réplica: las sesiones y el límite de
intentos están en memoria. La escritura directa a BioTime sigue siendo
experimental; valida su clasificación y cálculo antes de usarla en nómina.
La imagen usa `NODE_ENV=production` y exige un PIN de 8 a 12 dígitos; el PIN
de cuatro dígitos de desarrollo no permite iniciar sesión en producción.

## Pruebas y API

Ejecuta `node --test`. `POST /api/login` valida PIN y trabajador; `GET
/api/sesion` devuelve el usuario autenticado; `POST /api/logout` cierra la
sesión. `POST /api/marcaciones` requiere sesión y recibe `{"tipo":"entrada"}`
o `"salida"` junto con `"hora":"HH:MM"`; el trabajador se toma exclusivamente
de la sesión. El campo permite ingresar horas del día actual en
Colombia; la hora se asigna a la fecha actual según SQL Server y no se aceptan
horas futuras. En cada
marcación se vuelve a verificar que siga activo. Se rechazan marcaciones si ya
hay una dentro de dos minutos de la hora elegida, para evitar duplicados.

Si ocurre un error de conexión durante el registro, el resultado puede ser
incierto: consulta BioTime antes de intentar nuevamente. El servicio usa la hora
UTC del servidor SQL convertida a la hora de Colombia.
En el agente continuo de SIGNOM, una marcación insertada con una hora anterior
puede tardar hasta la siguiente reconciliación completa en sincronizarse.
