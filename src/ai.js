/*
 * ai.js — AI 智能填表：API Key 配置、浮动入口、粘贴会议记录 → DeepSeek 解析 → 预览 → 回填。
 * 依赖 window.MMG（core.js 的纯逻辑）与 window.MMGApp（app.js 暴露的表单接口）。
 * 网络请求直接从浏览器发往 DeepSeek 官方接口，不经过任何第三方服务器。
 */
(function () {
  'use strict';

  var MMG = window.MMG;
  var App = window.MMGApp;
  var T = window.MMGStrings.S;
  var fill = window.MMGStrings.fill;
  if (!MMG || !App) return;

  var ENDPOINT = 'https://api.deepseek.com/chat/completions';
  var MODEL = 'deepseek-flash';
  var TIMEOUT_MS = 60000;
  var LS_KEY = 'mmg:ai:v1';
  var MAX_TOKENS = 8192;

  var els = {};
  var keyValue = '';
  var draftText = '';
  var parsedResult = null;
  var lastPlan = null;
  var view = 'input'; // 'setup' | 'input' | 'preview'
  var busy = false;
  var openFlag = false;
  var abortCtrl = null;
  var timedOut = false;
  var cancelled = false;
  var errorMsg = '';
  var setupFromInput = false;
  var pendingFocus = '';
  var triggerEl = null;

  /* ------------------------------------------------------------------ *
   * 小工具
   * ------------------------------------------------------------------ */

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function p(text) {
    return h('p', '', text);
  }

  function btn(label, cls, onClick) {
    var b = h('button', 'btn' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  /* ------------------------------------------------------------------ *
   * API Key 存取（只存本地 localStorage）
   * ------------------------------------------------------------------ */

  function loadKey() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return '';
      var data = JSON.parse(raw);
      return String((data && data.key) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function saveKey(key) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ v: 1, key: key, savedAt: Date.now() }));
      return true;
    } catch (e) {
      return false;
    }
  }

  function clearKey() {
    keyValue = '';
    try {
      localStorage.removeItem(LS_KEY);
    } catch (e) {
      /* 隐私模式下删除可能失败，内存中的 Key 已经清掉 */
    }
  }

  function maskKey(key) {
    if (!key) return '';
    if (key.length <= 10) return key.slice(0, 3) + '****';
    return key.slice(0, 6) + '…' + key.slice(-4);
  }

  /* ------------------------------------------------------------------ *
   * 对话框骨架
   * ------------------------------------------------------------------ */

  function buildDialog() {
    var overlay = h('div', 'overlay ai-overlay');
    overlay.hidden = true;

    var dialog = h('div', 'modal ai-modal');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'aiTitle');

    var head = h('div', 'ai-head');
    var title = h('h2', 'modal-title', T.ai.title);
    title.id = 'aiTitle';
    var close = h('button', 'ai-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', T.ai.close);
    close.addEventListener('click', closeDialog);
    head.appendChild(title);
    head.appendChild(close);

    var body = h('div', 'modal-body ai-body');
    var actions = h('div', 'modal-actions ai-actions');

    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(actions);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    overlay.addEventListener('mousedown', function (e) {
      if (e.target === overlay) closeDialog();
    });

    els.overlay = overlay;
    els.dialog = dialog;
    els.body = body;
    els.actions = actions;
  }

  function isOpen() {
    return openFlag;
  }

  function openDialog() {
    triggerEl = document.activeElement;
    if (!els.overlay) buildDialog();
    openFlag = true;
    errorMsg = '';
    els.overlay.hidden = false;
    document.body.classList.add('modal-open');
    document.addEventListener('keydown', onDocKey);
    view = !keyValue ? 'setup' : 'input';
    setupFromInput = false;
    renderView();
    requestAnimationFrame(function () {
      els.overlay.classList.add('show');
      focusAfterRender();
    });
  }

  function closeDialog() {
    if (!openFlag) return;
    openFlag = false;
    if (abortCtrl) {
      cancelled = true;
      try {
        abortCtrl.abort();
      } catch (e) {
        /* ignore */
      }
      abortCtrl = null;
    }
    busy = false;
    document.removeEventListener('keydown', onDocKey);
    document.body.classList.remove('modal-open');
    els.overlay.classList.remove('show');
    setTimeout(function () {
      if (!openFlag) els.overlay.hidden = true;
    }, 180);
    parsedResult = null;
    lastPlan = null;
    errorMsg = '';
    if (triggerEl && typeof triggerEl.focus === 'function') {
      try {
        triggerEl.focus();
      } catch (e) {
        /* ignore */
      }
    }
  }

  function onDocKey(e) {
    // 叠在上面的确认弹窗（如「文本较长」）自己处理 Esc，避免一次关两层
    if (document.querySelector('.overlay:not(.ai-overlay)')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDialog();
      return;
    }
    if (e.key !== 'Tab') return;
    var nodes = els.dialog.querySelectorAll(
      'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'
    );
    var list = Array.prototype.filter.call(nodes, function (n) {
      return !n.disabled && n.offsetParent !== null;
    });
    if (!list.length) return;
    var first = list[0];
    var last = list[list.length - 1];
    if (e.ctrlKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.ctrlKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function focusAfterRender() {
    if (!openFlag || !pendingFocus) return;
    var target = els.dialog.querySelector(pendingFocus);
    pendingFocus = '';
    if (target) {
      try {
        target.focus();
      } catch (e) {
        /* ignore */
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * 视图渲染
   * ------------------------------------------------------------------ */

  function renderView() {
    if (!els.overlay) return;
    els.body.innerHTML = '';
    els.actions.innerHTML = '';
    if (busy) {
      renderBusy();
      return;
    }
    if (view === 'setup') renderSetup();
    else if (view === 'preview' && lastPlan) renderPreview();
    else renderInput();
    focusAfterRender();
  }

  function renderSetup() {
    var body = els.body;
    var actions = els.actions;

    body.appendChild(
      h(
        'p',
        'ai-lead',
        keyValue
          ? T.ai.setup.leadSaved
          : T.ai.setup.leadNew
      )
    );

    var field = h('div', 'field ai-field');
    var label = h('label', 'lbl', T.ai.setup.keyLabel);
    label.setAttribute('for', 'aiKey');
    var input = h('input', 'inp ai-key');
    input.id = 'aiKey';
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = keyValue
      ? fill(T.ai.setup.keyPhSaved, { masked: maskKey(keyValue) })
      : T.ai.setup.keyPhNew;
    field.appendChild(label);
    field.appendChild(input);
    body.appendChild(field);

    var err = h('p', 'ai-error');
    err.hidden = true;
    body.appendChild(err);

    body.appendChild(
      h(
        'p',
        'ai-note',
        T.ai.setup.note
      )
    );

    var help = document.createElement('details');
    help.className = 'ai-help';
    help.innerHTML = T.ai.setup.help;
    body.appendChild(help);

    function doSave() {
      var value = input.value.trim();
      if (!value) {
        if (keyValue) {
          goInput();
          return;
        }
        err.textContent = T.ai.setup.errEmpty;
        err.hidden = false;
        input.focus();
        return;
      }
      if (value.length < 10 || /\s/.test(value)) {
        err.textContent = T.ai.setup.errFormat;
        err.hidden = false;
        input.focus();
        return;
      }
      if (!saveKey(value)) {
        err.textContent = T.ai.setup.errStorage;
        err.hidden = false;
        return;
      }
      keyValue = value;
      App.toast(T.ai.setup.saved);
      goInput();
    }

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        doSave();
      }
    });

    if (keyValue) {
      var clear = btn(T.ai.setup.clear, 'ghost danger-text', function () {
        clearKey();
        App.toast(T.ai.setup.cleared);
        view = 'setup';
        pendingFocus = '#aiKey';
        renderView();
      });
      clear.classList.add('ai-actions-left');
      actions.appendChild(clear);
    }

    actions.appendChild(
      btn(setupFromInput && keyValue ? T.ai.setup.back : T.ai.setup.cancel, '', function () {
        if (setupFromInput && keyValue) goInput();
        else closeDialog();
      })
    );
    actions.appendChild(btn(T.ai.setup.save, 'primary', doSave));

    pendingFocus = '#aiKey';
  }

  function renderInput() {
    var body = els.body;
    var actions = els.actions;

    if (keyValue) {
      var bar = h('div', 'ai-keybar');
      bar.appendChild(h('span', 'ai-keydot', fill(T.ai.input.keybar, { masked: maskKey(keyValue) })));
      var change = h('button', 'text-btn', T.ai.input.change);
      change.type = 'button';
      change.addEventListener('click', function () {
        setupFromInput = true;
        view = 'setup';
        renderView();
      });
      bar.appendChild(change);
      body.appendChild(bar);
    }

    var ta = h('textarea', 'inp ta ai-textarea');
    ta.id = 'aiText';
    ta.rows = 9;
    ta.spellcheck = false;
    ta.placeholder = T.ai.input.placeholder;
    ta.value = draftText;
    ta.addEventListener('input', function () {
      draftText = ta.value;
      updateParseButton();
    });
    ta.addEventListener('compositionstart', function () {
      ta.dataset.composing = '1';
    });
    ta.addEventListener('compositionend', function () {
      delete ta.dataset.composing;
    });
    ta.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      // Enter 换行；Ctrl / ⌘ + Enter 解析
      if (!(e.ctrlKey || e.metaKey)) return;
      // 中文输入法选词时的 Enter 不能当作「解析」
      if (e.isComposing || e.keyCode === 229 || ta.dataset.composing) return;
      e.preventDefault();
      requestParse();
    });
    body.appendChild(ta);

    var hint = h('p', 'ai-hint');
    hint.appendChild(h('span', '', T.ai.input.hint));
    var len = h('span', 'ai-count', T.ai.input.countZero);
    hint.appendChild(len);
    body.appendChild(hint);

    if (errorMsg) {
      var err = h('div', 'ai-error ai-error-block');
      err.setAttribute('role', 'alert');
      err.textContent = errorMsg;
      body.appendChild(err);
    }

    // body.appendChild(
    //   h(
    //     'p',
    //     'ai-note',
    //     T.ai.input.note
    //   )
    // );

    var parseBtn = btn(T.ai.input.parse, 'primary', requestParse);
    parseBtn.id = 'aiParse';
    actions.appendChild(btn(T.ai.input.close, '', closeDialog));
    actions.appendChild(parseBtn);

    function updateParseButton() {
      var empty = !ta.value.trim();
      parseBtn.disabled = empty;
      len.textContent = ta.value.length
        ? fill(T.ai.input.count, { n: ta.value.length })
        : T.ai.input.countZero;
    }
    updateParseButton();
    pendingFocus = '#aiText';
  }

  function renderBusy() {
    var body = els.body;
    var actions = els.actions;

    var wrap = h('div', 'ai-busy');
    wrap.appendChild(h('span', 'ai-spinner'));
    wrap.appendChild(h('p', 'ai-busy-title', T.ai.busy.title));
    wrap.appendChild(h('p', 'ai-sub', T.ai.busy.sub));
    body.appendChild(wrap);

    body.appendChild(
      h('p', 'ai-note', T.ai.busy.note)
    );

    actions.appendChild(
      btn(T.ai.busy.cancel, '', function () {
        cancelled = true;
        if (abortCtrl) {
          try {
            abortCtrl.abort();
          } catch (e) {
            /* ignore */
          }
        }
      })
    );
  }

  function renderPreview() {
    var plan = lastPlan;
    var body = els.body;
    var actions = els.actions;
    var fieldCount = 0;
    plan.fields.forEach(function (it) {
      if (!it.empty) fieldCount += 1;
    });

    body.appendChild(
      h(
        'p',
        'ai-lead',
        fill(T.ai.preview.lead, {
          fields: fieldCount,
          main: plan.main.length,
          tasks: plan.tasks.length
        })
      )
    );

    if (!plan.total) {
      body.appendChild(h('p', 'ai-note', T.ai.preview.empty));
      actions.appendChild(btn(T.ai.preview.back, '', backToInput));
      return;
    }

    body.appendChild(
      buildGroup(T.ai.preview.groupBasic, plan.fields, fieldCount, function (item) {
        return fieldRow(item);
      })
    );
    if (plan.main.length) {
      body.appendChild(
        buildGroup(T.ai.preview.groupMain, plan.main, plan.main.length, function (item, index) {
          return mainRow(item, index);
        })
      );
    }
    if (plan.tasks.length) {
      body.appendChild(
        buildGroup(T.ai.preview.groupTasks, plan.tasks, plan.tasks.length, function (item, index) {
          return taskRow(item, index);
        })
      );
    }

    var modeBox = h('div', 'ai-mode');
    modeBox.appendChild(h('p', 'ai-mode-title', T.ai.preview.modeTitle));
    modeBox.appendChild(
      radio('merge', T.ai.preview.mergeLabel, T.ai.preview.mergeHint, true)
    );
    modeBox.appendChild(radio('replace', T.ai.preview.replaceLabel, T.ai.preview.replaceHint, false));
    body.appendChild(modeBox);

    var fillBtn = btn(T.ai.preview.fill, 'primary', doFill);
    fillBtn.id = 'aiFill';
    fillBtn.disabled = true;
    actions.appendChild(btn(T.ai.preview.back, '', backToInput));
    actions.appendChild(fillBtn);
    pendingFocus = '#aiFill';

    body.addEventListener('change', function () {
      updateFillLabel();
    });
    updateFillLabel();

    function updateFillLabel() {
      var count = 0;
      Array.prototype.forEach.call(body.querySelectorAll('.ai-check'), function (box) {
        if (box.checked && !box.disabled) count += 1;
      });
      fillBtn.disabled = count === 0;
      fillBtn.textContent = count ? fill(T.ai.preview.fillCount, { n: count }) : T.ai.preview.fill;
    }
  }

  function radio(value, label, hint, checked) {
    var row = h('label', 'ai-radio');
    var input = h('input');
    input.type = 'radio';
    input.name = 'aiMode';
    input.value = value;
    input.checked = checked;
    var text = h('span', 'ai-radio-text');
    text.appendChild(h('b', '', label));
    text.appendChild(h('span', 'ai-radio-hint', hint));
    row.appendChild(input);
    row.appendChild(text);
    return row;
  }

  function buildGroup(title, items, count, rowFactory) {
    var group = h('section', 'ai-group');
    var head = h('div', 'ai-group-head');
    head.appendChild(h('span', 'ai-group-title', title));
    head.appendChild(h('span', 'ai-group-count', fill(T.ai.preview.groupCount, { n: count })));
    if (count > 1) {
      var toggle = h('button', 'text-btn', T.ai.preview.selectNone);
      toggle.type = 'button';
      toggle.addEventListener('click', function () {
        var boxes = Array.prototype.slice.call(group.querySelectorAll('.ai-check')).filter(function (b) {
          return !b.disabled;
        });
        var allChecked = boxes.every(function (b) {
          return b.checked;
        });
        boxes.forEach(function (b) {
          b.checked = !allChecked;
        });
        toggle.textContent = allChecked ? T.ai.preview.selectAll : T.ai.preview.selectNone;
        var evt = document.createEvent('Event');
        evt.initEvent('change', true, true);
        group.dispatchEvent(evt);
      });
      head.appendChild(toggle);
    }
    group.appendChild(head);
    items.forEach(function (item, index) {
      group.appendChild(rowFactory(item, index));
    });
    return group;
  }

  function checkRow(item, classNames) {
    var row = h('label', 'ai-row' + (classNames ? ' ' + classNames : '') + (item.empty ? ' is-empty' : ''));
    var box = h('input', 'ai-check');
    box.type = 'checkbox';
    box.dataset.id = item.id;
    if (item.empty) {
      box.disabled = true;
      box.checked = false;
    } else {
      box.checked = true;
    }
    row.appendChild(box);
    return row;
  }

  function fieldRow(item) {
    var row = checkRow(item);
    var main = h('span', 'ai-row-main');
    main.appendChild(h('span', 'ai-row-label', item.label));
    main.appendChild(h('span', 'ai-row-value' + (item.empty ? ' ai-muted' : ''), item.empty ? T.ai.preview.unrecognized : item.value));
    row.appendChild(main);
    return row;
  }

  function mainRow(item, index) {
    var row = checkRow(item, 'ai-row-block');
    var main = h('span', 'ai-row-main');
    var title = h('span', 'ai-row-label', (index + 1) + '. ' + (item.title || T.ai.preview.noTitle));
    var value = h('span', 'ai-row-value', item.content);
    if (item.content.length > 90) value.title = item.content;
    main.appendChild(title);
    main.appendChild(value);
    row.appendChild(main);
    return row;
  }

  function taskRow(item, index) {
    var row = checkRow(item, 'ai-row-block');
    var main = h('span', 'ai-row-main');
    main.appendChild(h('span', 'ai-row-label', (index + 1) + '. ' + (item.title || item.item)));
    main.appendChild(h('span', 'ai-row-value', item.item));
    var meta = [];
    if (item.owner) meta.push(fill(T.ai.preview.owner, { name: item.owner }));
    if (item.due) meta.push(fill(T.ai.preview.due, { date: item.due }));
    if (meta.length) main.appendChild(h('span', 'ai-row-meta', meta.join(' · ')));
    row.appendChild(main);
    return row;
  }

  function backToInput() {
    view = 'input';
    errorMsg = '';
    renderView();
  }

  function goInput() {
    setupFromInput = false;
    view = 'input';
    errorMsg = '';
    renderView();
  }

  /* ------------------------------------------------------------------ *
   * 请求与错误处理
   * ------------------------------------------------------------------ */

  function requestParse() {
    var text = draftText.trim();
    if (!text) {
      App.toast(T.ai.input.empty, { type: 'error' });
      return;
    }
    if (!keyValue) {
      setupFromInput = false;
      view = 'setup';
      renderView();
      return;
    }
    if (text.length > MMG.AI_MAX_TEXT) {
      App.openModal({
        title: T.ai.longConfirm.title,
        body: fill(T.ai.longConfirm.body, { n: text.length }),
        confirmText: T.ai.longConfirm.ok,
        cancelText: T.ai.longConfirm.cancel
      }).then(function (ok) {
        if (!openFlag) return;
        document.body.classList.add('modal-open');
        if (ok) sendRequest(text);
      });
      return;
    }
    sendRequest(text);
  }

  function sendRequest(text) {
    busy = true;
    cancelled = false;
    timedOut = false;
    errorMsg = '';
    view = 'input';
    renderView();

    abortCtrl = new AbortController();
    var ctrl = abortCtrl;
    var timer = setTimeout(function () {
      timedOut = true;
      try {
        ctrl.abort();
      } catch (e) {
        /* ignore */
      }
    }, TIMEOUT_MS);

    var payload = {
      model: MODEL,
      messages: MMG.aiMessages(text, {}),
      temperature: 0.2,
      max_tokens: MAX_TOKENS,
      response_format: { type: 'json_object' },
      stream: false
    };

    fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + keyValue
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    })
      .then(function (res) {
        return res.text().then(function (body) {
          return { status: res.status, ok: res.ok, body: body };
        });
      })
      .then(function (res) {
        clearTimeout(timer);
        if (!res.ok) throw new Error(httpMessage(res.status));
        var data;
        try {
          data = JSON.parse(res.body);
        } catch (e) {
          throw new Error(T.ai.errors.badResponse);
        }
        var choice = data && data.choices && data.choices[0];
        var content = choice && choice.message && choice.message.content;
        var finish = choice && choice.finish_reason;
        if (!content) {
          if (finish === 'length') throw new Error(T.ai.errors.truncated);
          if (finish === 'content_filter') throw new Error(T.ai.errors.filtered);
          throw new Error(T.ai.errors.emptyContent);
        }
        var parsed;
        try {
          parsed = MMG.aiParseResponse(content);
        } catch (e) {
          throw new Error(e.message || T.ai.errors.parseFailed);
        }
        var plan = MMG.aiPlan(parsed);
        if (!plan.total) throw new Error(T.ai.errors.noPlan);

        parsedResult = parsed;
        lastPlan = plan;
        busy = false;
        abortCtrl = null;
        view = 'preview';
        renderView();
      })
      .catch(function (err) {
        clearTimeout(timer);
        if (!openFlag) return;
        busy = false;
        abortCtrl = null;
        if (err && err.name === 'AbortError') {
          if (cancelled || !openFlag) {
            view = 'input';
            renderView();
            return;
          }
          errorMsg = timedOut ? T.ai.errors.timeout : T.ai.errors.cancelled;
        } else {
          errorMsg = errorText(err);
        }
        view = 'input';
        renderView();
      });
  }

  function httpMessage(status) {
    var E = T.ai.errors;
    if (status === 400) return E.http400;
    if (status === 401) return E.http401;
    if (status === 402) return E.http402;
    if (status === 404) return E.http404;
    if (status === 413) return E.http413;
    if (status === 422) return E.http422;
    if (status === 429) return E.http429;
    if (status === 500 || status === 503) return E.http500;
    if (status === 504) return E.http504;
    return fill(E.httpOther, { status: status });
  }

  function errorText(err) {
    if (err && err.name === 'AbortError') return T.ai.errors.cancelled;
    if (err instanceof TypeError) return T.ai.errors.network;
    return (err && err.message) || T.ai.errors.parseFailed;
  }

  /* ------------------------------------------------------------------ *
   * 回填
   * ------------------------------------------------------------------ */

  function doFill() {
    if (!parsedResult) return;
    var ids = [];
    Array.prototype.forEach.call(els.dialog.querySelectorAll('.ai-check'), function (box) {
      if (box.checked && !box.disabled) ids.push(box.dataset.id);
    });
    if (!ids.length) {
      App.toast(T.ai.preview.noPick, { type: 'error' });
      return;
    }
    var modeEl = els.dialog.querySelector('input[name="aiMode"]:checked');
    var useMode = modeEl ? modeEl.value : 'merge';
    var parsed = parsedResult;
    var before = JSON.parse(JSON.stringify(App.getState()));
    var result = MMG.aiMerge(App.getState(), parsed, { mode: useMode, picked: ids });

    App.applyState(result.state);
    closeDialog();

    var parts = [];
    if (result.applied.fields) parts.push(fill(T.ai.fill.fields, { n: result.applied.fields }));
    if (result.applied.main) parts.push(fill(T.ai.fill.main, { n: result.applied.main }));
    if (result.applied.tasks) parts.push(fill(T.ai.fill.tasks, { n: result.applied.tasks }));
    App.toast(parts.length ? fill(T.ai.fill.done, { parts: parts.join('、') }) : T.ai.fill.nothing, {
      action: T.ai.fill.undo,
      duration: 7000,
      onAction: function () {
        App.applyState(before);
        App.toast(T.ai.fill.undone);
      }
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------------ *
   * 启动
   * ------------------------------------------------------------------ */

  function init() {
    keyValue = loadKey();
    // 桌面端用右下角浮动按钮，移动端用底部操作栏里的「AI 填表」按钮。
    // 两个按钮绑定同一个动作，由 CSS 按断点决定显示哪一个。
    els.act = document.getElementById('aiAct');
    els.fab = document.getElementById('aiFab');
    els.fabMobile = document.getElementById('aiFabMobile');
    [els.act, els.fab, els.fabMobile].forEach(function (node) {
      if (node) node.addEventListener('click', openDialog);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
