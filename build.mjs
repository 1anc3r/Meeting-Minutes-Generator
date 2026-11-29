#!/usr/bin/env node
/**
 * 构建脚本：把 CSS / 核心逻辑 / 界面逻辑 / docx 库内联进单个 index.html。
 *
 *   node build.mjs
 *
 * 产物：index.html（可直接双击打开，离线可用，不需要任何服务器）
 */
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src');

const TEMPLATE = join(src, 'template.html');
const OUTPUT = join(root, 'index.html');

/** 内联到 <script> 中的内容不能包含 </script，做一次安全转义 */
function safeScript(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

function read(rel) {
  const p = join(root, rel);
  const text = readFileSync(p, 'utf8');
  return { path: p, text, bytes: statSync(p).size };
}

function kb(n) {
  return (n / 1024).toFixed(0) + ' KB';
}

const template = readFileSync(TEMPLATE, 'utf8');

const parts = {
  '/*__INLINE_CSS__*/': { content: readFileSync(join(src, 'styles.css'), 'utf8'), kind: 'css' },
  '/*__INLINE_DOCX__*/': { content: safeScript(readFileSync(join(root, 'vendor/docx.umd.js'), 'utf8')), kind: 'js' },
  '/*__INLINE_STRINGS__*/': { content: safeScript(readFileSync(join(src, 'strings.js'), 'utf8')), kind: 'js' },
  '/*__INLINE_CORE__*/': { content: readFileSync(join(src, 'core.js'), 'utf8'), kind: 'js' },
  '/*__INLINE_APP__*/': { content: safeScript(readFileSync(join(src, 'app.js'), 'utf8')), kind: 'js' },
  '/*__INLINE_AI__*/': { content: safeScript(readFileSync(join(src, 'ai.js'), 'utf8')), kind: 'js' },
};

let html = template;
const rows = [];

for (const [marker, part] of Object.entries(parts)) {
  if (!html.includes(marker)) {
    console.error(`[build] 模板中缺少占位符 ${marker}`);
    process.exit(1);
  }
  // 用函数形式替换，避免内容里的 $& / $1 被当成替换模式
  html = html.replace(marker, () => part.content);
  rows.push({ marker, kind: part.kind, bytes: Buffer.byteLength(part.content, 'utf8') });
}

const leftovers = html.match(/__INLINE_[A-Z]+__/g);
if (leftovers) {
  console.error('[build] 仍有未替换的占位符:', [...new Set(leftovers)].join(', '));
  process.exit(1);
}

writeFileSync(OUTPUT, html, 'utf8');

console.log('[build] 已生成 ' + OUTPUT);
for (const r of rows) {
  console.log('  ' + r.marker.padEnd(22) + r.kind.padEnd(4) + kb(r.bytes).padStart(8));
}
console.log('  ' + 'index.html'.padEnd(22) + 'html' + kb(statSync(OUTPUT).size).padStart(8));
