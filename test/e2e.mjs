#!/usr/bin/env node
/**
 * 浏览器端到端冒烟测试（无需第三方依赖）：
 * 用 Edge / Chrome 无头模式 + CDP 打开 index.html，模拟真实操作并断言结果。
 *
 *   node test/e2e.mjs
 *
 * 覆盖：必填校验、参会人员标签、主要内容增删改排序、撤销、示例数据、
 *      清空、TXT/DOCX 导出、剪贴板降级、localStorage 恢复、移动端布局、
 *      AI 智能填表（配置 Key → 粘贴 → 解析 → 预览勾选 → 回填 → 撤销、错误提示）、控制台报错。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE_URL = pathToFileURL(join(ROOT, 'index.html')).href;
const PORT = 9411;

const CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];
const BROWSER = CANDIDATES.find((p) => existsSync(p));
if (!BROWSER) {
  console.error('找不到 Edge / Chrome，无法运行端到端测试');
  process.exit(2);
}

const profile = mkdtempSync(join(tmpdir(), 'mmg-e2e-'));
const downloads = join(profile, 'downloads');
mkdirSync(downloads, { recursive: true });

const args = [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
  '--hide-scrollbars',
  '--window-size=1280,960',
  PAGE_URL,
];

const child = spawn(BROWSER, args, { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pollJson(path, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}${path}`);
      if (res.ok) return await res.json();
    } catch (_) {
      /* 还没起来 */
    }
    await sleep(120);
  }
  throw new Error('等待浏览器调试端口超时: ' + path);
}

/* ---------------------------- 极简 CDP 客户端 ---------------------------- */

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, awaitPromise = false) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error('页面脚本异常: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result.value;
  }

  async waitFor(expression, timeout = 5000, label = expression) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try {
        if (await this.eval(`!!(${expression})`)) return true;
      } catch (_) {
        /* 页面可能正在重载 */
      }
      await sleep(80);
    }
    throw new Error('等待超时: ' + label);
  }
}

/* ------------------------------- 断言工具 ------------------------------- */

let pass = 0;
const failures = [];

/** 点击最后一个弹窗的确认按钮（app.js 中确认按钮始终是 .modal-actions 的最后一个） */
const CONFIRM_MODAL = `(function () {
  var modals = document.querySelectorAll('#modalHost .modal');
  if (!modals.length) return false;
  var actions = modals[modals.length - 1].querySelectorAll('.modal-actions .btn');
  if (!actions.length) return false;
  actions[actions.length - 1].click();
  return true;
})()`;

/** 关闭所有打开的弹窗 */
const CLOSE_ALL_MODALS = `(function () {
  var modals = document.querySelectorAll('#modalHost .modal');
  for (var i = 0; i < modals.length; i++) {
    var btns = modals[i].querySelectorAll('.modal-actions .btn');
    if (btns.length) btns[btns.length - 1].click();
  }
})()`;

/** 模拟桌面端「导出」下拉菜单：点开按钮，再点选某种格式（txt / md / docx） */
const EXPORT = (act) =>
  `(function () {
    document.querySelector('#exportBtn').click();
    document.querySelector('[data-act=${act}]').click();
  })()`;

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    failures.push(name + (detail ? ' — ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
  }
}

/* -------------------------------- 主流程 -------------------------------- */

