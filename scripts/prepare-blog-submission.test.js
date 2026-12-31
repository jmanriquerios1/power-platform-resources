const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const {
  createArticleMarkdown,
  parseIssueBody,
  prepareSubmission,
  slugify,
  validateArticle
} = require('./prepare-blog-submission');

const validBody = `### Título del artículo
Un artículo sobre arquitectura

### Enlace de LinkedIn
https://www.linkedin.com/pulse/arquitectura-equipos

### Fecha de publicación
2026-12-30

### Resumen
Una explicación práctica sobre decisiones de arquitectura para equipos.`;

test('parses the GitHub issue form and validates an article', () => {
  const article = validateArticle(parseIssueBody(validBody));
  assert.deepEqual(article, {
    title: 'Un artículo sobre arquitectura',
    url: 'https://www.linkedin.com/pulse/arquitectura-equipos',
    date: '2026-12-30',
    summary: 'Una explicación práctica sobre decisiones de arquitectura para equipos.'
  });
});

test('preserves Markdown headings inside the summary field', () => {
  const body = validBody.replace(
    'Una explicación práctica sobre decisiones de arquitectura para equipos.',
    'Una explicación práctica sobre decisiones de arquitectura para equipos.\n\n### Contexto\nUn apartado adicional.'
  );
  assert.match(parseIssueBody(body).summary, /### Contexto\nUn apartado adicional\./);
});

test('rejects invalid dates and non-LinkedIn URLs', () => {
  const fields = parseIssueBody(validBody);
  assert.throws(() => validateArticle({ ...fields, date: '2026-02-30' }), /fecha no es válida/);
  assert.throws(() => validateArticle({ ...fields, url: 'https://example.com/pulse/post' }), /LinkedIn/);
  assert.throws(() => validateArticle({ ...fields, url: 'http://www.linkedin.com/pulse/post' }), /LinkedIn/);
});

test('quotes article metadata safely and creates a readable slug', () => {
  const markdown = createArticleMarkdown({
    title: 'Un título: "importante"',
    url: 'https://www.linkedin.com/pulse/arquitectura-equipos',
    date: '2026-12-30',
    summary: 'Resumen con : dos puntos y "comillas".'
  });
  assert.match(markdown, /^title: "Un título: \\"importante\\""/m);
  assert.equal(slugify('Ideas para Power Platform: guía útil'), 'ideas-para-power-platform-guia-util');
});

test('prepares an article file and rejects duplicate links', async () => {
  const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'blog-submission-'));
  const blogDirectory = path.join(rootDirectory, 'resources', 'content', 'blog');
  await fs.mkdir(blogDirectory, { recursive: true });
  const videosDirectory = path.join(rootDirectory, 'resources', 'content', 'videos');
  await fs.mkdir(videosDirectory);

  try {
    const body = validBody.replace('Un artículo sobre arquitectura', 'Un artículo sobre "arquitectura"');
    const result = await prepareSubmission({ body, issueNumber: '42', rootDirectory });
    assert.equal(result.fileName, '2026-12-30-un-articulo-sobre-arquitectura-issue-42.md');
    assert.match(await fs.readFile(result.filePath, 'utf8'), /title: "Un artículo sobre \\"arquitectura\\""/);
    const build = spawnSync(process.execPath, [path.join(__dirname, 'build-content-index.js')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        CONTENT_DIR: path.join(rootDirectory, 'resources', 'content')
      }
    });
    assert.equal(build.status, 0, build.stderr || build.stdout);
    const index = JSON.parse(await fs.readFile(path.join(rootDirectory, 'resources', 'content', 'index.json'), 'utf8'));
    assert.equal(index.blog[0].title, 'Un artículo sobre "arquitectura"');
    await assert.rejects(
      prepareSubmission({ body: validBody, issueNumber: '43', rootDirectory }),
      /ya está registrado/
    );
  } finally {
    await fs.rm(rootDirectory, { recursive: true, force: true });
  }
});
