import { PublicClientApplication } from '@azure/msal-browser';

const form = document.getElementById('blogProposalForm');
const status = document.getElementById('blogProposalStatus');
const submit = document.getElementById('blogProposalSubmit');
const config = window.blogProposalConfig;

function showStatus(message, link) {
  status.replaceChildren(document.createTextNode(message));
  if (link) {
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.textContent = ' Ver propuesta en GitHub';
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    status.append(anchor);
  }
}

const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || '');
let endpoint;
try {
  endpoint = new URL(config?.apiUrl);
  if (endpoint.protocol !== 'https:') endpoint = null;
} catch {
  endpoint = null;
}

if (!endpoint || !isUuid(config?.tenantId) || !isUuid(config?.clientId)) {
  submit.disabled = true;
  showStatus('El envío integrado aún no está configurado. Puedes utilizar el formulario de GitHub.');
} else {
  const msal = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      redirectUri: `${location.origin}/assets/blog-auth-redirect.html`
    },
    cache: { cacheLocation: 'sessionStorage' }
  });
  const scopes = [`api://${config.clientId}/Blog.Submit`];

  msal.initialize().then(() => {
    submit.disabled = false;
    showStatus('');
  }).catch((error) => {
    console.error(error);
    showStatus('No se pudo iniciar el sistema de autenticación. Puedes utilizar el formulario de GitHub.');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    showStatus('Iniciando sesión y enviando la propuesta…');
    try {
      let account = msal.getAllAccounts()[0];
      if (!account) account = (await msal.loginPopup({ scopes })).account;
      let auth;
      try {
        auth = await msal.acquireTokenSilent({ account, scopes });
      } catch {
        auth = await msal.acquireTokenPopup({ account, scopes });
      }
      const values = Object.fromEntries(new FormData(form));
      const response = await fetch(endpoint.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.accessToken}` },
        body: JSON.stringify(values)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo enviar la propuesta.');
      const issueUrl = new URL(result.issueUrl);
      if (issueUrl.origin !== 'https://github.com' || !/^\/jmanriquerios1\/power-platform-resources\/issues\/\d+$/.test(issueUrl.pathname)) {
        throw new Error('La propuesta se envió, pero no se pudo mostrar el enlace de confirmación.');
      }
      form.reset();
      showStatus('Propuesta enviada. El artículo no se publicará hasta que revises e integres la pull request.', issueUrl.href);
    } catch (error) {
      showStatus(error.message || 'No se pudo enviar la propuesta. Comprueba GitHub antes de volver a intentarlo.');
    } finally {
      submit.disabled = false;
    }
  });
}
