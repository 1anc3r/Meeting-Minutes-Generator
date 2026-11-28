#!/usr/bin/env node
/**
 * 核心逻辑单元测试（不依赖浏览器）：
 *   node test/core.test.mjs
 *
 * 覆盖数据归一化、文件名、TXT / Markdown 文本结构，以及 DOCX 能否生成。
 */
import assert from 'node:assert/strict';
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

console.log('\n[4] Markdown');
const md = MMG.buildMarkdown(model);
it('单行大标题无缝拼接', () => assert.ok(md.startsWith('# 云帆 CRM 系统一期需求沟通会会议纪要\n')));
it('章节使用二级标题', () => assert.ok(md.includes('## 一、会议基本信息')));
it('条目用 1. 编号', () => assert.ok(md.includes('1. **需求范围确认**')));
it('多行内容使用硬换行', () => assert.ok(md.includes('   客户确认一期范围 A。\\\n')));
it('待办子项使用 - 列表', () => assert.ok(md.includes('   - 负责人：王强')));
it('待办标题加粗、事项为子项', () => assert.ok(md.includes('1. **数据准备**：\n   输出排期表')));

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

console.log(`\n结果：${pass} 项通过${process.exitCode ? '，存在失败' : ''}`);
