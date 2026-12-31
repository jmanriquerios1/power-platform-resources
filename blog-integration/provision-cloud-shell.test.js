import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, copyFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('provisions through Azure CLI and writes only public settings', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'azure-blog-setup-'));
  const root = path.join(temp, 'repo');
  const integration = path.join(root, 'blog-integration');
  const bin = path.join(temp, 'bin');
  await mkdir(integration, { recursive: true });
  await mkdir(path.join(root, 'assets', 'js'), { recursive: true });
  await mkdir(bin);
  const source = path.dirname(fileURLToPath(import.meta.url));

  try {
    for (const file of ['provision-cloud-shell.sh', 'package.json', 'package-lock.json', 'host.json', 'function.js', 'server.js']) {
      await copyFile(path.join(source, file), path.join(integration, file));
    }
    await writeFile(path.join(root, 'assets', 'js', 'blog-form-config.js'), '');
    await writeFile(path.join(bin, 'az'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$AZ_MOCK_LOG"
case "$*" in
  'account show --query tenantId -o tsv') echo 11111111-1111-4111-8111-111111111111 ;;
  'ad signed-in-user show --query id -o tsv') echo 33333333-3333-4333-8333-333333333333 ;;
  'group exists --name '* ) echo false ;;
  'ad app create '* ) echo 22222222-2222-4222-8222-222222222222 ;;
  'ad app show '* ) echo 44444444-4444-4444-8444-444444444444 ;;
  'functionapp cors show '* ) echo https://resources.bizzappshub.com ;;
esac
`, { mode: 0o755 });
    await writeFile(path.join(bin, 'npm'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    await writeFile(path.join(bin, 'zip'), '#!/usr/bin/env bash\ntouch "$2"\n', { mode: 0o755 });
    const log = path.join(temp, 'az.log');
    const output = execFileSync('bash', [path.join(integration, 'provision-cloud-shell.sh')], {
      encoding: 'utf8',
      input: 'CREAR\nnuevo-grupo\nspaincentral\nfuncion-blog123\nblogstorage123\n',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, AZ_MOCK_LOG: log }
    });
    const config = await readFile(path.join(root, 'assets', 'js', 'blog-form-config.js'), 'utf8');
    assert.match(config, /"tenantId": "11111111-1111-4111-8111-111111111111"/);
    assert.match(config, /https:\/\/funcion-blog123\.azurewebsites\.net\/api\/blog-submissions/);
    assert.match(output, /GITHUB_ISSUES_TOKEN/);
    const calls = await readFile(log, 'utf8');
    assert.match(calls, /functionapp deployment source config-zip/);
    assert.doesNotMatch(calls, /GITHUB_ISSUES_TOKEN=/);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
