import { createRemoteJWKSet, jwtVerify } from 'jose';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getSettings(env) {
  const { ENTRA_TENANT_ID: tenant, ENTRA_CLIENT_ID: client, ENTRA_ALLOWED_OID: owner, GITHUB_ISSUES_TOKEN: token } = env;
  if (![tenant, client, owner].every((value) => uuid.test(value || '')) || !token) {
    throw new Error('Falta la configuración de identidad o GitHub.');
  }
  return { tenant: tenant.toLowerCase(), client: client.toLowerCase(), owner: owner.toLowerCase(), token };
}

export function validateArticle(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Datos del artículo no válidos.');
  const { title, url, date, summary } = input;
  if (![title, url, date, summary].every((value) => typeof value === 'string')) throw new Error('Completa todos los campos.');
  const article = {
    title: title.replace(/\s+/g, ' ').trim(),
    url: url.trim(),
    date: date.trim(),
    summary: summary.replace(/\s+/g, ' ').trim()
  };
  if (article.title.length < 5 || article.title.length > 150) throw new Error('El título debe tener entre 5 y 150 caracteres.');
  if (article.summary.length < 20 || article.summary.length > 600) throw new Error('El resumen debe tener entre 20 y 600 caracteres.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(article.date)) throw new Error('La fecha debe tener el formato AAAA-MM-DD.');
  const parsedDate = new Date(`${article.date}T00:00:00Z`);
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== article.date) throw new Error('La fecha no es válida.');
  let link;
  try { link = new URL(article.url); } catch { throw new Error('El enlace no es válido.'); }
  if (link.protocol !== 'https:' || !['linkedin.com', 'www.linkedin.com'].includes(link.hostname.toLowerCase())
    || !['/pulse/', '/posts/', '/feed/update/'].some((prefix) => link.pathname.startsWith(prefix))
    || link.username || link.password || link.port) {
    throw new Error('Usa un enlace HTTPS directo a un artículo o publicación de LinkedIn.');
  }
  article.url = link.toString();
  return article;
}

const keySets = new Map();
export async function verifyToken(token, settings, keySet) {
  if (!keySet && !keySets.has(settings.tenant)) {
    keySets.set(settings.tenant, createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${settings.tenant}/discovery/v2.0/keys`)));
  }
  const { payload } = await jwtVerify(token, keySet || keySets.get(settings.tenant), {
    algorithms: ['RS256'],
    issuer: `https://login.microsoftonline.com/${settings.tenant}/v2.0`,
    audience: settings.client,
    requiredClaims: ['exp', 'iat', 'iss', 'aud', 'tid', 'oid', 'scp']
  });
  if (typeof payload.tid !== 'string' || payload.tid.toLowerCase() !== settings.tenant
    || typeof payload.oid !== 'string' || payload.oid.toLowerCase() !== settings.owner
    || typeof payload.scp !== 'string' || !payload.scp.split(' ').includes('Blog.Submit')) {
    throw new Error('La identidad no está autorizada.');
  }
}

export function createHandler({ env = process.env, authenticate = verifyToken, fetchImpl = fetch } = {}) {
  return async function handle(request, context) {
    let settings;
    try { settings = getSettings(env); } catch (error) {
      context.error(error.message);
      return { status: 503, jsonBody: { error: 'El servicio todavía no está configurado.' } };
    }

    const bearer = request.headers.get('authorization') || '';
    if (!/^Bearer [^\s]+$/i.test(bearer)) return { status: 401, jsonBody: { error: 'Inicia sesión para continuar.' } };
    try {
      await authenticate(bearer.slice(7), settings);
    } catch (error) {
      context.warn('Authorization failed:', error.message);
      return { status: 403, jsonBody: { error: 'No tienes permiso para enviar propuestas.' } };
    }

    let article;
    try {
      const body = await request.text();
      if (body.length > 4000) throw new Error('Los datos superan el tamaño permitido.');
      article = validateArticle(JSON.parse(body));
    } catch (error) {
      return { status: 400, jsonBody: { error: error instanceof SyntaxError ? 'Datos del artículo no válidos.' : error.message } };
    }

    const body = [
      '### Título del artículo', article.title,
      '### Enlace de LinkedIn', article.url,
      '### Fecha de publicación', article.date,
      '### Resumen', article.summary
    ].join('\n\n');

    try {
      const response = await fetchImpl('https://api.github.com/repos/jmanriquerios1/power-platform-resources/issues', {
        method: 'POST',
        headers: {
          'Accept': 'application/vnd.github+json',
          'Authorization': `Bearer ${settings.token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'jonathan-blog-integration',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        body: JSON.stringify({ title: `[Blog] ${article.title}`, body }),
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) {
        context.error(`GitHub rejected the proposal: HTTP ${response.status}`);
        return { status: 502, jsonBody: { error: 'GitHub no aceptó la propuesta. Inténtalo más tarde.' } };
      }
      const issue = await response.json();
      if (!Number.isSafeInteger(issue.number) || issue.number < 1) throw new Error('Invalid issue response');
      return {
        status: 201,
        jsonBody: { issueUrl: `https://github.com/jmanriquerios1/power-platform-resources/issues/${issue.number}` }
      };
    } catch (error) {
      context.error('GitHub request failed:', error.message);
      return { status: 502, jsonBody: { error: 'No se pudo confirmar el envío. Comprueba en GitHub si la propuesta se creó antes de volver a intentarlo.' } };
    }
  };
}
