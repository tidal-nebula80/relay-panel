import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generate } from './generate.mjs';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const temporary = await mkdtemp(join(tmpdir(), 'relay-panel-check-'));
try {
  for (const provider of ['new-api', 'openai', 'anthropic', 'deepseek']) {
    const { source } = await generate({ provider, base: 'https://bajie-api.com', name: provider }, join(temporary, provider + '.js'));
    new AsyncFunction(source);
    const htmlScript = source.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    if (!htmlScript) throw Error('Missing dashboard script');
    new Function(htmlScript);
  }
  for (const example of [
    { provider: 'new-api', base: 'https://bajie-api.com', name: '八戒账单', file: 'bajie' },
    { provider: 'openai', name: 'OpenAI账单', file: 'openai' },
    { provider: 'anthropic', name: 'Claude账单', file: 'anthropic' },
    { provider: 'deepseek', name: 'DeepSeek余额', file: 'deepseek' }
  ]) {
    const { source } = await generate(example, join(temporary, example.file + '.js'));
    const committed = await readFile(new URL('../examples/' + example.file + '.js', import.meta.url), 'utf8');
    if (source !== committed) throw Error('Regenerate examples/' + example.file + '.js');
  }
  console.log('Generated Scriptable scripts, dashboard JavaScript and example consistency checked.');
} finally { await rm(temporary, { recursive: true, force: true }); }
