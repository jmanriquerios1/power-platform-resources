# Formulario de artículos con Azure Functions

El formulario de `#blog` usa Microsoft Entra ID para obtener un token delegado.
Azure Functions valida la firma, el emisor, el tenant, la audiencia, el permiso
`Blog.Submit` y el identificador de objeto de la única cuenta autorizada. Después
crea una incidencia pública en este repositorio. El workflow existente prepara
una pull request: el artículo solo se publica al integrarla.

## Requisitos

- Una Function App de Azure (Node.js 22, runtime Functions v4) con HTTPS.
- Un registro de aplicación de Entra ID de **un solo tenant**. Anota sus IDs
  públicos de tenant y aplicación y el ID de objeto de la cuenta autorizada.
- En el registro: URI de redirección SPA
  `https://resources.bizzappshub.com/assets/blog-auth-redirect.html`.
  Expón una API con Application ID URI `api://<client-id>`, permiso delegado
  `Blog.Submit` y tokens de acceso v2 (`accessTokenAcceptedVersion: 2`).
  Concede el consentimiento necesario al usuario autorizado.
- Un token de una GitHub App instalada en este repositorio con permiso Issues
  de escritura, o un PAT de usuario limitado a Issues de este repositorio.
  Debe ser capaz de crear incidencias que activen GitHub Actions. No uses
  `GITHUB_TOKEN` de Actions para crear la incidencia: sus eventos normalmente
  no activan otros workflows. No lo compartas ni lo añadas al repositorio.
  Los tokens de instalación de GitHub App caducan y necesitan renovación
  automática; para el proceso manual usa un PAT de permisos detallados con
  caducidad y rotación planificadas.

## Preparación mediante Azure Cloud Shell

El script `provision-cloud-shell.sh` crea una aplicación de Entra, un grupo de
recursos nuevo, almacenamiento y una Function App. Estos recursos pueden
generar costes. Usa una cuenta con permisos para crear registros de aplicación
y recursos en la suscripción seleccionada. No modifica ni borra recursos
existentes intencionadamente; si falla, revisa los recursos ya creados.

En [Azure Cloud Shell](https://shell.azure.com/), selecciona Bash y ejecuta:

```bash
git clone https://github.com/jmanriquerios1/power-platform-resources.git
cd power-platform-resources
bash blog-integration/provision-cloud-shell.sh
```

Si los cambios están todavía en una rama de revisión, clona esa rama con
`git clone --branch <rama> ...` en lugar de la rama predeterminada. El script
mostrará la suscripción activa, solicitará confirmación y nombres nuevos,
desplegará la Function y actualizará solo los valores públicos de
`assets/js/blog-form-config.js` en la copia de Cloud Shell.

Después crea un PAT de permisos detallados de GitHub limitado al repositorio,
con permiso **Issues: Read and write**, y guárdalo directamente como ajuste
`GITHUB_ISSUES_TOKEN` en Azure Portal > Function App > Variables de entorno.
No pegues el token en el código, en una incidencia ni en el chat. La aplicación
no aceptará envíos hasta configurar el secreto. Revisa y publica el archivo de
configuración de la web mediante una pull request; no contiene credenciales.
La creación automática de la pull request de contenido requiere también que
las opciones de GitHub Actions permitan crear pull requests.

## Configuración

1. En la Function App, configura `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`,
   `ENTRA_ALLOWED_OID` y el secreto `GITHUB_ISSUES_TOKEN` en los ajustes de
   aplicación o mediante Key Vault. No pongas el token en la web.
2. Configura CORS de la Function App para permitir únicamente
   `https://resources.bizzappshub.com`; incluye los encabezados `Authorization`
   y `Content-Type`. Mantén HTTPS obligatorio. La función usa
   `authLevel: anonymous` porque valida el token Entra explícitamente; una
   Function Key **no sustituye** esa validación.
3. En `assets/js/blog-form-config.js`, introduce exclusivamente los valores
   públicos `tenantId`, `clientId` y la URL HTTPS completa de la función,
   terminada en `/api/blog-submissions`. Mientras falte configuración, el
   botón permanece deshabilitado y se conserva el enlace a GitHub.
4. Desde `blog-integration/`, ejecuta `npm ci`, `npm test` y `npm run build`.
   Despliega esa carpeta como raíz de la Function App, con sus dependencias de
   producción (`npm ci --omit=dev` en el entorno de despliegue). Publica la web
   y los archivos generados `assets/js/blog-form*.js` y
   `assets/blog-auth-redirect.html`.
5. Inicia sesión en la web con la cuenta autorizada y envía un artículo real.
   Comprueba que se creó la incidencia y después la pull request; no la
   integres hasta revisar el contenido. Un error de red durante el envío puede
   ocurrir después de crear la incidencia: comprueba GitHub antes de repetirlo.

La URL del endpoint, el ID de tenant y el ID de aplicación son públicos. Nunca
guardes secretos en `blog-form-config.js`, el HTML, archivos versionados o
issues. `local.settings.json` está excluido de Git; evita servirlo públicamente.
