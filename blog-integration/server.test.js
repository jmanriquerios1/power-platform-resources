import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { createHandler, validateArticle, verifyToken } from './server.js';

const env = {
  ENTRA_TENANT_ID: '11111111-1111-4111-8111-111111111111',
  ENTRA_CLIENT_ID: '22222222-2222-4222-8222-222222222222',
  ENTRA_ALLOWED_OID: '33333333-3333-4333-8333-333333333333',
  GITHUB_ISSUES_TOKEN: 'test-token'
};
const article = {
  title: 'Un artículo sobre arquitectura',
  url: 'https://www.linkedin.com/pulse/arquitectura-equipos',
  date: '2026-12-30',
  summary: 'Una explicación práctica sobre decisiones de arquitectura para equipos.'
};
const context = { error() {}, warn() {} };
const request = (body, authorization = 'Bearer test') => ({
  headers: new Headers({ authorization }),
  async text() { return JSON.stringify(body); }
});

test('requires a valid signature, tenant, audience, owner and delegated permission', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const settings = { tenant: env.ENTRA_TENANT_ID, client: env.ENTRA_CLIENT_ID, owner: env.ENTRA_ALLOWED_OID };
  const makeToken = (claims = {}, audience = settings.client) => new SignJWT({
    tid: settings.tenant,
    oid: settings.owner,
    scp: 'Blog.Submit',
    ...claims
  })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(`https://login.microsoftonline.com/${settings.tenant}/v2.0`)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);

  await verifyToken(await makeToken(), settings, publicKey);
  await assert.rejects(verifyToken(await makeToken({ oid: env.ENTRA_CLIENT_ID }), settings, publicKey));
  await assert.rejects(verifyToken(await makeToken({ tid: env.ENTRA_CLIENT_ID }), settings, publicKey));
  await assert.rejects(verifyToken(await makeToken({ scp: 'User.Read' }), settings, publicKey));
  await assert.rejects(verifyToken(await makeToken({}, 'another-audience'), settings, publicKey));
  const otherKey = await generateKeyPair('RS256');
  await assert.rejects(verifyToken(await makeToken(), settings, otherKey.publicKey));
});

test('validates LinkedIn URLs, dates and length server-side', () => {
  assert.deepEqual(validateArticle(article), article);
  assert.throws(() => validateArticle({ ...article, date: '2026-02-30' }), /fecha no es válida/);
  assert.throws(() => validateArticle({ ...article, url: 'https://linkedin.com.example.org/pulse/x' }), /LinkedIn/);
  assert.throws(() => validateArticle({ ...article, url: 'http://www.linkedin.com/pulse/x' }), /LinkedIn/);
  assert.throws(() => validateArticle({ ...article, summary: 'Breve' }), /resumen/);
});

test('fails closed without configuration or valid authorization', async () => {
  const missingConfig = createHandler({ env: {}, authenticate: async () => {} });
  assert.equal((await missingConfig(request(article), context)).status, 503);
  const denied = createHandler({ env, authenticate: async () => { throw new Error('invalid'); } });
  assert.equal((await denied(request(article, ''), context)).status, 401);
  assert.equal((await denied(request(article), context)).status, 403);
});

test('creates the existing issue workflow body for an authorized submission', async () => {
  let posted;
  const handle = createHandler({
    env,
    authenticate: async (token, settings) => {
      assert.equal(token, 'test');
      assert.equal(settings.owner, env.ENTRA_ALLOWED_OID);
    },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.github.com/repos/jmanriquerios1/power-platform-resources/issues');
      posted = JSON.parse(options.body);
      return { ok: true, async json() { return { number: 42 }; } };
    }
  });
  const response = await handle(request(article), context);
  assert.equal(response.status, 201);
  assert.equal(response.jsonBody.issueUrl, 'https://github.com/jmanriquerios1/power-platform-resources/issues/42');
  assert.equal(posted.title, `[Blog] ${article.title}`);
  assert.match(posted.body, /### Título del artículo\n\nUn artículo sobre arquitectura/);
  assert.match(posted.body, /### Resumen\n\nUna explicación práctica/);
});

test('surfaces GitHub failures and invalid input without creating issues', async () => {
  let called = false;
  const handle = createHandler({
    env,
    authenticate: async () => {},
    fetchImpl: async () => { called = true; return { ok: false, status: 403 }; }
  });
  assert.equal((await handle(request({ ...article, date: 'invalida' }), context)).status, 400);
  assert.equal(called, false);
  assert.equal((await handle(request(article), context)).status, 502);
});
