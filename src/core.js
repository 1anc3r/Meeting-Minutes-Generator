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
        // 有事项标题：编号行写标题，事项作为子项；没有标题：编号行直接写事项
        if (t.title) {
          lines.push(i + 1 + '. ' + t.title + '：');
          lines.push('   ' + t.item);
        } else {
          lines.push(i + 1 + '. ' + t.item);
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
        if (t.title) {
          lines.push(i + 1 + '. **' + t.title + '**：');
          lines.push('   ' + t.item);
        } else {
          lines.push(i + 1 + '. ' + t.item);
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
        if (t.title) {
          children.push(para([run(i + 1 + '. ' + t.title + '：', { bold: true })]));
          children.push(para([run(t.item)]));
        } else {
          children.push(para([run(i + 1 + '. ' + t.item, { bold: true })]));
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
    buildDocx: buildDocx
  };
});
