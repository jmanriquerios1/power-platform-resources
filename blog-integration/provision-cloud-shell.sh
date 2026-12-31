#!/usr/bin/env bash
set -euo pipefail

for command in az node npm python3 zip; do
  if ! command -v "$command" >/dev/null 2>&1; then
    printf 'Falta el comando requerido: %s\n' "$command" >&2
    exit 1
  fi
done

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(cd -- "$script_dir/.." && pwd)"
if [ ! -f "$script_dir/package-lock.json" ] || [ ! -f "$repo_dir/assets/js/blog-form-config.js" ]; then
  echo 'Ejecuta este script desde una copia completa del repositorio.' >&2
  exit 1
fi

echo 'Este script crea un grupo de recursos, almacenamiento, Azure Functions y una aplicación de Microsoft Entra.'
echo 'Estos recursos pueden generar costes. Usa una suscripción y un tenant en los que tengas permisos.'
echo 'Si algún paso falla, los recursos creados no se borran automáticamente; revísalos en Azure.'
az account show --query '{subscription:name,subscriptionId:id,tenantId:tenantId}' -o table
read -r -p 'Escribe CREAR para confirmar la creación de recursos: ' confirmation
if [ "$confirmation" != 'CREAR' ]; then
  echo 'Operación cancelada.'
  exit 0
fi

read -r -p 'Nombre de un grupo de recursos NUEVO: ' resource_group
read -r -p 'Región de Azure (por ejemplo, spaincentral): ' location
read -r -p 'Nombre global de la Function App (letras, números y guiones): ' function_app
read -r -p 'Nombre global de la cuenta de almacenamiento (3–24 letras minúsculas o números): ' storage

if [[ ! "$resource_group" =~ ^[a-zA-Z0-9._-]{1,90}$ ]] || [[ ! "$location" =~ ^[a-zA-Z0-9]+$ ]] \
  || [[ ! "$function_app" =~ ^[a-zA-Z0-9-]{2,60}$ ]] || [[ ! "$storage" =~ ^[a-z0-9]{3,24}$ ]]; then
  echo 'Uno de los nombres no tiene un formato válido.' >&2
  exit 1
fi
if [ "$(az group exists --name "$resource_group" --output tsv)" != 'false' ]; then
  echo 'El grupo de recursos ya existe; usa un nombre nuevo para evitar cambios inesperados.' >&2
  exit 1
fi

tenant="$(az account show --query tenantId -o tsv)"
owner="$(az ad signed-in-user show --query id -o tsv)"
if [[ ! "$tenant" =~ ^[0-9a-fA-F-]{36}$ ]] || [[ ! "$owner" =~ ^[0-9a-fA-F-]{36}$ ]]; then
  echo 'No se pudo identificar el tenant o la cuenta de usuario iniciada.' >&2
  exit 1
fi
workdir="$(mktemp -d "${TMPDIR:-/tmp}/jonathan-blog-azure.XXXXXXXX")"
cleanup() {
  case "$workdir" in
    "${TMPDIR:-/tmp}"/jonathan-blog-azure.*) rm -rf -- "$workdir" ;;
    *) echo 'No se ha podido limpiar el directorio temporal de forma segura.' >&2 ;;
  esac
}
trap cleanup EXIT

echo 'Creando registro de aplicación Entra ID...'
client="$(az ad app create --display-name 'Jonathan Blog Submissions' --sign-in-audience AzureADMyOrg --query appId -o tsv)"
app_object="$(az ad app show --id "$client" --query id -o tsv)"
scope_id="$(python3 -c 'import uuid; print(uuid.uuid4())')"
printf 'Registro creado. Application ID: %s; Object ID del registro: %s\n' "$client" "$app_object"
python3 - "$client" "$scope_id" > "$workdir/app.json" <<'PY'
import json, sys
client, scope = sys.argv[1:]
print(json.dumps({
    "identifierUris": ["api://" + client],
    "spa": {"redirectUris": ["https://resources.bizzappshub.com/assets/blog-auth-redirect.html"]},
    "api": {
        "requestedAccessTokenVersion": 2,
        "oauth2PermissionScopes": [{
            "id": scope,
            "type": "User",
            "isEnabled": True,
            "value": "Blog.Submit",
            "adminConsentDisplayName": "Enviar propuestas al blog",
            "adminConsentDescription": "Permite enviar propuestas de artículos al blog.",
            "userConsentDisplayName": "Enviar propuestas al blog",
            "userConsentDescription": "Permite enviar tus propuestas de artículos al blog."
        }]
    }
}))
PY
az rest --method PATCH --uri "https://graph.microsoft.com/v1.0/applications/$app_object" \
  --headers 'Content-Type=application/json' --body @"$workdir/app.json" --output none