let cdp;
try {
  const targets = await pollJson('/json/list');
  const target = targets.find((t) => t.type === 'page' && t.url.startsWith('file:'));
  if (!target) throw new Error('没有找到打开的页面目标');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  cdp = new CDP(ws);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }).catch(() => {});

  await cdp.waitFor('document.readyState === "complete"', 15000, '页面加载完成');
  await sleep(300);

  console.log('\n[1] 页面初始化');
  check('docx 库已加载', await cdp.eval('typeof window.docx === "object" && !!window.docx.Packer'));
  check('核心逻辑已加载', await cdp.eval('typeof window.MMG === "object" && typeof window.MMG.buildDocx === "function"'));
  check('主要内容默认 1 条', (await cdp.eval('document.querySelectorAll("#mainList .item").length')) === 1);
  check('工作安排默认 1 条', (await cdp.eval('document.querySelectorAll("#taskList .item").length')) === 1);
  check('会议日期已预填（仅日期）', (await cdp.eval('document.querySelector("#datetime").value.length')) === 10);
  check('会议日期控件为 date 类型', (await cdp.eval('document.querySelector("#datetime").type')) === 'date');
  check(
    '主持人、记录人为选填字段',
    await cdp.eval(
      '!!document.querySelector("#host") && !!document.querySelector("#recorder") && document.querySelector("[data-field=host]").textContent.includes("选填") && document.querySelector("[data-field=recorder]").textContent.includes("选填")'
    )
  );
  check(
    '无参会人员时下拉禁用',
    await cdp.eval(
      'document.querySelector("#host").disabled === true && document.querySelector("#host option").textContent === "暂无参会人员" && document.querySelector("#recorder").disabled === true'
    )
  );
  check('导出按钮齐全', (await cdp.eval('document.querySelectorAll("[data-act]").length')) >= 7);
  const exportMenuState = await cdp.eval(`JSON.stringify({
    label: document.querySelector('#exportBtn').textContent.trim(),
    expanded: document.querySelector('#exportBtn').getAttribute('aria-expanded'),
    hidden: document.querySelector('#exportMenu').hidden,
    items: Array.from(document.querySelectorAll('#exportMenu .export-item')).map(function (el) { return el.dataset.act; }).join('|')
  })`);
  const exportMenu = JSON.parse(exportMenuState);
  check('三种导出收进一个「导出」按钮', exportMenu.label === '导出', exportMenuState);
  check('导出菜单默认收起且 aria-expanded=false', exportMenu.hidden === true && exportMenu.expanded === 'false', exportMenuState);
  check('导出菜单含 txt/md/docx 三项', exportMenu.items === 'txt|md|docx', exportMenu.items);
  await cdp.eval('document.querySelector("#exportBtn").click()');
  await sleep(150);
  check(
    '点击「导出」展开菜单',
    await cdp.eval(
      'document.querySelector("#exportMenu").hidden === false && document.querySelector("#exportBtn").getAttribute("aria-expanded") === "true" && document.querySelector("#exportMenu").getBoundingClientRect().height > 0'
    )
  );
  await cdp.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await sleep(150);
  check(
    'Esc 收起菜单并把焦点还给按钮',
    await cdp.eval(
      'document.querySelector("#exportMenu").hidden === true && document.querySelector("#exportBtn").getAttribute("aria-expanded") === "false" && document.activeElement === document.querySelector("#exportBtn")'
    )
  );
  await cdp.eval('document.querySelector("#exportBtn").click()');
  await sleep(150);
  await cdp.eval('document.querySelector("main").click()');
  await sleep(150);
  check('点击菜单以外区域收起', await cdp.eval('document.querySelector("#exportMenu").hidden === true'));
  const headingDefaults = await cdp.eval(
    'Array.from(document.querySelectorAll(".heading-input")).map(function (el) { return el.value; }).join("|")'
  );
  check('三个章节标题可编辑', headingDefaults === '会议基本信息|会议主要内容|后续工作安排', headingDefaults);
  check('默认标题不显示恢复按钮', (await cdp.eval('document.querySelectorAll(".heading-reset:not([hidden])").length')) === 0);
  const taskFieldLabels = await cdp.eval(
    'Array.from(document.querySelectorAll("#taskList .item .field")).map(function (f) { return f.textContent.replace(/\\s+/g, " ").trim(); }).join("|")'
  );
  check(
    '工作安排含标题、负责人',
    taskFieldLabels.includes('标题') && taskFieldLabels.includes('负责人'),
    taskFieldLabels
  );
  check('工作安排已无「备注」', taskFieldLabels.includes('备注') === false, taskFieldLabels);

  console.log('\n[2] 必填校验');
  await cdp.eval(EXPORT('txt'));
  await sleep(200);
  check('未填时出现错误提示', (await cdp.eval('document.querySelectorAll(".field.has-error").length')) >= 3);
  check('未填时 Toast 提示', (await cdp.eval('document.querySelector(".toast") ? document.querySelector(".toast").textContent : ""')).includes('必填'));
  check('未生成下载文件', readdirSync(downloads).length === 0);

  console.log('\n[3] 填写表单');
  await cdp.eval(`
    (function () {
      function set(sel, v) {
        var el = document.querySelector(sel);
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      set('#theme', '周会测试');
      set('#place', 'A 座 501');
      set('#datetime', '2026-11-20');
      var tag = document.querySelector('#tagInput');
      tag.focus();
      tag.value = '张三、李四 张三';
      tag.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      set('#host', '张三');
      set('#recorder', '李四');
      var ta = document.querySelector('#mainList .item textarea');
      ta.value = '第一行内容\\n第二行内容';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      var tt = document.querySelector('#taskList .item input[data-k=title]');
      tt.value = '数据准备';
      tt.dispatchEvent(new Event('input', { bubbles: true }));
      var ti = document.querySelector('#taskList .item textarea[data-k=item]');
      ti.value = '提供历史数据样例\\n含上月流水';
      ti.dispatchEvent(new Event('input', { bubbles: true }));
      var td = document.querySelector('#taskList .item input[data-k=due]');
      td.value = '2026-12-05';
      td.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await sleep(200);
  check('参会人员去重后 2 人', (await cdp.eval('document.querySelectorAll("#attendees .tag").length')) === 2);
  check(
    '主持人、记录人已填写',
    (await cdp.eval('document.querySelector("#host").value + "|" + document.querySelector("#recorder").value')) ===
      '张三|李四'
  );
  check(
    '主持人下拉选项来自参会人员',
    (await cdp.eval(
      'Array.from(document.querySelectorAll("#host option")).map(function (o) { return o.value; }).join("|")'
    )) === '|张三|李四'
  );
  check('人数提示正确', (await cdp.eval('document.querySelector("#attendeesCount").textContent')).includes('2 人'));
  check('校验错误已清除', (await cdp.eval('document.querySelectorAll(".field.has-error").length')) === 0);
  check('内容条目有效', await cdp.eval('document.querySelector("#mainList .item-status").hidden === true'));
  check('工作安排条目有效', await cdp.eval('document.querySelector("#taskList .item-status").hidden === true'));
  check(
    '工作安排内容为多行文本域',
    await cdp.eval(
      '(function(){var t=document.querySelector("#taskList .item textarea[data-k=item]");return !!t&&t.classList.contains("ta")&&t.classList.contains("inp")&&t.rows>=3;})()'
    )
  );
  check(
    '工作安排内容自动撑高',
    (await cdp.eval('document.querySelector("#taskList .item textarea[data-k=item]").offsetHeight')) >= 86
  );
  const taskKeyState = JSON.parse(
    await cdp.eval(`(function(){
      var list = document.querySelector('#taskList');
      var before = list.querySelectorAll('.item').length;
      var ta = document.querySelector('#taskList .item textarea[data-k=item]');
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      var afterEnter = list.querySelectorAll('.item').length;
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
      var items = list.querySelectorAll('.item');
      var added = items.length;
      var focused = document.activeElement === items[added - 1].querySelector('textarea[data-k=item]');
      items[added - 1].querySelector('[data-del]').click();
      var finalCount = list.querySelectorAll('.item').length;
      // 清掉这次删除留下的「撤销」Toast，避免影响后面 [7] 的撤销断言
      Array.from(document.querySelectorAll('.toast')).forEach(function (t) { t.remove(); });
      return JSON.stringify({ before: before, afterEnter: afterEnter, added: added, focused: focused, final: finalCount });
    })()`)
  );
  check('工作安排内容 Enter 只换行不新增条目', taskKeyState.before === 1 && taskKeyState.afterEnter === 1, JSON.stringify(taskKeyState));
  check('工作安排内容 Ctrl+Enter 新增一条', taskKeyState.added === taskKeyState.before + 1, JSON.stringify(taskKeyState));
  check('新增后焦点落在新条目内容框', taskKeyState.focused === true, JSON.stringify(taskKeyState));
  check('删除后恢复 1 条', taskKeyState.final === 1, JSON.stringify(taskKeyState));

  await cdp.eval(`
    (function () {
      var values = { basic: '会议概况', main: '主要议题', tasks: '下一步计划' };
      Object.keys(values).forEach(function (key) {
        var el = document.querySelector('.heading-input[data-heading="' + key + '"]');
        el.value = values[key];
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('blur'));
      });
    })();
  `);
  await sleep(200);
  const customHeadings = await cdp.eval(
    'Array.from(document.querySelectorAll(".heading-input")).map(function (el) { return el.value; }).join("|")'
  );
  check('章节标题已修改', customHeadings === '会议概况|主要议题|下一步计划', customHeadings);
  check('修改后出现 3 个恢复按钮', (await cdp.eval('document.querySelectorAll(".heading-reset:not([hidden])").length')) === 3);

  console.log('\n[4] TXT 导出');
  await cdp.eval(EXPORT('txt'));
  check('选择格式后菜单自动收起', await cdp.eval('document.querySelector("#exportMenu").hidden === true'));
  const txtT0 = Date.now();
  let txtFile = '';
  while (Date.now() - txtT0 < 15000) {
    const files = readdirSync(downloads).filter((f) => f.endsWith('.txt'));
    if (files.length) {
      txtFile = files[0];
      break;
    }
    await sleep(200);
  }
  check('TXT Toast', (await cdp.eval('Array.from(document.querySelectorAll(".toast")).map(t => t.textContent).join("|")')).includes('TXT 已导出'));
  check('TXT 文件已下载', !!txtFile, txtFile || '无 .txt 文件');
  check('TXT 文件名以会议日期开头', txtFile === '20261120_周会测试_会议纪要.txt', txtFile);
  if (txtFile) {
    const txt = (await import('node:fs')).readFileSync(join(downloads, txtFile), 'utf8').replace(/^\uFEFF/, '');
    check('TXT 会议时间只有日期', txt.includes('会议时间：2026-11-20\n'), txt.slice(0, 120));
    check(
      'TXT 在会议地点后输出主持人、记录人',
      txt.includes('会议地点：A 座 501\n主持人：张三\n记录人：李四\n参会人员：张三、李四\n'),
      txt.slice(0, 200)
    );
    check(
      'TXT 待办含事项标题且保留换行',
      txt.includes('1. 数据准备：\n   提供历史数据样例\n   含上月流水\n   截止时间：2026-12-05\n'),
      txt.slice(-200)
    );
    check(
      'TXT 使用自定义章节标题',
      txt.includes('一、会议概况\n') && txt.includes('二、主要议题\n') && txt.includes('三、下一步计划\n'),
      txt.slice(0, 200)
    );
  }

  console.log('\n[5] DOCX 导出');
  await cdp.eval(EXPORT('docx'));
  const t0 = Date.now();
  let docxFile = '';
  while (Date.now() - t0 < 15000) {
    const files = readdirSync(downloads).filter((f) => f.endsWith('.docx'));
    if (files.length) {
      docxFile = files[0];
      break;
    }
    await sleep(200);
  }
  check('DOCX 文件已下载', !!docxFile, docxFile || '无 .docx 文件');
  check('DOCX 文件名符合规则', docxFile === '20261120_周会测试_会议纪要.docx', docxFile);
  check('DOCX 导出 Toast', (await cdp.eval('Array.from(document.querySelectorAll(".toast")).map(t => t.textContent).join("|")')).includes('DOCX 已导出'));
  if (docxFile) {
    const buf = (await import('node:fs')).readFileSync(join(downloads, docxFile));
    check('DOCX 非空且是 ZIP', buf.length > 5000 && buf[0] === 0x50 && buf[1] === 0x4b, buf.length + ' bytes');
  }

  await cdp.eval('document.querySelector(".heading-reset[data-reset-heading=basic]").click()');
  await sleep(200);
  check(
    '恢复按钮还原默认标题',
    (await cdp.eval('document.querySelector(".heading-input[data-heading=basic]").value')) === '会议基本信息'
  );
  check(
    '恢复后按钮隐藏',
    await cdp.eval('document.querySelector(".heading-reset[data-reset-heading=basic]").hidden === true')
  );

  console.log('\n[6] 复制（含降级）');
  await cdp.eval('document.querySelector("[data-act=copy]").click()');
  await sleep(500);
  const copyState = await cdp.eval(`JSON.stringify({
    toast: Array.from(document.querySelectorAll('.toast')).map(t => t.textContent).join('|'),
    modal: !!document.querySelector('.copy-area')
  })`);
  const copyInfo = JSON.parse(copyState);
  check('复制成功或有手动复制框', copyInfo.toast.includes('已复制') || copyInfo.modal, copyState);
  if (copyInfo.modal) {
    await cdp.eval(CLOSE_ALL_MODALS);
    await sleep(150);
  }

  console.log('\n[7] 新增 / 排序 / 删除撤销');
  await cdp.eval('document.querySelector("#addMain").click()');
  await sleep(150);
  check('新增后 2 条', (await cdp.eval('document.querySelectorAll("#mainList .item").length')) === 2);
  await cdp.eval(`
    (function () {
      var ta = document.querySelectorAll('#mainList .item textarea')[1];
      ta.value = '第二条内容';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await cdp.eval('document.querySelectorAll("#mainList .item")[1].querySelector("[data-move=up]").click()');
  await sleep(150);
  check('上移生效', (await cdp.eval('document.querySelectorAll("#mainList .item textarea")[0].value')) === '第二条内容');
  await cdp.eval('document.querySelectorAll("#mainList .item")[0].querySelector("[data-del]").click()');
  await sleep(150);
  check('删除后剩 1 条', (await cdp.eval('document.querySelectorAll("#mainList .item").length')) === 1);
  const undo = await cdp.eval('!!document.querySelector(".toast-action")');
  check('删除后可撤销', undo);
  if (undo) {
    await cdp.eval('document.querySelector(".toast-action").click()');
    await sleep(200);
    check('撤销后恢复 2 条', (await cdp.eval('document.querySelectorAll("#mainList .item").length')) === 2);
  }

  console.log('\n[8] 填充示例');
  await cdp.eval('document.querySelector("[data-act=sample]").click()');
  await sleep(200);
  const hasConfirm = await cdp.eval('!!document.querySelector(".modal")');
  check('非空时二次确认', hasConfirm);
  if (hasConfirm) {
    await cdp.eval(CONFIRM_MODAL);
    await sleep(300);
  }
  check('示例主题', (await cdp.eval('document.querySelector("#theme").value')).includes('财金互动'));
  check('示例 2 议题', (await cdp.eval('document.querySelectorAll("#mainList .item").length')) === 2);
  check('示例 2 待办', (await cdp.eval('document.querySelectorAll("#taskList .item").length')) === 2);
  check('示例 4 位参会人', (await cdp.eval('document.querySelectorAll("#attendees .tag").length')) === 4);
  check(
    '示例含主持人、记录人',
    (await cdp.eval('document.querySelector("#host").value + "|" + document.querySelector("#recorder").value')) ===
      '局长|项目经理'
  );

  console.log('\n[9] 草稿恢复');
  await cdp.eval(`
    (function () {
      var el = document.querySelector('#place');
      el.value = '持久化地点';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      var hh = document.querySelector('#host');
      hh.value = '科长';
      hh.dispatchEvent(new Event('change', { bubbles: true }));
      var rr = document.querySelector('#recorder');
      rr.value = '商务经理';
      rr.dispatchEvent(new Event('change', { bubbles: true }));
      var h = document.querySelector('.heading-input[data-heading=main]');
      h.value = '关于下一阶段重点工作安排的讨论与决议事项汇总';
      h.dispatchEvent(new Event('input', { bubbles: true }));
      h.dispatchEvent(new Event('blur'));
    })();
  `);
  await sleep(600);
  const stored = await cdp.eval('localStorage.getItem("mmg:draft:v1") ? "yes" : "no"');
  check('已写入 localStorage', stored === 'yes');
  await cdp.send('Page.reload', { ignoreCache: false });
  await cdp.waitFor('document.readyState === "complete"', 10000, '刷新完成');
  await sleep(700);
  check('刷新后恢复地点', (await cdp.eval('document.querySelector("#place").value')) === '持久化地点');
  check(
    '刷新后恢复主持人、记录人',
    (await cdp.eval('document.querySelector("#host").value + "|" + document.querySelector("#recorder").value')) ===
      '科长|商务经理'
  );
  await cdp.eval(`
    (function () {
      var tags = document.querySelectorAll('#attendees .tag');
      for (var i = 0; i < tags.length; i += 1) {
        if (tags[i].querySelector('.tag-text').textContent === '科长') {
          tags[i].querySelector('.tag-x').click();
          break;
        }
      }
    })();
  `);
  await sleep(200);
  check('移出参会人员后主持人自动清空', (await cdp.eval('document.querySelector("#host").value')) === '');
  check(
    '刷新后恢复自定义章节标题',
    (await cdp.eval('document.querySelector(".heading-input[data-heading=main]").value')) ===
      '关于下一阶段重点工作安排的讨论与决议事项汇总'
  );
  check('恢复后提示', (await cdp.eval('Array.from(document.querySelectorAll(".toast")).map(t => t.textContent).join("|")')).includes('已恢复'));

  console.log('\n[10] 移动端布局');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await sleep(300);
  const layout = await cdp.eval(`JSON.stringify({
    bar: getComputedStyle(document.querySelector('.mobile-bar')).display,
    actions: getComputedStyle(document.querySelector('.desktop-actions')).display,
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1
  })`);
  const l = JSON.parse(layout);
  check('移动端底部操作栏显示', l.bar === 'flex', layout);
  check('移动端隐藏桌面工具栏', l.actions === 'none', layout);
  check('移动端无横向溢出', l.overflowX === false, layout);
  check(
    '移动端主按钮为复制',
    (await cdp.eval('document.querySelector(".mobile-bar .btn.primary").textContent.trim()')) === '复制到剪贴板' &&
      (await cdp.eval('document.querySelector(".mobile-bar .btn.primary").dataset.act')) === 'copy'
  );
  check(
    '移动端隐藏浮动按钮',
    (await cdp.eval('getComputedStyle(document.querySelector(".ai-fab")).display')) === 'none'
  );
  check(
    '移动端底部操作栏有「AI 填表」按钮',
    (await cdp.eval('document.querySelector("#aiFabMobile").textContent.trim()')) === 'AI 智能填表'
  );
  check('AI 入口 id 不重复', (await cdp.eval('document.querySelectorAll("#aiFab").length')) === 1);
  await cdp.eval('document.querySelector("#aiFabMobile").click()');
  await sleep(400);
  check(
    '移动端「AI 填表」按钮可打开对话框',
    await cdp.eval('(function () { var o = document.querySelector(".ai-overlay"); return !!o && !o.hidden; })()')
  );
  await cdp.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await sleep(300);
  check('移动端 Esc 关闭对话框', await cdp.eval('document.querySelector(".ai-overlay").hidden === true'));
  await cdp.eval('document.querySelector("#mMore").click()');
  await sleep(250);
  check('「更多」弹出动作面板', await cdp.eval('!!document.querySelector(".sheet")'));
  await cdp.eval('document.querySelector(".sheet-item.danger").click()');
  await sleep(350);
  check('面板中清空只弹一层确认框', (await cdp.eval('document.querySelectorAll("#modalHost .modal").length')) === 1);
  check('动作面板已关闭', (await cdp.eval('!document.querySelector(".sheet")')) === true);
  await cdp.eval('document.querySelectorAll("#modalHost .modal .modal-actions .btn")[0].click()');
  await sleep(250);
  check('取消后确认框关闭', (await cdp.eval('!document.querySelector("#modalHost .modal")')) === true);
  await cdp.eval('document.querySelector("#mMore").click()');
  await sleep(250);
  await cdp.eval('document.querySelector(".sheet-item.cancel").click()');
  await sleep(200);
  check('面板可关闭', (await cdp.eval('!document.querySelector(".sheet")')) === true);

  console.log('\n[11] 清空');
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await sleep(200);
  await cdp.eval('document.querySelector("[data-act=clear]").click()');
  await sleep(200);
  check('清空前二次确认', await cdp.eval('!!document.querySelector("#modalHost .modal")'));
  await cdp.eval(CONFIRM_MODAL);
  await sleep(300);
  check('确认后确认框关闭', (await cdp.eval('document.querySelectorAll("#modalHost .modal").length')) === 0);
  check('主题已清空', (await cdp.eval('document.querySelector("#theme").value')) === '');
  check(
    '主持人、记录人已清空',
    (await cdp.eval('document.querySelector("#host").value + "|" + document.querySelector("#recorder").value')) === '|'
  );
  check('参会人员已清空', (await cdp.eval('document.querySelectorAll("#attendees .tag").length')) === 0);
  check(
    '章节标题随清空恢复默认',
    (await cdp.eval(
      'Array.from(document.querySelectorAll(".heading-input")).map(function (el) { return el.value; }).join("|")'
    )) === '会议基本信息|会议主要内容|后续工作安排'
  );
  check('草稿已删除', (await cdp.eval('localStorage.getItem("mmg:draft:v1")')) === null);

  console.log('\n[12] AI 智能填表（fetch 桩）');
  check('浮动按钮存在且位置固定', await cdp.eval('!!document.querySelector("#aiFab") && getComputedStyle(document.querySelector("#aiFab")).position === "fixed"'));
  check(
    '桌面端显示浮动按钮、隐藏移动端 AI 按钮',
    (await cdp.eval('getComputedStyle(document.querySelector(".ai-fab")).display !== "none"')) === true &&
      (await cdp.eval('getComputedStyle(document.querySelector(".mobile-bar")).display')) === 'none'
  );
  check(
    '浮动按钮在底部操作栏之上、弹窗之下',
    await cdp.eval(
      'parseInt(getComputedStyle(document.querySelector("#aiFab")).zIndex, 10) > parseInt(getComputedStyle(document.querySelector(".mobile-bar")).zIndex, 10) && parseInt(getComputedStyle(document.querySelector("#aiFab")).zIndex, 10) < 90'
    )
  );
  await cdp.eval('document.querySelector("#aiFab").click()');
  await cdp.waitFor(
    '(function () { var o = document.querySelector(".ai-overlay"); return o && !o.hidden && o.classList.contains("show"); })()',
    3000,
    'AI 对话框打开'
  );
  check('首次使用先要求配置 Key', await cdp.eval('!!document.querySelector(".ai-overlay #aiKey") && document.querySelector("#aiKey").type === "password"'));
  check(
    '提示文本直发官方接口',
    await cdp.eval(
      'document.querySelector(".ai-overlay .ai-note").textContent.includes("api.deepseek.com")'
    )
  );
  await cdp.eval(`
    (function () {
      var i = document.querySelector('#aiKey');
      i.value = 'sk-short';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      var btns = document.querySelectorAll('.ai-actions .btn');
      btns[btns.length - 1].click();
    })();
  `);
  await sleep(150);
  check('Key 格式不对时给出提示', (await cdp.eval('document.querySelector(".ai-overlay .ai-error").textContent')).includes('格式不正确'));
  await cdp.eval(`
    (function () {
      var i = document.querySelector('#aiKey');
      i.focus();
      i.value = 'sk-e2e-1234567890';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })();
  `);
  await sleep(250);
  check('保存后进入粘贴界面', await cdp.eval('!!document.querySelector("#aiText")'));
  check(
    'Key 写入独立的 localStorage 键',
    (await cdp.eval('(function () { try { return JSON.parse(localStorage.getItem("mmg:ai:v1")).key; } catch (e) { return ""; } })()')) ===
      'sk-e2e-1234567890'
  );
  check(
    '界面只显示打码后的 Key',
    (await cdp.eval('document.querySelector(".ai-keybar").textContent')).includes('sk-e2e…7890') &&
      (await cdp.eval('document.querySelector(".ai-keybar").textContent')).includes('sk-e2e-1234567890') === false
  );
  check('文本为空时解析按钮禁用', (await cdp.eval('document.querySelector("#aiParse").disabled')) === true);

  const aiContent = {
    theme: '客户系统一期验收沟通会',
    datetime: '2026-11-24',
    place: '客户方 3F-301 会议室',
    host: '张伟',
    recorder: '李四',
    attendees: ['张伟', '李娜', '李四'],
    type: '项目推进',
    main: [
      { title: '验收范围', content: '按合同清单验收\n不含二期功能' },
      { title: '遗留问题', content: '登录页文案错误，下周修复' },
    ],
    tasks: [{ title: '补材料', item: '补齐验收材料并发送给客户', owner: '王强', due: '2026-12-10' }],
  };
  const aiBody = JSON.stringify({
    id: 'chatcmpl-e2e',
    object: 'chat.completion',
    choices: [
      { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(aiContent) } },
    ],
  });
  await cdp.eval(`
    window.__aiCalls = [];
    window.fetch = function (url, opts) {
      window.__aiCalls.push({
        url: String(url),
        method: opts && opts.method,
        headers: Object.assign({}, (opts && opts.headers) || {}),
        body: opts && opts.body
      });
      return Promise.resolve(new Response(${JSON.stringify(aiBody)}, {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      }));
    };
    true;
  `);
  await cdp.eval(`
    (function () {
      var ta = document.querySelector('#aiText');
      ta.value = '11 月 24 日在客户方 3F-301 会议室开验收沟通会，张伟主持，李四记录，李娜参加。按合同清单验收，不含二期功能。遗留登录页文案错误，下周修复。王强负责补齐验收材料，12 月 10 日前发出。';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    })();
  `);
  await sleep(200);
  check('「Enter」「Shift+Enter」与输入法回车不触发解析', (await cdp.eval('window.__aiCalls.length')) === 0);
  check('粘贴后显示字数', (await cdp.eval('document.querySelector(".ai-count").textContent')).includes('字'));
  check(
    '粘贴框提示改为 Enter 换行 / Ctrl+Enter 解析',
    (await cdp.eval('document.querySelector(".ai-hint").textContent')).indexOf('「Enter」换行；「Ctrl+Enter」解析') === 0
  );
  await cdp.eval(
    'document.querySelector("#aiText").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))'
  );
  await cdp.waitFor('!!document.querySelector(".ai-group")', 5000, '预览出现');

  const call = await cdp.eval('window.__aiCalls.length ? window.__aiCalls[0] : null');
  check('请求发往 DeepSeek 官方接口', call && call.url === 'https://api.deepseek.com/chat/completions', JSON.stringify(call && call.url));
  check('使用 POST', call && call.method === 'POST');
  const headerNames = call ? Object.keys(call.headers).sort() : [];
  check(
    '只带 Authorization 与 Content-Type 两个请求头',
    headerNames.length === 2 && headerNames[0].toLowerCase() === 'authorization' && headerNames[1].toLowerCase() === 'content-type',
    headerNames.join(',')
  );
  check(
    'Authorization 为 Bearer + 用户 Key',
    call && (call.headers.Authorization || call.headers.authorization) === 'Bearer sk-e2e-1234567890'
  );
  let aiPayload = null;
  try {
    aiPayload = JSON.parse(call.body);
  } catch (_) {
    /* 断言在下面统一报错 */
  }
  check(
    '请求体使用 deepseek-flash + JSON 模式',
    aiPayload &&
      aiPayload.model === 'deepseek-flash' &&
      aiPayload.response_format &&
      aiPayload.response_format.type === 'json_object' &&
      aiPayload.stream === false &&
      aiPayload.temperature === 0.2 &&
      aiPayload.max_tokens === 8192,
    JSON.stringify(aiPayload && { model: aiPayload.model, rf: aiPayload.response_format, stream: aiPayload.stream })
  );
  check(
    '提示词含 json 字样并带上会议原文',
    aiPayload &&
      aiPayload.messages[0].content.includes('json') &&
      aiPayload.messages[1].content.includes('验收沟通会')
  );

  check('预览分为基本信息、主要内容、工作安排三组', (await cdp.eval('document.querySelectorAll(".ai-group").length')) === 3);
  const aiLead = await cdp.eval('document.querySelector(".ai-lead").textContent');
  check('预览提示识别数量', aiLead.includes('7 项会议基本信息') && aiLead.includes('2 条会议主要内容') && aiLead.includes('1 条后续工作安排'), aiLead);
  check(
    '预览默认全选并统计可填入项',
    (await cdp.eval('document.querySelectorAll(".ai-check:not(:disabled):checked").length')) === 10 &&
      (await cdp.eval('document.querySelector("#aiFill").textContent')).includes('（10 项）')
  );
  check(
    '预览展示会议基本信息',
    (await cdp.eval('document.querySelectorAll(".ai-group")[0].textContent')).includes('客户系统一期验收沟通会')
  );
  const aiShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(ROOT, 'test', 'screenshot-ai.png'), Buffer.from(aiShot.data, 'base64'));
  await cdp.eval(`
    (function () {
      var groups = document.querySelectorAll('.ai-group');
      var box = groups[1].querySelectorAll('.ai-check')[1];
      box.checked = false;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    })();
  `);
  await sleep(120);
  check(
    '取消勾选后填入数量同步减少',
    (await cdp.eval('document.querySelector("#aiFill").textContent')).includes('（9 项）')
  );
  await cdp.eval('document.querySelector("#aiFill").click()');
  await sleep(400);
  check('填入后对话框关闭', await cdp.eval('document.querySelector(".ai-overlay").hidden === true && !document.body.classList.contains("modal-open")'));
  check(
    '基本信息已回填',
    (await cdp.eval('document.querySelector("#theme").value')) === '客户系统一期验收沟通会' &&
      (await cdp.eval('document.querySelector("#datetime").value')) === '2026-11-24' &&
      (await cdp.eval('document.querySelector("#place").value')) === '客户方 3F-301 会议室'
  );
  check(
    '主持人、记录人、参会人员已回填',
    (await cdp.eval('document.querySelector("#host").value + "|" + document.querySelector("#recorder").value')) === '张伟|李四' &&
      (await cdp.eval('document.querySelectorAll("#attendees .tag").length')) === 3
  );
  check(
    '只追加勾选的主要内容与工作安排',
    (await cdp.eval('document.querySelectorAll("#mainList .item").length')) === 1 &&
      (await cdp.eval('document.querySelectorAll("#taskList .item").length')) === 1 &&
      (await cdp.eval('document.querySelector("#mainList .item textarea").value')).includes('按合同清单验收')
  );
  check(
    '工作安排带上负责人与截止时间',
    (await cdp.eval('document.querySelector("#taskList .item input[data-k=owner]").value')) === '王强' &&
      (await cdp.eval('document.querySelector("#taskList .item input[data-k=due]").value')) === '2026-12-10'
  );
  check('填入后 Toast 提供撤销', (await cdp.eval('document.querySelectorAll(".toast .toast-action").length')) >= 1);
  await cdp.eval(`
    (function () {
      var btns = document.querySelectorAll('.toast .toast-action');
      if (btns.length) btns[btns.length - 1].click();
    })();
  `);
  await sleep(300);
  check(
    '撤销恢复到填入前',
    (await cdp.eval('document.querySelector("#theme").value')) === '' &&
      (await cdp.eval('document.querySelectorAll("#mainList .item").length')) === 1 &&
      (await cdp.eval('document.querySelector("#mainList .item textarea").value')) === ''
  );

  await cdp.eval('window.fetch = function () { return Promise.reject(new TypeError("Failed to fetch")); }; true;');
  await cdp.eval('document.querySelector("#aiFab").click()');
  await cdp.waitFor('!!document.querySelector("#aiText")', 3000, '再次打开对话框');
  await cdp.eval(`
    (function () {
      var ta = document.querySelector('#aiText');
      ta.value = '随便一段会议记录';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    })();
  `);
  await cdp.waitFor('!!document.querySelector(".ai-error-block")', 4000, '网络错误提示');
  check('网络失败时提示检查网络', (await cdp.eval('document.querySelector(".ai-error-block").textContent')).includes('网络请求失败'));

  await cdp.eval(`
    window.fetch = function () {
      return Promise.resolve(new Response('{"error":{"message":"Authentication Fails"}}', {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      }));
    };
    true;
  `);
  await cdp.eval(
    'document.querySelector("#aiText").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))'
  );
  await cdp.waitFor(
    '!!document.querySelector(".ai-error-block") && document.querySelector(".ai-error-block").textContent.indexOf("Key") > -1',
    4000,
    '401 提示'
  );
  check('401 提示检查 Key', (await cdp.eval('document.querySelector(".ai-error-block").textContent')).includes('API Key 无效'));

  const callsBeforeLong = await cdp.eval('window.__aiCalls.length');
  await cdp.eval(`
    (function () {
      var ta = document.querySelector('#aiText');
      ta.value = '长'.repeat(100001);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#aiParse').click();
    })();
  `);
  await cdp.waitFor('!!document.querySelector(".overlay:not(.ai-overlay)")', 3000, '超长文本确认框');
  check(
    '超长文本先弹确认框',
    (await cdp.eval('document.querySelector(".overlay:not(.ai-overlay) .modal-title").textContent')) === '文本较长'
  );
  check('确认框弹出时没有发请求', (await cdp.eval('window.__aiCalls.length')) === callsBeforeLong);
  await cdp.eval(
    '(function () { var btns = document.querySelectorAll(".overlay:not(.ai-overlay) .modal-actions .btn"); if (btns.length) btns[0].click(); })();'
  );
  await sleep(300);
  check('取消后仍停留在 AI 对话框', await cdp.eval('!document.querySelector(".ai-overlay").hidden && !!document.querySelector("#aiText")'));
  await cdp.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await sleep(300);
  check('Esc 关闭 AI 对话框', await cdp.eval('document.querySelector(".ai-overlay").hidden === true && !document.body.classList.contains("modal-open")'));

  await cdp.send('Page.reload', { ignoreCache: false });
  await cdp.waitFor('document.readyState === "complete"', 10000, '刷新完成');
  await sleep(800);
  await cdp.eval('document.querySelector("#aiFab").click()');
  await cdp.waitFor('!!document.querySelector("#aiText")', 3000, '刷新后直接进入粘贴界面');
  check('刷新后无需重新配置 Key', (await cdp.eval('!!document.querySelector("#aiText") && !!document.querySelector(".ai-keybar")')));
  await cdp.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await sleep(250);

  console.log('\n[13] 截图与控制台');
  await cdp.eval('document.querySelector("[data-act=sample]").click()');
  await sleep(200);
  if (await cdp.eval('!!document.querySelector(".modal")')) {
    await cdp.eval(CONFIRM_MODAL);
    await sleep(400);
  }
  // 等 toast 自动消失，再按整页高度截图，便于人工检查视觉
  await sleep(3200);
  await cdp.eval('window.scrollTo(0, 0)');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 2400, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(ROOT, 'test', 'screenshot-desktop.png'), Buffer.from(shot.data, 'base64'));

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 2600, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  const fit = await cdp.eval(
    'Array.from(document.querySelectorAll("#mainList textarea")).every(function (t) { return t.scrollHeight <= t.clientHeight + 2; })'
  );
  check('窄屏下多行输入框自动撑高', fit === true);
  const shot2 = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(ROOT, 'test', 'screenshot-mobile.png'), Buffer.from(shot2.data, 'base64'));
  await cdp.send('Emulation.clearDeviceMetricsOverride');

  const errors = cdp.events.filter(
    (e) =>
      (e.method === 'Runtime.exceptionThrown') ||
      (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
  );
  check('无 JS 异常 / console.error', errors.length === 0, errors.map((e) => JSON.stringify(e.params).slice(0, 200)).join(' | '));

  console.log(`\n结果：${pass} 项通过，${failures.length} 项失败`);
  if (failures.length) {
    failures.forEach((f) => console.log('  ✗ ' + f));
    process.exitCode = 1;
  }
} catch (err) {
  console.error('\n测试执行失败：', err.message);
  process.exitCode = 1;
} finally {
  try {
    if (cdp) await cdp.send('Browser.close').catch(() => {});
  } catch (_) {
    /* ignore */
  }
  child.kill();
  await sleep(300);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  } catch (_) {
    /* 临时目录清理失败不影响结果 */
  }
}
