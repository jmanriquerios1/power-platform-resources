#!/usr/bin/env node

const fs = require('node:fs/promises');
const path = require('node:path');

const ISSUE_FIELDS = Object.freeze({
  'Título del artículo': 'title',
  'Enlace de LinkedIn': 'url',
  'Fecha de publicación': 'date',
  Resumen: 'summary'
});

function parseIssueBody(body) {
  if (typeof body !== 'string' || body.length > 20000) {
    throw new Error('El contenido del formulario está vacío o supera el tamaño permitido.');
  }

  const fields = {};
  let currentField = null;
  const values = {};

  for (const line of body.split(/\r?\n/)) {
    const heading = line.match(/^### (.+)$/);
    if (heading) {
      const field = ISSUE_FIELDS[heading[1].trim()];
      if (field) {
        currentField = field;
      } else if (currentField !== 'summary') {
        currentField = null;
      }
      if (currentField === 'summary' && !field) {
        values[currentField] = values[currentField] || [];
        values[currentField].push(line);
      }
      continue;
    }

    if (currentField) {
      values[currentField] = values[currentField] || [];
      values[currentField].push(line);
    }
  }

  for (const [label, field] of Object.entries(ISSUE_FIELDS)) {
    fields[field] = (values[field] || []).join('\n').trim();
    if (!fields[field] || fields[field] === '_No response_') {
      throw new Error(`Falta el campo obligatorio "${label}".`);
    }
  }

  return fields;
}

function validateArticle(fields) {
  const title = fields.title.replace(/\s+/g, ' ').trim();
  const summary = fields.summary.replace(/\s+/g, ' ').trim();
  const urlValue = fields.url.trim();
  const date = fields.date.trim();

  if (title.length < 5 || title.length > 150) {
    throw new Error('El título debe tener entre 5 y 150 caracteres.');
  }
  if (summary.length < 20 || summary.length > 600) {
    throw new Error('El resumen debe tener entre 20 y 600 caracteres.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('La fecha debe tener el formato AAAA-MM-DD.');
  }

  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new Error('La fecha no es válida.');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(urlValue);
  } catch {
    throw new Error('El enlace no es una URL válida.');
  }

  const supportedHosts = new Set(['linkedin.com', 'www.linkedin.com']);
  const supportedPaths = ['/pulse/', '/posts/', '/feed/update/'];
  if (
    parsedUrl.protocol !== 'https:'
    || !supportedHosts.has(parsedUrl.hostname.toLowerCase())
    || !supportedPaths.some((prefix) => parsedUrl.pathname.startsWith(prefix))
    || parsedUrl.username
    || parsedUrl.password
  ) {
    throw new Error('Usa un enlace HTTPS directo a un artículo o publicación pública de LinkedIn.');
  }

  return { title, url: parsedUrl.toString(), date, summary };
}

function slugify(title) {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
    .replace(/-$/g, '') || 'articulo-linkedin';
}

function parseUrlFromMarkdown(markdown) {
  const match = markdown.match(/^url:\s*(.+)$/m);
  if (!match) return null;

  const value = match[1].trim();
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value.startsWith("'") && value.endsWith("'") ? value.slice(1, -1) : value;
}

function createArticleMarkdown(article) {
  return [
    '---',
    `title: ${JSON.stringify(article.title)}`,
    `url: ${JSON.stringify(article.url)}`,
    `date: ${JSON.stringify(article.date)}`,
    `summary: ${JSON.stringify(article.summary)}`,
    '---',
    ''
  ].join('\n');
}

async function assertUniqueUrl(blogDirectory, articleUrl, ignoredFileName = null) {
  const files = await fs.readdir(blogDirectory, { withFileTypes: true });
  for (const file of files) {
    if (
      !file.isFile()
      || !file.name.toLowerCase().endsWith('.md')
      || file.name === ignoredFileName
    ) continue;
    const markdown = await fs.readFile(path.join(blogDirectory, file.name), 'utf8');
    const existingUrl = parseUrlFromMarkdown(markdown);
    if (existingUrl && new URL(existingUrl).toString() === articleUrl) {
      throw new Error('Ese enlace ya está registrado en el blog.');
    }
  }
}

async function prepareSubmission({ body, issueNumber, rootDirectory = process.cwd() }) {
  if (!/^\d+$/.test(String(issueNumber))) {
    throw new Error('No se pudo identificar la propuesta de GitHub.');
  }

  const article = validateArticle(parseIssueBody(body));
  const blogDirectory = path.join(rootDirectory, 'resources', 'content', 'blog');
  const fileName = `${article.date}-${slugify(article.title)}-issue-${issueNumber}.md`;
  const allowExistingFile = process.env.ALLOW_EXISTING_BLOG_FILE === 'true';
  await assertUniqueUrl(blogDirectory, article.url, allowExistingFile ? fileName : null);
  const filePath = path.join(blogDirectory, fileName);
  if (!allowExistingFile) {
    try {
      await fs.access(filePath);
      throw new Error('Ya existe una propuesta para este número de incidencia.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await fs.writeFile(filePath, createArticleMarkdown(article));
  return { article, filePath, fileName };
}

async function main() {
  const result = await prepareSubmission({
    body: process.env.ISSUE_BODY,
    issueNumber: process.env.ISSUE_NUMBER
  });
  console.log(`Prepared ${result.fileName}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Unable to prepare LinkedIn article: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  createArticleMarkdown,
  parseIssueBody,
  prepareSubmission,
  slugify,
  validateArticle
};
