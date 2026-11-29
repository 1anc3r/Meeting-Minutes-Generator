#!/usr/bin/env node
/**
 * 核心逻辑单元测试（不依赖浏览器）：
 *   node test/core.test.mjs
 *
 * 覆盖数据归一化、文件名、TXT / Markdown 文本结构，以及 DOCX 能否生成。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.docx = require('../vendor/docx.umd.js');
const MMG = require('../src/core.js');

let pass = 0;
function it(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  ✓ ' + name);
  } catch (err) {
    console.log('  ✗ ' + name + '\n    ' + err.message);
    process.exitCode = 1;
  }
}

const state = {
  v: 1,
  theme: '云帆 CRM 系统一期需求沟通会',
  datetime: '2026-11-28',
  place: '客户方 3F-301 会议室',
  attendees: ['张伟（客户方）', ' 李娜 ', '王强', '王强', ''],
  type: '其他',
  customType: '供应商洽谈',
  main: [
    { id: 'm1', title: '需求范围确认', content: '客户确认一期范围 A。\n第二行结论。' },
    { id: 'm2', title: '', content: '没有标题的议题。' },
    { id: 'm3', title: '空条目', content: '   ' },
  ],
  tasks: [
    { id: 't1', title: '数据准备', item: '输出排期表', owner: '王强', due: '2026-12-03' },
    { id: 't2', title: '', item: ' ', owner: '', due: '' },
  ],
};

console.log('\n[1] normalize');
const model = MMG.normalize(state);
it('参会人员去空格去重', () => assert.deepEqual(model.attendees, ['张伟（客户方）', '李娜', '王强']));
it('内容为空的条目被过滤', () => assert.equal(model.main.length, 2));
it('事项为空的条目被过滤', () => assert.equal(model.tasks.length, 1));
it('「其他」类型取自定义值', () => assert.equal(model.type, '供应商洽谈'));
it('自定义类型为空时回落为「其他」', () =>
  assert.equal(MMG.normalize({ ...state, customType: '  ' }).type, '其他'));

console.log('\n[2] 会议日期与文件名');
it('带时分的时间只保留日期', () => assert.equal(MMG.formatDate('2026-11-28T14:00'), '2026-11-28'));
it('空格分隔的时间只保留日期', () => assert.equal(MMG.formatDate('2026-11-28 14:00'), '2026-11-28'));
it('纯日期原样返回', () => assert.equal(MMG.formatDate('2026-11-28'), '2026-11-28'));
it('文件名使用「会议日期_主题」', () =>
  assert.equal(MMG.buildFilename(model, 'docx'), '20261128_云帆 CRM 系统一期需求沟通会_会议纪要.docx'));
it('非法字符替换为下划线', () => {
  const name = MMG.buildFilename({ ...model, theme: 'a/b:c*?"<>|d' }, 'txt');
  assert.equal(name, '20261128_a_b_c_d_会议纪要.txt');
});
it('主题过长截断到 40 字', () => {
  const name = MMG.buildFilename({ ...model, theme: '长'.repeat(80) }, 'txt');
  assert.equal(name, '20261128_' + '长'.repeat(40) + '_会议纪要.txt');
});

console.log('\n[3] TXT');
const txt = MMG.buildTxt(model);
const expectedTxt = [
  '云帆 CRM 系统一期需求沟通会会议纪要',
  '',
  '一、会议基本信息',
  '会议主题：云帆 CRM 系统一期需求沟通会',
  '会议时间：2026-11-28',
  '会议地点：客户方 3F-301 会议室',
  '参会人员：张伟（客户方）、李娜、王强',
  '会议类型：供应商洽谈',
  '',
  '二、会议主要内容',
  '1. 需求范围确认：',
  '   客户确认一期范围 A。',
  '   第二行结论。',
  '2. 没有标题的议题。',
  '',
  '三、后续工作安排',
  '1. 数据准备：',
  '   输出排期表',
  '   负责人：王强',
  '   截止时间：2026-12-03',
  '',
].join('\n');
it('TXT 与既定格式一致', () => assert.equal(txt, expectedTxt));
it('TXT 不含 Markdown 符号', () => assert.equal(/[#*`_]{1}/.test(txt), false));
it('无待办时省略第三章', () => {
  const onlyMain = MMG.buildTxt(MMG.normalize({ ...state, tasks: [] }));
  assert.equal(onlyMain.includes('三、后续工作安排'), false);
  assert.equal(onlyMain.endsWith('\n'), true);
});
it('待办无标题时事项直接接编号', () => {
  const noTitle = MMG.buildTxt(
    MMG.normalize({ ...state, tasks: [{ title: '', item: '跟进验收单', owner: '刘洋', due: '2026-12-10' }] })
  );
  assert.ok(noTitle.includes('1. 跟进验收单\n   负责人：刘洋\n'));
  assert.equal(noTitle.includes('事项：'), false);
});
it('待办事项支持多行，续行缩进', () => {
  const multi = MMG.buildTxt(
    MMG.normalize({ ...state, tasks: [{ title: '数据准备', item: '第一行\n第二行', owner: '', due: '' }] })
  );
  assert.ok(multi.includes('1. 数据准备：\n   第一行\n   第二行\n'));
  const noTitleMulti = MMG.buildTxt(
    MMG.normalize({ ...state, tasks: [{ title: '', item: '第一行\n第二行', owner: '', due: '' }] })
  );
  assert.ok(noTitleMulti.includes('1. 第一行\n   第二行\n'));
});

console.log('\n[4] Markdown');
const md = MMG.buildMarkdown(model);
it('单行大标题无缝拼接', () => assert.ok(md.startsWith('# 云帆 CRM 系统一期需求沟通会会议纪要\n')));
it('章节使用二级标题', () => assert.ok(md.includes('## 一、会议基本信息')));
it('条目用 1. 编号', () => assert.ok(md.includes('1. **需求范围确认**')));
it('多行内容使用硬换行', () => assert.ok(md.includes('   客户确认一期范围 A。\\\n')));
it('待办子项使用 - 列表', () => assert.ok(md.includes('   - 负责人：王强')));
it('待办标题加粗、事项为子项', () => assert.ok(md.includes('1. **数据准备**：\n   输出排期表')));
it('待办多行事项使用硬换行', () => {
  const mdMulti = MMG.buildMarkdown(
    MMG.normalize({ ...state, tasks: [{ title: '数据准备', item: '第一行\n第二行', owner: '', due: '' }] })
  );
  assert.ok(mdMulti.includes('1. **数据准备**：\n   第一行\\\n   第二行\n'));
});

console.log('\n[5] DOCX');
const blob = await MMG.buildDocx(model);
const bytes = Buffer.from(await blob.arrayBuffer());
it('生成 ZIP 格式的 docx', () => {
  assert.ok(bytes.length > 5000);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
});
it('MIME 类型正确', () =>
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));

console.log('\n[6] 自定义章节标题');
it('默认章节标题', () =>
  assert.deepEqual(MMG.normalize({}).headings, {
    basic: '会议基本信息',
    main: '会议主要内容',
    tasks: '后续工作安排',
  }));
it('自定义标题去掉空白与自带编号', () => {
  const m = MMG.normalize({
    ...state,
    headings: { basic: ' 一、会议概况 ', main: '', tasks: '下一步计划' },
  });
  assert.deepEqual(m.headings, {
    basic: '会议概况',
    main: '会议主要内容',
    tasks: '下一步计划',
  });
});
it('标题超长截断到 40 字', () => {
  const m = MMG.normalize({ ...state, headings: { basic: '标'.repeat(60) } });
  assert.equal(m.headings.basic, '标'.repeat(40));
});
it('TXT 使用自定义标题', () => {
  const txtCustom = MMG.buildTxt(
    MMG.normalize({ ...state, headings: { basic: '会议概况', main: '讨论事项', tasks: '下一步计划' } })
  );
  assert.ok(txtCustom.includes('一、会议概况\n'));
  assert.ok(txtCustom.includes('二、讨论事项\n'));
  assert.ok(txtCustom.includes('三、下一步计划\n'));
  assert.equal(txtCustom.includes('一、一、'), false);
});
it('Markdown 使用自定义标题', () => {
  const mdCustom = MMG.buildMarkdown(MMG.normalize({ ...state, headings: { basic: '会议概况' } }));
  assert.ok(mdCustom.includes('## 一、会议概况'));
  assert.ok(mdCustom.includes('## 二、会议主要内容'));
});

console.log('\n[7] 主持人 / 记录人');
it('主持人与记录人去空格后保留', () => {
  const m = MMG.normalize({ ...state, host: ' 王局长 ', recorder: ' 李四 ' });
  assert.equal(m.host, '王局长');
  assert.equal(m.recorder, '李四');
});
it('TXT 在会议地点后输出主持人、记录人', () => {
  const txtHost = MMG.buildTxt(MMG.normalize({ ...state, host: '王局长', recorder: '李四' }));
  assert.ok(
    txtHost.includes('会议地点：客户方 3F-301 会议室\n主持人：王局长\n记录人：李四\n参会人员：张伟（客户方）、李娜、王强\n')
  );
});
it('主持人与记录人为空时省略对应行', () => {
  const txtEmpty = MMG.buildTxt(MMG.normalize(state));
  assert.equal(txtEmpty.includes('主持人：'), false);
  assert.equal(txtEmpty.includes('记录人：'), false);
});
it('Markdown 输出主持人、记录人', () => {
  const mdHost = MMG.buildMarkdown(MMG.normalize({ ...state, host: '王局长', recorder: '李四' }));
  assert.ok(mdHost.includes('- **主持人**：王局长\n- **记录人**：李四\n- **参会人员**：'));
});

console.log('\n[8] AI 智能填表');

const aiRaw = {
  theme: '  客户系统一期验收沟通  ',
  datetime: '2026年12月3日',
  place: '',
  host: '张伟',
  recorder: '李四',
  attendees: '张伟、李娜、李四',
  type: '需求调研',
  main: [
    { title: '验收范围', content: '按合同清单验收\n不含二期功能' },
    { title: '只有标题的一条' },
    '纯字符串的一条议题',
  ],
  tasks: [
    { title: '补材料', item: '补齐验收材料', owner: '王强', due: '2026-12-10' },
    { item: '没有负责人也没有截止时间' },
    { title: '只有标题的任务' },
  ],
};

it('构造的 messages 含 system 与 user 两条', () => {
  const msgs = MMG.aiMessages('会议记录原文');
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, 'system');
  assert.equal(msgs[1].role, 'user');
});
it('system 提示词里出现 json 与全部字段名', () => {
  const system = MMG.aiMessages('x')[0].content;
  assert.ok(system.includes('json'));
  ['theme', 'datetime', 'place', 'host', 'recorder', 'attendees', 'type', 'main', 'tasks'].forEach((k) =>
    assert.ok(system.includes(`"${k}"`), k)
  );
});
it('原文放进 user 消息，空文本不报错', () => {
  assert.ok(MMG.aiMessages('第一季度经营分析会')[1].content.includes('第一季度经营分析会'));
  assert.ok(MMG.aiMessages('   ')[1].content.includes('<会议记录>'));
});
it('提示词带上传入的今日日期与星期', () => {
  const system = MMG.aiMessages('x', { today: '2026-11-25' })[0].content;
  assert.ok(system.includes('2026-11-25'));
  assert.ok(system.includes('星期三'));
});

it('解析裸 JSON 并归一化字段', () => {
  const p = MMG.aiParseResponse(JSON.stringify(aiRaw));
  assert.equal(p.fields.theme, '客户系统一期验收沟通');
  assert.equal(p.fields.datetime, '2026-12-03');
  assert.equal(p.fields.place, '');
  assert.deepEqual(p.fields.attendees, ['张伟', '李娜', '李四']);
});
it('兼容 ```json 代码块与前后多余文字', () => {
  const p1 = MMG.aiParseResponse('```json\n' + JSON.stringify(aiRaw) + '\n```');
  assert.equal(p1.fields.theme, '客户系统一期验收沟通');
  const p2 = MMG.aiParseResponse('好的，结果如下：' + JSON.stringify(aiRaw) + ' 请查收。');
  assert.equal(p2.fields.host, '张伟');
});
it('空内容与非 JSON 内容抛出可读错误', () => {
  assert.throws(() => MMG.aiParseResponse(''), /没有返回内容/);
  assert.throws(() => MMG.aiParseResponse('抱歉，我无法完成'), /不是 JSON/);
  assert.throws(() => MMG.aiParseResponse('{不是合法 json'), /无法解析/);
});
it('枚举之外的会议类型归到「其他」并保留原文', () => {
  const p = MMG.aiParseResponse(JSON.stringify(aiRaw));
  assert.equal(p.fields.type, '其他');
  assert.equal(p.fields.customType, '需求调研');
});
it('主持人、记录人自动补进参会人员且不重复', () => {
  const p = MMG.aiParseResponse(JSON.stringify({ ...aiRaw, attendees: ['李娜'] }));
  assert.equal(p.fields.attendees[0], '张伟');
  assert.ok(p.fields.attendees.includes('李四'));
  assert.equal(p.fields.attendees.filter((x) => x === '李娜').length, 1);
});
it('日期接受中文写法，非法日期留空', () => {
  const p = MMG.aiParseResponse(JSON.stringify({ datetime: '2026年2月30日', tasks: [{ item: 'x', due: '2026/12/3' }] }));
  assert.equal(p.fields.datetime, '');
  assert.equal(p.tasks[0].due, '2026-12-03');
});
it('main 的三种写法都能收下，只有标题时标题转正文', () => {
  const p = MMG.aiParseResponse(JSON.stringify(aiRaw));
  assert.equal(p.main.length, 3);
  assert.equal(p.main[1].title, '');
  assert.equal(p.main[1].content, '只有标题的一条');
  assert.equal(p.main[2].title, '');
  assert.equal(p.main[2].content, '纯字符串的一条议题');
});
it('tasks 缺负责人 / 截止时间时留空，只有标题时标题转事项', () => {
  const p = MMG.aiParseResponse(JSON.stringify(aiRaw));
  assert.equal(p.tasks.length, 3);
  assert.equal(p.tasks[0].owner, '王强');
  assert.equal(p.tasks[0].due, '2026-12-10');
  assert.equal(p.tasks[1].owner, '');
  assert.equal(p.tasks[1].due, '');
  assert.equal(p.tasks[2].item, '只有标题的任务');
});
it('统计只算有内容的字段，总数等于三部分之和', () => {
  const p = MMG.aiParseResponse(JSON.stringify(aiRaw));
  assert.equal(p.counts.fields, 6); // theme/datetime/host/recorder/attendees/type，place 为空
  assert.equal(p.counts.main, 3);
  assert.equal(p.counts.tasks, 3);
  assert.equal(p.counts.total, 12);
});

it('预览计划按固定顺序给出七个字段并标出空值', () => {
  const plan = MMG.aiPlan(MMG.aiParseResponse(JSON.stringify(aiRaw)));
  assert.deepEqual(plan.fields.map((f) => f.key), ['theme', 'datetime', 'place', 'host', 'recorder', 'attendees', 'type']);
  assert.equal(plan.fields.find((f) => f.key === 'place').empty, true);
  assert.equal(plan.fields.find((f) => f.key === 'attendees').value, '张伟、李娜、李四');
  assert.equal(plan.fields.find((f) => f.key === 'type').value, '其他（需求调研）');
  assert.equal(plan.main.length, 3);
  assert.equal(plan.tasks.length, 3);
});

it('合并模式：字段只覆盖识别到的，列表追加到末尾', () => {
  const parsed = MMG.aiParseResponse(JSON.stringify(aiRaw));
  const before = MMG.normalize(state);
  const out = MMG.aiMerge(before, parsed, { mode: 'merge' });
  assert.equal(out.state.place, before.place); // 模型没给 place，保留原值
  assert.equal(out.state.theme, '客户系统一期验收沟通');
  assert.equal(out.state.main.length, before.main.length + 3);
  assert.equal(out.state.tasks.length, before.tasks.length + 3);
  assert.equal(out.applied.main, 3);
  assert.equal(out.applied.tasks, 3);
  assert.equal(out.state.main[before.main.length].content, '按合同清单验收\n不含二期功能');
});
it('合并时待办 id 重新生成，不会与已有条目冲突', () => {
  const parsed = MMG.aiParseResponse(JSON.stringify(aiRaw));
  const before = MMG.normalize(state);
  const out = MMG.aiMerge(before, parsed, { mode: 'merge' });
  const ids = out.state.main.map((m) => m.id).concat(out.state.tasks.map((t) => t.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.notEqual(out.state.main[0].id, before.main[0].id);
});
it('只勾选部分条目时，未勾选的字段与条目保持原样', () => {
  const parsed = MMG.aiParseResponse(JSON.stringify(aiRaw));
  const before = MMG.normalize(state);
  const out = MMG.aiMerge(before, parsed, { mode: 'merge', picked: ['f:theme', 'm:0'] });
  assert.equal(out.state.theme, '客户系统一期验收沟通');
  assert.equal(out.state.tasks.length, before.tasks.length);
  assert.equal(out.state.main.length, before.main.length + 1);
  assert.equal(out.applied.fields, 1);
});
it('覆盖模式：列表整体替换', () => {
  const parsed = MMG.aiParseResponse(JSON.stringify(aiRaw));
  const out = MMG.aiMerge(MMG.normalize(state), parsed, { mode: 'replace' });
  assert.equal(out.state.main.length, 3);
  assert.equal(out.state.tasks.length, 3);
  assert.equal(out.mode, 'replace');
});
it('覆盖模式下模型没给条目时留一条空行', () => {
  const parsed = MMG.aiParseResponse(JSON.stringify({ theme: 'x' }));
  const out = MMG.aiMerge(MMG.normalize(state), parsed, { mode: 'replace' });
  assert.equal(out.state.main.length, 1);
  assert.equal(out.state.main[0].content, '');
  assert.equal(out.state.tasks.length, 1);
  assert.equal(out.state.tasks[0].item, '');
});
it('合并不修改传入的 state，便于撤销', () => {
  const parsed = MMG.aiParseResponse(JSON.stringify(aiRaw));
  const before = MMG.normalize(state);
  const snapshot = JSON.stringify(before);
  const out = MMG.aiMerge(before, parsed, { mode: 'merge' });
  assert.equal(JSON.stringify(before), snapshot);
  assert.notEqual(out.state, before);
});

/* ------------------------------------------------------------------ *
 * [9] 界面文案：strings.js 与 template.html 的 data-t 绑定
 * ------------------------------------------------------------------ */
const Strings = require('../src/strings.js');
const templateHtml = readFileSync(new URL('../src/template.html', import.meta.url), 'utf8');

function lookup(obj, key) {
  return key.split('.').reduce((cur, part) => (cur == null ? undefined : cur[part]), obj);
}

it('fill() 替换 {占位符}', () => {
  assert.equal(Strings.fill('已添加 {n} 人', { n: 3 }), '已添加 3 人');
  assert.equal(Strings.fill('无占位符', {}), '无占位符');
});

it('template.html 里每个 data-t* 绑定都能在 strings.js 找到', () => {
  const re = /data-t(?:-ph|-title|-aria|-content)?="([^"]+)"/g;
  const missing = [];
  for (const m of templateHtml.matchAll(re)) {
    const value = lookup(Strings.S, m[1]);
    if (typeof value !== 'string' || !value) missing.push(m[1]);
  }
  assert.deepEqual(missing, []);
});

it('template.html 不再硬编码界面文字', () => {
  const stripped = templateHtml
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const textNodes = stripped
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /[\u4e00-\u9fa5]/.test(s));
  assert.deepEqual(textNodes, []);
});

console.log(`\n结果：${pass} 项通过${process.exitCode ? '，存在失败' : ''}`);