az ad sp create --id "$client" --output none

echo 'Creando recursos de Azure...'
az group create --name "$resource_group" --location "$location" --output none
az storage account create --name "$storage" --resource-group "$resource_group" --location "$location" \
  --sku Standard_LRS --kind StorageV2 --min-tls-version TLS1_2 --allow-blob-public-access false --output none
az functionapp create --resource-group "$resource_group" --name "$function_app" \
  --storage-account "$storage" --consumption-plan-location "$location" \
  --runtime node --runtime-version 22 --functions-version 4 --os-type Linux --output none
az functionapp update --resource-group "$resource_group" --name "$function_app" --https-only true --output none
az functionapp cors add --resource-group "$resource_group" --name "$function_app" \
  --allowed-origins 'https://resources.bizzappshub.com' --output none
existing_origins="$(az functionapp cors show --resource-group "$resource_group" --name "$function_app" \
  --query 'allowedOrigins[]' --output tsv)"
while IFS= read -r origin; do
  if [ -n "$origin" ] && [ "$origin" != 'https://resources.bizzappshub.com' ]; then
    az functionapp cors remove --resource-group "$resource_group" --name "$function_app" \
      --allowed-origins "$origin" --output none
  fi
done <<< "$existing_origins"
az functionapp config appsettings set --resource-group "$resource_group" --name "$function_app" \
  --settings "ENTRA_TENANT_ID=$tenant" "ENTRA_CLIENT_ID=$client" "ENTRA_ALLOWED_OID=$owner" \
  'FUNCTIONS_NODE_BLOCK_ON_ENTRY_POINT_ERROR=true' --output none

echo 'Preparando y desplegando el backend sin secretos...'
mkdir "$workdir/function"
cp "$script_dir/package.json" "$script_dir/package-lock.json" "$script_dir/host.json" \
  "$script_dir/function.js" "$script_dir/server.js" "$workdir/function/"
(cd "$workdir/function" && npm ci --omit=dev --ignore-scripts && zip -qr "$workdir/function.zip" .)
az functionapp deployment source config-zip --resource-group "$resource_group" --name "$function_app" \
  --src "$workdir/function.zip" --output none
endpoint="https://${function_app}.azurewebsites.net/api/blog-submissions"

python3 - "$repo_dir/assets/js/blog-form-config.js" "$tenant" "$client" "$endpoint" <<'PY'
import json, pathlib, sys
path, tenant, client, endpoint = sys.argv[1:]
values = {"tenantId": tenant.lower(), "clientId": client.lower(), "apiUrl": endpoint}
pathlib.Path(path).write_text(
    "// Estos valores son públicos; nunca incluyas secretos ni tokens aquí.\n"
    "window.blogProposalConfig = " + json.dumps(values, indent=2) + ";\n",
    encoding="utf-8"
)
PY

cat <<EOF

Recursos creados:
  Grupo:             $resource_group
  Function App:      $function_app
  Tenant ID:         $tenant
  Application ID:    $client
  Cuenta autorizada: $owner
  Endpoint:          $endpoint

PENDIENTE OBLIGATORIO:
1. En Azure Portal > Function App > Variables de entorno, añade el secreto
   GITHUB_ISSUES_TOKEN con un token que tenga permiso Issues: Read and write
   solo para jmanriquerios1/power-platform-resources. No compartas el token.
2. Concede el consentimiento de Entra ID si tu tenant lo exige.
3. Revisa assets/js/blog-form-config.js; contiene solo identificadores públicos.
   Súbelo mediante una pull request para que la web use el endpoint creado.
4. Comprueba el acceso de la cuenta autorizada y el rechazo de otra cuenta.

Si un paso anterior falló, los recursos ya creados no se borran automáticamente.
Revísalos en Azure para evitar costes innecesarios.
EOF
