/*
 * core.js — 与 DOM 无关的纯逻辑：数据归一化、TXT / Markdown / DOCX 生成。
 * 浏览器中挂到 window.MMG；Node 中可用于单元测试（module.exports）。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MMG = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 常量
   * ------------------------------------------------------------------ */

  // 文件名非法字符（Windows / macOS / Linux 并集）+ 控制字符
  var ILLEGAL_FILENAME = /[\/\\:*?"<>|\u0000-\u001f\u007f]/g;

  // 三个章节标题的默认值（导出时自动加「一、二、三、」编号）
  var DEFAULT_HEADINGS = {
    basic: '会议基本信息',
    main: '会议主要内容',
    tasks: '后续工作安排'
  };
  var HEADING_KEYS = ['basic', 'main', 'tasks'];
  var MAX_HEADING_LENGTH = 40;
  // 用户自己输入的「一、」「二．」等编号，导出时由程序统一生成，先去掉
  var LEADING_ORDINAL = /^[一二三四五六七八九十百]+[、.．]\s*/;

  var FONT_TITLE = '方正小标宋简体'; // 大标题：二号
  var FONT_HEADING = '方正黑体简体'; // 一级标题：三号
  var FONT_BODY = '仿宋'; // 正文：四号
  var FONT_SONG = '宋体'; // 页脚页码

  // docx 的字号单位是“半磅”：二号 22pt=44，三号 16pt=32，四号 14pt=28
  var SIZE_TITLE = 44;
  var SIZE_HEADING = 32;
  var SIZE_BODY = 28;

  // docx 的缩进单位是 twip（1/20 磅）：2 字符 = 2 × 字号磅值 × 20
  var INDENT_HEADING = 2 * 16 * 20; // 640
  var INDENT_BODY = 2 * 14 * 20; // 560

  var LINE_SINGLE = { line: 240, lineRule: 'auto' };

  var MM_PER_TWIP = 1440 / 25.4; // 1 mm ≈ 56.6929 twip

  /* ------------------------------------------------------------------ *
   * 基础工具
   * ------------------------------------------------------------------ */

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function todayStamp() {
    var d = new Date();
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }

  /** 会议时间只取日期：'YYYY-MM-DDTHH:mm' / 'YYYY-MM-DD HH:mm' -> 'YYYY-MM-DD' */
  function formatDate(value) {
    var v = String(value || '').trim();
    var m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[1] + '-' + m[2] + '-' + m[3] : v;
  }

  /** 从会议时间取 YYYYMMDD；缺失则取今天 */
  function dateStamp(datetime) {
    var v = String(datetime || '').trim();
    var m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + m[2] + m[3];
    return todayStamp();
  }

  /** “其他”类型优先取自定义值 */
  function resolveType(state) {
    var t = String((state && state.type) || '').trim();
    if (t === '其他') {
      var custom = String((state && state.customType) || '').trim();
      return custom || '其他';
    }
    return t;
  }

  function cleanLines(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map(function (line) {
        return line.replace(/\s+$/, '');
      })
      .join('\n')
      .replace(/^\n+|\n+$/g, '');
  }

  /**
   * 章节标题清洗：合并空白、去掉用户自己输入的「一、」编号（编号由导出统一生成），
   * 空值回退默认标题。
   */
  function normalizeHeadings(raw) {
    var out = defaultHeadings();
    if (!raw || typeof raw !== 'object') return out;
    HEADING_KEYS.forEach(function (key) {
      var text = String(raw[key] == null ? '' : raw[key])
        .replace(/\s+/g, ' ')
        .trim()
        .replace(LEADING_ORDINAL, '')
        .trim()
        .slice(0, MAX_HEADING_LENGTH)
        .trim();
      if (text) out[key] = text;
    });
    return out;
  }

  function defaultHeadings() {
    return {
      basic: DEFAULT_HEADINGS.basic,
      main: DEFAULT_HEADINGS.main,
      tasks: DEFAULT_HEADINGS.tasks
    };
  }

  /* ------------------------------------------------------------------ *
   * 归一化：把界面状态变成导出模型（去空、去空格、重新编号）
   * ------------------------------------------------------------------ */

  function normalize(state) {
    var s = state || {};
    var main = (Array.isArray(s.main) ? s.main : [])
      .map(function (it) {
        return {
          title: String((it && it.title) || '').trim(),
          content: cleanLines((it && it.content) || '').trim()
        };
      })
      .filter(function (it) {
        return it.content.length > 0; // 内容为空 = 空条目，导出时忽略
      });

    var tasks = (Array.isArray(s.tasks) ? s.tasks : [])
      .map(function (it) {
        return {
          title: String((it && it.title) || '').trim(),
          item: cleanLines((it && it.item) || '').trim(),
          owner: String((it && it.owner) || '').trim(),
          due: formatDate(it && it.due)
        };
      })
      .filter(function (it) {
        return it.item.length > 0; // 事项为空 = 空条目，导出时忽略
      });

    // 参会人员：去空格 + 去重（保持首次出现的顺序），导出时以「、」连接
    var attendees = [];
    (Array.isArray(s.attendees) ? s.attendees : []).forEach(function (name) {
      var clean = String(name || '').trim();
      if (clean && attendees.indexOf(clean) === -1) attendees.push(clean);
    });

    return {
      theme: String(s.theme || '').trim(),
      datetime: formatDate(s.datetime),
      place: String(s.place || '').trim(),
      host: String(s.host || '').trim(),
      recorder: String(s.recorder || '').trim(),
      attendees: attendees,
      type: resolveType(s),
      headings: normalizeHeadings(s.headings),
      main: main,
      tasks: tasks
    };
  }

  /* ------------------------------------------------------------------ *
   * 文件名
   * ------------------------------------------------------------------ */

  function buildFilename(model, ext) {
    var theme = String(model.theme || '未命名会议')
      .replace(ILLEGAL_FILENAME, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    if (!theme) theme = '未命名会议';
    // 命名规则：会议日期_会议主题_会议纪要.ext
    return dateStamp(model.datetime) + '_' + theme + '_会议纪要.' + ext;
  }

  /* ------------------------------------------------------------------ *
   * TXT / 复制到剪贴板
   * ------------------------------------------------------------------ */

  function buildTxt(model) {
    var headings = normalizeHeadings(model.headings);
    var lines = [];
    lines.push(model.theme + '会议纪要');
    lines.push('');

    lines.push('一、' + headings.basic);
    lines.push('会议主题：' + model.theme);
    lines.push('会议时间：' + formatDate(model.datetime));
    lines.push('会议地点：' + model.place);
    if (model.host) lines.push('主持人：' + model.host);
    if (model.recorder) lines.push('记录人：' + model.recorder);
    lines.push('参会人员：' + model.attendees.join('、'));
    if (model.type) lines.push('会议类型：' + model.type);

    if (model.main.length) {
      lines.push('');
      lines.push('二、' + headings.main);
      model.main.forEach(function (it, i) {
        var contentLines = it.content.split('\n');
        if (it.title) {
          lines.push(i + 1 + '. ' + it.title + '：');
          contentLines.forEach(function (line) {
            lines.push('   ' + line);
          });
        } else {
          lines.push(i + 1 + '. ' + contentLines[0]);
          contentLines.slice(1).forEach(function (line) {
            lines.push('   ' + line);
          });
        }
      });
    }

    if (model.tasks.length) {
      lines.push('');
      lines.push('三、' + headings.tasks);
      model.tasks.forEach(function (t, i) {
        var itemLines = String(t.item).split('\n');
        // 有事项标题：编号行写标题，事项作为子项；没有标题：编号行写事项首行，其余行缩进续写
        if (t.title) {
          lines.push(i + 1 + '. ' + t.title + '：');
          itemLines.forEach(function (line) {
            lines.push('   ' + line);
          });
        } else {
          lines.push(i + 1 + '. ' + itemLines[0]);
          itemLines.slice(1).forEach(function (line) {
            lines.push('   ' + line);
          });
        }
        if (t.owner) lines.push('   负责人：' + t.owner);
        if (t.due) lines.push('   截止时间：' + t.due);
      });
    }

    return lines.join('\n').replace(/\s+$/, '') + '\n';
  }

  /* ------------------------------------------------------------------ *
   * Markdown
   * ------------------------------------------------------------------ */

  /**
   * Markdown 列表项里的多行内容需要「硬换行」，否则渲染时会被合并成一段。
   * 用行尾反斜杠（CommonMark / GFM 硬换行语法），比行尾两个空格更不容易被编辑器吞掉。
   */
  function pushMdContent(out, text, indent) {
    var arr = String(text).split('\n');
    arr.forEach(function (line, i) {
      var hardBreak = i < arr.length - 1 ? '\\' : '';
      out.push(indent + line + hardBreak);
    });
  }

  function buildMarkdown(model) {
    var headings = normalizeHeadings(model.headings);
    var lines = [];
    lines.push('# ' + model.theme + '会议纪要');
    lines.push('');

    lines.push('## 一、' + headings.basic);
    lines.push('');
    lines.push('- **会议主题**：' + model.theme);
    lines.push('- **会议时间**：' + formatDate(model.datetime));
    lines.push('- **会议地点**：' + model.place);
    if (model.host) lines.push('- **主持人**：' + model.host);
    if (model.recorder) lines.push('- **记录人**：' + model.recorder);
    lines.push('- **参会人员**：' + model.attendees.join('、'));
    if (model.type) lines.push('- **会议类型**：' + model.type);
    lines.push('');

    if (model.main.length) {
      lines.push('## 二、' + headings.main);
      lines.push('');
      model.main.forEach(function (it, i) {
        var contentLines = it.content.split('\n');
        if (it.title) {
          lines.push(i + 1 + '. **' + it.title + '**：');
          pushMdContent(lines, it.content, '   ');
        } else {
          var first = contentLines[0];
          var rest = contentLines.slice(1).join('\n');
          lines.push(i + 1 + '. ' + first + (rest ? '\\' : ''));
          if (rest) pushMdContent(lines, rest, '   ');
        }
      });
      lines.push('');
    }

    if (model.tasks.length) {
      lines.push('## 三、' + headings.tasks);
      lines.push('');
      model.tasks.forEach(function (t, i) {
        var itemLines = String(t.item).split('\n');
        if (t.title) {
          lines.push(i + 1 + '. **' + t.title + '**：');
          pushMdContent(lines, t.item, '   ');
        } else {
          var first = itemLines[0];
          var rest = itemLines.slice(1).join('\n');
          lines.push(i + 1 + '. ' + first + (rest ? '\\' : ''));
          if (rest) pushMdContent(lines, rest, '   ');
        }
        if (t.owner) lines.push('   - 负责人：' + t.owner);
        if (t.due) lines.push('   - 截止时间：' + t.due);
      });
      lines.push('');
    }

    return lines.join('\n').replace(/\s+$/, '') + '\n';
  }

  /* ------------------------------------------------------------------ *
   * DOCX（固定公文模板：A4 / 公文页边距 / 单倍行距 / 首行缩进 2 字符）
   * ------------------------------------------------------------------ */

  function buildDocx(model) {
    var headings = normalizeHeadings(model.headings);
    var d = (typeof globalThis !== 'undefined' && globalThis.docx) || (typeof window !== 'undefined' ? window.docx : null);
    if (!d || !d.Document || !d.Packer) {
      return Promise.reject(new Error('docx 库未加载'));
    }

    var Document = d.Document;
    var Packer = d.Packer;
    var Paragraph = d.Paragraph;
    var TextRun = d.TextRun;
    var Footer = d.Footer;
    var AlignmentType = d.AlignmentType;
    var PageNumber = d.PageNumber;
    var convertMillimetersToTwip = d.convertMillimetersToTwip;

    function mm(v) {
      return convertMillimetersToTwip ? convertMillimetersToTwip(v) : Math.round(v * MM_PER_TWIP);
    }

    function font(name) {
      return { ascii: name, eastAsia: name, hAnsi: name, cs: name };
    }

    function run(text, options) {
      var opts = options || {};
      return new TextRun({
        text: text,
        font: font(opts.font || FONT_BODY),
        size: opts.size || SIZE_BODY,
        bold: !!opts.bold
      });
    }

    function para(children, options) {
      var opts = options || {};
      var indent = opts.indent === undefined ? INDENT_BODY : opts.indent;
      var pOpts = {
        children: children,
        spacing: opts.spacing || LINE_SINGLE
      };
      if (opts.align) pOpts.alignment = opts.align;
      if (indent) pOpts.indent = { firstLine: indent };
      return new Paragraph(pOpts);
    }

    function heading(text) {
      return para([run(text, { font: FONT_HEADING, size: SIZE_HEADING })], { indent: INDENT_HEADING });
    }

    var children = [];

    // 大标题：主题 / 会议纪要 两行，二号方正小标宋，居中，不缩进
    children.push(
      para([run(model.theme, { font: FONT_TITLE, size: SIZE_TITLE })], { align: AlignmentType.CENTER, indent: 0 })
    );
    children.push(
      para([run('会议纪要', { font: FONT_TITLE, size: SIZE_TITLE })], { align: AlignmentType.CENTER, indent: 0 })
    );
    // 标题与正文之间留 1 行
    children.push(para([]));

    // 一、会议基本信息
    children.push(heading('一、' + headings.basic));
    children.push(para([run('会议主题：' + model.theme)]));
    children.push(para([run('会议时间：' + formatDate(model.datetime))]));
    children.push(para([run('会议地点：' + model.place)]));
    if (model.host) children.push(para([run('主持人：' + model.host)]));
    if (model.recorder) children.push(para([run('记录人：' + model.recorder)]));
    children.push(para([run('参会人员：' + model.attendees.join('、'))]));
    if (model.type) children.push(para([run('会议类型：' + model.type)]));

    // 二、会议主要内容
    if (model.main.length) {
      children.push(heading('二、' + headings.main));
      model.main.forEach(function (it, i) {
        var contentLines = it.content.split('\n');
        if (it.title) {
          children.push(para([run(i + 1 + '. ' + it.title + '：', { bold: true })]));
          contentLines.forEach(function (line) {
            children.push(para([run(line)]));
          });
        } else {
          children.push(para([run(i + 1 + '. ' + contentLines[0])]));
          contentLines.slice(1).forEach(function (line) {
            children.push(para([run(line)]));
          });
        }
      });
    }

    // 三、后续工作安排
    if (model.tasks.length) {
      children.push(heading('三、' + headings.tasks));
      model.tasks.forEach(function (t, i) {
        var itemLines = String(t.item).split('\n');
        if (t.title) {
          children.push(para([run(i + 1 + '. ' + t.title + '：', { bold: true })]));
          itemLines.forEach(function (line) {
            children.push(para([run(line)]));
          });
        } else {
          children.push(para([run(i + 1 + '. ' + itemLines[0], { bold: true })]));
          itemLines.slice(1).forEach(function (line) {
            children.push(para([run(line)]));
          });
        }
        if (t.owner) children.push(para([run('负责人：' + t.owner)]));
        if (t.due) children.push(para([run('截止时间：' + t.due)]));
      });
    }

    // 页脚：— X —，宋体四号，居中
    var footer = new Footer({
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: LINE_SINGLE,
          children: [
            new TextRun({
              children: ['— ', PageNumber.CURRENT, ' —'],
              font: font(FONT_SONG),
              size: SIZE_BODY
            })
          ]
        })
      ]
    });

    var doc = new Document({
      creator: '会议纪要工具',
      title: model.theme + '会议纪要',
      description: '由会议纪要工具本地生成',
      styles: {
        default: {
          document: {
            run: { font: font(FONT_BODY), size: SIZE_BODY },
            paragraph: { spacing: LINE_SINGLE }
          }
        }
      },
      sections: [
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838 }, // A4（twip）
              margin: {
                top: mm(37),
                bottom: mm(35),
                left: mm(28),
                right: mm(26)
              }
            }
          },
          footers: { default: footer },
          children: children
        }
      ]
    });

    return Packer.toBlob(doc);
  }

  /* ------------------------------------------------------------------ *
   * AI 智能填表（纯逻辑：提示词、结果解析、预览计划、合并。网络与 DOM 在 ai.js）
   * ------------------------------------------------------------------ */

  var AI_MAX_TEXT = 100000; // 超过此长度提示用户确认，不截断
  var AI_TYPES = ['客户交流', '项目推进', '内部讨论', '其他'];
  var AI_MAX_MAIN = 30;
  var AI_MAX_TASKS = 30;
  var AI_FIELD_LABELS = {
    theme: '会议主题',
    datetime: '会议时间',
    place: '会议地点',
    host: '主持人',
    recorder: '记录人',
    attendees: '参会人员',
    type: '会议类型'
  };
  var AI_FIELD_KEYS = ['theme', 'datetime', 'place', 'host', 'recorder', 'attendees', 'type'];
  var WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  var aiIdSeed = 0;
  function aiId(prefix) {
    aiIdSeed += 1;
    return prefix + Date.now().toString(36) + aiIdSeed.toString(36);
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function weekdayOf(dateStr) {
    var m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return WEEKDAYS[d.getDay()] || '';
  }

  /** 构造发送给模型的 messages；prompt 中必须出现「json」，否则 JSON 模式可能返回空内容 */
  function aiMessages(text, opts) {
    var o = opts || {};
    var today = /^\d{4}-\d{2}-\d{2}$/.test(String(o.today || '')) ? o.today : todayISO();
    var weekday = o.weekday || weekdayOf(today);
    var body = String(text == null ? '' : text).trim();

    var system = [
      '你是会议纪要整理助手。把用户提供的会议记录整理成结构化数据，只输出一个 json 对象。',
      '',
      'json 对象的字段（键名固定，不要输出其他字段）：',
      '{',
      '  "theme": "会议主题",',
      '  "datetime": "YYYY-MM-DD",',
      '  "place": "会议地点",',
      '  "host": "主持人",',
      '  "recorder": "记录人",',
      '  "attendees": ["参会人员1", "参会人员2"],',
      '  "type": "客户交流 或 项目推进 或 内部讨论 或 其他，无法判断时为空字符串",',
      '  "main": [{"title": "小标题，不超过 12 字", "content": "讨论内容"}],',
      '  "tasks": [{"title": "工作事项，不超过 12 字", "item": "具体要做的事", "owner": "负责人", "due": "YYYY-MM-DD"}]',
      '}',
      '',
      '规则：',
      '1. 只提取原文明确出现的信息。原文没有的字段一律留空字符串 ""，数组留空 []，绝不能猜测或编造。',
      '2. 会议时间、截止时间必须换算成绝对日期 YYYY-MM-DD。今天是 ' + today + '（' + weekday + '）；出现「下周三」「月底前」「两周后」等相对说法时据此换算，无法确定就留空。',
      '3. "type" 只能是 客户交流 / 项目推进 / 内部讨论 / 其他 之一；原文没有明确说明会议性质时留空字符串。',
      '4. "attendees" 写参会人员的姓名或「姓名（单位）」，按原文拆分，不要重复；"host"、"recorder" 若能从原文判断，必须同时出现在 attendees 中。',
      '5. "main" 按原文讨论顺序整理，一条对应一个议题或一类结论；content 可以有多行，用 \\n 分隔。把口语整理成书面语，但不得改变原意、不得添加原文没有的事实。',
      '6. "tasks" 只收录原文明确安排出去的后续工作；没有明确负责人时 owner 留空，没有明确时间时 due 留空。',
      '7. 输出必须是合法 json，不要加 ```json 代码块，不要输出 JSON 以外的任何文字。'
    ].join('\n');

    var user = '以下是一次会议的记录原文，请按要求整理成 json：\n\n<会议记录>\n' + body + '\n</会议记录>';

    return [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ];
  }

  function aiClean(v, max) {
    if (v == null || typeof v === 'object') return '';
    return String(v).replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function aiCleanMultiline(v, max) {
    if (v == null || typeof v === 'object') return '';
    return String(v)
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(function (line) { return line.replace(/\s+$/, ''); })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, max);
  }

  /** 只接受真实存在的 YYYY-MM-DD；模型可能返回「2026年12月3日」等写法，一并兼容 */
  function aiDate(v) {
    var s = aiClean(v, 40);
    var m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
    if (!m) return '';
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
    return y + '-' + pad2(mo) + '-' + pad2(d);
  }

  function aiPeople(v) {
    var arr = [];
    if (Array.isArray(v)) arr = v.slice(0, 60);
    else if (typeof v === 'string') arr = v.split(/[、,，;；\/\n]+/);
    var out = [];
    arr.forEach(function (x) {
      var name = aiClean(x, 40);
      if (name && out.indexOf(name) === -1) out.push(name);
    });
    return out.slice(0, 50);
  }

  function aiCountFields(fields) {
    var n = 0;
    ['theme', 'datetime', 'place', 'host', 'recorder'].forEach(function (key) {
      if (fields[key]) n += 1;
    });
    if (fields.attendees.length) n += 1;
    if (fields.type) n += 1;
    return n;
  }

  /** 把模型返回的 JSON 对象归一化成可信的结构；缺字段、类型不对都不会抛错 */
  function aiNormalize(data) {
    var source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};

    var fields = {
      theme: aiClean(source.theme, 120),
      datetime: aiDate(source.datetime),
      place: aiClean(source.place, 120),
      host: aiClean(source.host, 40),
      recorder: aiClean(source.recorder, 40),
      attendees: aiPeople(source.attendees),
      type: '',
      customType: ''
    };

    var rawType = aiClean(source.type, 20);
    if (rawType) {
      if (rawType === '其他') {
        fields.type = '其他';
      } else if (AI_TYPES.indexOf(rawType) > -1) {
        fields.type = rawType;
      } else {
        // 模型给了枚举之外的类型（如「需求调研」）：归到「其他」并保留原文
        fields.type = '其他';
        fields.customType = rawType;
      }
    }

    // 主持人 / 记录人必须是参会人员，否则下拉框选不中
    if (fields.host && fields.attendees.indexOf(fields.host) === -1) fields.attendees.unshift(fields.host);
    if (fields.recorder && fields.attendees.indexOf(fields.recorder) === -1) fields.attendees.push(fields.recorder);

    var main = [];
    (Array.isArray(source.main) ? source.main : []).forEach(function (it) {
      if (main.length >= AI_MAX_MAIN) return;
      var title = '';
      var content = '';
      if (typeof it === 'string') {
        content = aiCleanMultiline(it, 4000);
      } else if (it && typeof it === 'object') {
        title = aiClean(it.title, 40);
        content = aiCleanMultiline(it.content != null ? it.content : it.detail, 4000);
      }
      if (!content && title) {
        content = title; // 只有标题没有内容时，把标题当内容，避免整条被丢掉
        title = '';
      }
      if (!content) return;
      main.push({ title: title, content: content });
    });

    var tasks = [];
    (Array.isArray(source.tasks) ? source.tasks : []).forEach(function (it) {
      if (tasks.length >= AI_MAX_TASKS) return;
      var title = '';
      var item = '';
      var owner = '';
      var due = '';
      if (typeof it === 'string') {
        item = aiCleanMultiline(it, 1000);
      } else if (it && typeof it === 'object') {
        title = aiClean(it.title, 40);
        var rawItem = it.item != null ? it.item : it.content;
        item = aiCleanMultiline(rawItem, 1000);
        owner = aiClean(it.owner, 60);
        due = aiDate(it.due);
      }
      if (!item && title) {
        item = title;
        title = '';
      }
      if (!item) return;
      tasks.push({ title: title, item: item, owner: owner, due: due });
    });

    var counts = {
      fields: aiCountFields(fields),
      main: main.length,
      tasks: tasks.length
    };
    counts.total = counts.fields + counts.main + counts.tasks;

    return { fields: fields, main: main, tasks: tasks, counts: counts };
  }

  /**
   * 解析模型返回的 message.content。
   * 兼容：空内容、Markdown 代码块围栏、前后多余文字（取首个 { 到末个 }）。
   * 解析失败抛出带中文说明的 Error，由界面层展示。
   */
  function aiParseResponse(content) {
    var raw = String(content == null ? '' : content).replace(/^\uFEFF/, '').trim();
    if (!raw) throw new Error('模型没有返回内容，请重试');

    var fence = raw.match(/^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/);
    if (fence) raw = fence[1].trim();

    if (raw.charAt(0) !== '{') {
      var start = raw.indexOf('{');
      var end = raw.lastIndexOf('}');
      if (start === -1 || end <= start) throw new Error('模型返回的内容不是 JSON，请重试');
      raw = raw.slice(start, end + 1);
    }

    var data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      throw new Error('模型返回的 JSON 无法解析，请重试');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('模型返回的 JSON 结构不正确，请重试');
    }
    return aiNormalize(data);
  }

  /** 预览计划：界面按这里的顺序渲染勾选项；id 用于「合并」时挑选 */
  function aiPlan(parsed) {
    var f = parsed.fields;
    var fields = AI_FIELD_KEYS.map(function (key) {
      var value = '';
      if (key === 'attendees') value = f.attendees.join('、');
      else if (key === 'type') value = f.type === '其他' && f.customType ? '其他（' + f.customType + '）' : f.type;
      else value = f[key] || '';
      return {
        id: 'f:' + key,
        key: key,
        label: AI_FIELD_LABELS[key],
        value: value,
        empty: !value
      };
    });

    var main = parsed.main.map(function (it, i) {
      return { id: 'm:' + i, index: i, title: it.title, content: it.content };
    });
    var tasks = parsed.tasks.map(function (it, i) {
      return { id: 't:' + i, index: i, title: it.title, item: it.item, owner: it.owner, due: it.due };
    });

    return { fields: fields, main: main, tasks: tasks, counts: parsed.counts, total: parsed.counts.total };
  }

  /**
   * 按勾选结果把解析数据合并进 state，返回新 state（不改原对象，便于「撤销」）。
   * opts.mode: 'merge'（追加列表、字段只覆盖识别到的）| 'replace'（列表整体替换）
   * opts.picked: 选中的计划项 id 数组；不传 = 全选
   */
  function aiMerge(state, parsed, opts) {
    var o = opts || {};
    var mode = o.mode === 'replace' ? 'replace' : 'merge';
    var picked = Array.isArray(o.picked) ? o.picked : null;
    function on(id) {
      return !picked || picked.indexOf(id) > -1;
    }

    var s = state || {};
    var f = parsed.fields;

    var src = {
      theme: String(s.theme || ''),
      datetime: formatDate(s.datetime),
      place: String(s.place || ''),
      host: String(s.host || ''),
      recorder: String(s.recorder || ''),
      attendees: [],
      type: String(s.type || ''),
      customType: String(s.customType || '')
    };
    (Array.isArray(s.attendees) ? s.attendees : []).forEach(function (name) {
      var clean = String(name || '').trim();
      if (clean && src.attendees.indexOf(clean) === -1) src.attendees.push(clean);
    });

    var applied = { fields: 0, main: 0, tasks: 0 };

    if (on('f:theme') && f.theme) { src.theme = f.theme; applied.fields += 1; }
    if (on('f:datetime') && f.datetime) { src.datetime = f.datetime; applied.fields += 1; }
    if (on('f:place') && f.place) { src.place = f.place; applied.fields += 1; }
    if (on('f:host') && f.host) { src.host = f.host; applied.fields += 1; }
    if (on('f:recorder') && f.recorder) { src.recorder = f.recorder; applied.fields += 1; }
    if (on('f:attendees') && f.attendees.length) {
      if (mode === 'replace') {
        src.attendees = f.attendees.slice();
      } else {
        f.attendees.forEach(function (name) {
          if (src.attendees.indexOf(name) === -1) src.attendees.push(name);
        });
      }
      applied.fields += 1;
    }
    if (on('f:type') && f.type) {
      src.type = f.type;
      src.customType = f.type === '其他' ? f.customType : '';
      applied.fields += 1;
    }

    // 主持人 / 记录人必须在参会人员中，否则下拉框会丢值
    [src.host, src.recorder].forEach(function (name) {
      if (name && src.attendees.indexOf(name) === -1) src.attendees.push(name);
    });

    var pickedMain = parsed.main
      .filter(function (it, i) { return on('m:' + i); })
      .map(function (it) {
        return { id: aiId('m'), title: it.title, content: it.content };
      });
    var baseMain = (Array.isArray(s.main) ? s.main : [])
      .filter(function (it) {
        return it && (String(it.title || '').trim() || String(it.content || '').trim());
      })
      .map(function (it) {
        return {
          id: String(it.id || aiId('m')),
          title: String(it.title || ''),
          content: String(it.content || '')
        };
      });
    var nextMain = mode === 'replace' ? pickedMain : baseMain.concat(pickedMain);
    if (!nextMain.length) nextMain = [{ id: aiId('m'), title: '', content: '' }];
    applied.main = pickedMain.length;

    var pickedTasks = parsed.tasks
      .filter(function (it, i) { return on('t:' + i); })
      .map(function (it) {
        return { id: aiId('t'), title: it.title, item: it.item, owner: it.owner, due: it.due };
      });
    var baseTasks = (Array.isArray(s.tasks) ? s.tasks : [])
      .filter(function (it) {
        return it && (String(it.title || '').trim() || String(it.item || '').trim());
      })
      .map(function (it) {
        return {
          id: String(it.id || aiId('t')),
          title: String(it.title || ''),
          item: String(it.item || ''),
          owner: String(it.owner || ''),
          due: String(it.due || '')
        };
      });
    var nextTasks = mode === 'replace' ? pickedTasks : baseTasks.concat(pickedTasks);
    if (!nextTasks.length) nextTasks = [{ id: aiId('t'), title: '', item: '', owner: '', due: '' }];
    applied.tasks = pickedTasks.length;

    return {
      state: {
        v: 1,
        theme: src.theme,
        datetime: src.datetime,
        place: src.place,
        host: src.host,
        recorder: src.recorder,
        attendees: src.attendees,
        type: src.type,
        customType: src.customType,
        headings: normalizeHeadings(s.headings),
        main: nextMain,
        tasks: nextTasks
      },
      applied: applied,
      mode: mode
    };
  }

  return {
    ILLEGAL_FILENAME: ILLEGAL_FILENAME,
    formatDate: formatDate,
    dateStamp: dateStamp,
    defaultHeadings: defaultHeadings,
    normalizeHeadings: normalizeHeadings,
    normalize: normalize,
    resolveType: resolveType,
    buildFilename: buildFilename,
    buildTxt: buildTxt,
    buildMarkdown: buildMarkdown,
    buildDocx: buildDocx,
    AI_MAX_TEXT: AI_MAX_TEXT,
    aiMessages: aiMessages,
    aiParseResponse: aiParseResponse,
    aiPlan: aiPlan,
    aiMerge: aiMerge
  };
});
