/*
 * app.js — 界面状态、渲染、交互、本地存储与导出编排。
 * 纯原生 JS，无框架依赖；依赖 window.MMG（core.js）与 window.docx（内置 UMD）。
 */
(function () {
  'use strict';

  var MMG = window.MMG;
  var MMGStrings = window.MMGStrings;
  var T = MMGStrings.S;
  var fill = MMGStrings.fill;
  var LS_KEY = 'mmg:draft:v1';
  var SAVE_DELAY = 300;
  var DEFAULT_HEADINGS = MMG.defaultHeadings();

  var $ = function (sel, root) {
    return (root || document).querySelector(sel);
  };
  var $$ = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };

  /* ------------------------------------------------------------------ *
   * 状态
   * ------------------------------------------------------------------ */

  var uidSeed = 0;
  function uid(prefix) {
    uidSeed += 1;
    return prefix + Date.now().toString(36) + uidSeed.toString(36);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /** 默认会议日期：今天（YYYY-MM-DD，仅日期） */
  function defaultDate() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function newMain() {
    return { id: uid('m'), title: '', content: '' };
  }
  function newTask() {
    return { id: uid('t'), title: '', item: '', owner: '', due: '' };
  }

  function createEmptyState() {
    return {
      v: 1,
      theme: '',
      datetime: defaultDate(),
      place: '',
      host: '',
      recorder: '',
      attendees: [],
      type: '',
      customType: '',
      headings: MMG.defaultHeadings(),
      main: [newMain()],
      tasks: [newTask()]
    };
  }

  var state = createEmptyState();
  var saveTimer = null;
  var lastSavedAt = null;

  var els = {};

  /* ------------------------------------------------------------------ *
   * 本地存储
   * ------------------------------------------------------------------ */

  function hasContent(s) {
    if (!s) return false;
    if (String(s.theme || '').trim()) return true;
    if (String(s.place || '').trim()) return true;
    if (String(s.host || '').trim()) return true;
    if (String(s.recorder || '').trim()) return true;
    if (Array.isArray(s.attendees) && s.attendees.length) return true;
    if (s.headings && typeof s.headings === 'object') {
      var changed = Object.keys(DEFAULT_HEADINGS).some(function (key) {
        var text = String(s.headings[key] || '').trim();
        return text && text !== DEFAULT_HEADINGS[key];
      });
      if (changed) return true;
    }
    if (
      Array.isArray(s.main) &&
      s.main.some(function (it) {
        return String(it.title || '').trim() || String(it.content || '').trim();
      })
    ) {
      return true;
    }
    if (
      Array.isArray(s.tasks) &&
      s.tasks.some(function (it) {
        return String(it.title || '').trim() || String(it.item || '').trim();
      })
    ) {
      return true;
    }
    return false;
  }

  function sanitizeDraft(data) {
    var base = createEmptyState();
    if (!data || data.v !== 1) return base;
    var main = Array.isArray(data.main) && data.main.length
      ? data.main.map(function (it) {
          return {
            id: String(it.id || uid('m')),
            title: String(it.title || ''),
            content: String(it.content || '')
          };
        })
      : [newMain()];
    var tasks = Array.isArray(data.tasks) && data.tasks.length
      ? data.tasks.map(function (it) {
          return {
            id: String(it.id || uid('t')),
            title: String(it.title || ''),
            item: String(it.item || ''),
            owner: String(it.owner || ''),
            due: String(it.due || '')
          };
        })
      : [newTask()];
    return {
      v: 1,
      theme: String(data.theme || ''),
      // 兼容旧草稿中的「YYYY-MM-DDTHH:mm」，只保留日期部分
      datetime: String(data.datetime || defaultDate()).slice(0, 10),
      place: String(data.place || ''),
      host: String(data.host || ''),
      recorder: String(data.recorder || ''),
      attendees: Array.isArray(data.attendees)
        ? data.attendees.map(function (x) { return String(x || '').trim(); }).filter(Boolean)
        : [],
      type: String(data.type || ''),
      customType: String(data.customType || ''),
      headings: MMG.normalizeHeadings(data.headings),
      main: main,
      tasks: tasks
    };
  }

  function loadDraft() {
    var raw = null;
    try {
      raw = localStorage.getItem(LS_KEY);
    } catch (e) {
      return false;
    }
    if (!raw) return false;
    try {
      var data = JSON.parse(raw);
      if (!hasContent(data)) return false;
      state = sanitizeDraft(data);
      return true;
    } catch (e) {
      return false;
    }
  }

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      lastSavedAt = new Date();
      updateSaveLabel();
    } catch (e) {
      toast(T.notice.saveFailed, { type: 'error' });
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, SAVE_DELAY);
  }

  /** 清空草稿：连同 localStorage 中的数据一起删除 */
  function clearDraft() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      localStorage.removeItem(LS_KEY);
    } catch (e) {
      /* 隐私模式等场景删除可能失败，不影响当前页面继续使用 */
    }
    lastSavedAt = null;
    updateSaveLabel();
  }

  function updateSaveLabel() {
    if (!els.saveLabel) return;
    if (!lastSavedAt) {
      els.saveLabel.textContent = T.notice.saveLabel;
      return;
    }
    els.saveLabel.textContent = fill(T.notice.savedAt, {
      time: pad2(lastSavedAt.getHours()) + ':' + pad2(lastSavedAt.getMinutes())
    });
  }

  /* ------------------------------------------------------------------ *
   * Toast
   * ------------------------------------------------------------------ */

  function toast(message, opts) {
    opts = opts || {};
    var host = els.toastHost;
    var el = document.createElement('div');
    el.className = 'toast' + (opts.type === 'error' ? ' is-error' : '');
    el.setAttribute('role', 'status');

    var msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = message;
    el.appendChild(msg);

    var timer = null;
    function close() {
      clearTimeout(timer);
      el.classList.remove('show');
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 200);
    }

    if (opts.action) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = opts.action;
      btn.addEventListener('click', function () {
        close();
        if (opts.onAction) opts.onAction();
      });
      el.appendChild(btn);
    }

    host.appendChild(el);
    requestAnimationFrame(function () {
      el.classList.add('show');
    });
    timer = setTimeout(close, opts.duration || 2400);
    return close;
  }

  /* ------------------------------------------------------------------ *
   * 弹窗
   * ------------------------------------------------------------------ */

  function openModal(opts) {
    return new Promise(function (resolve) {
      var host = els.modalHost;
      var overlay = document.createElement('div');
      overlay.className = 'overlay';

      var dialog = document.createElement('div');
      dialog.className = 'modal';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');

      var title = document.createElement('h2');
      title.className = 'modal-title';
      title.textContent = opts.title || '';

      var body = document.createElement('div');
      body.className = 'modal-body';
      if (opts.body instanceof Node) {
        body.appendChild(opts.body);
      } else if (typeof opts.body === 'string') {
        body.innerHTML = opts.body;
      }

      var actions = document.createElement('div');
      actions.className = 'modal-actions';

      var cancelBtn = null;
      if (opts.cancelText !== null) {
        cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn';
        cancelBtn.textContent = opts.cancelText || T.common.cancel;
        actions.appendChild(cancelBtn);
      }

      var okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn ' + (opts.danger ? 'danger' : 'primary');
      okBtn.textContent = opts.confirmText || T.common.confirm;
      actions.appendChild(okBtn);

      dialog.appendChild(title);
      dialog.appendChild(body);
      dialog.appendChild(actions);
      overlay.appendChild(dialog);
      host.appendChild(overlay);

      document.body.classList.add('modal-open');

      function finish(value) {
        document.removeEventListener('keydown', onKey);
        document.body.classList.remove('modal-open');
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolve(value);
      }

      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
        if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') {
          e.preventDefault();
          finish(true);
        }
      }

      okBtn.addEventListener('click', function () { finish(true); });
      if (cancelBtn) cancelBtn.addEventListener('click', function () { finish(false); });
      overlay.addEventListener('mousedown', function (e) {
        if (e.target === overlay) finish(false);
      });
      document.addEventListener('keydown', onKey);

      if (opts.onMount) opts.onMount(dialog);
      requestAnimationFrame(function () {
        overlay.classList.add('show');
        (opts.focusEl && dialog.querySelector(opts.focusEl) ? dialog.querySelector(opts.focusEl) : okBtn).focus();
      });
    });
  }

  function openCopyFallback(text) {
    var wrap = document.createElement('div');
    var tip = document.createElement('p');
    tip.className = 'modal-tip';
    tip.textContent = T.copy.tip;
    var ta = document.createElement('textarea');
    ta.className = 'inp copy-area';
    ta.readOnly = true;
    ta.rows = 10;
    ta.value = text;
    var selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = 'btn small';
    selectBtn.textContent = T.copy.selectAll;
    selectBtn.addEventListener('click', function () {
      ta.focus();
      ta.select();
    });
    wrap.appendChild(tip);
    wrap.appendChild(ta);
    wrap.appendChild(selectBtn);

    openModal({
      title: T.copy.title,
      body: wrap,
      confirmText: T.common.close,
      cancelText: null,
      onMount: function () {
        setTimeout(function () {
          ta.focus();
          ta.select();
        }, 50);
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 参会人员标签
   * ------------------------------------------------------------------ */

  function renderTags() {
    var box = els.attendees;
    var inputNode = els.tagInput;
    $$('.tag', box).forEach(function (n) {
      n.remove();
    });
    state.attendees.forEach(function (name, index) {
      var tag = document.createElement('span');
      tag.className = 'tag';

      var text = document.createElement('span');
      text.className = 'tag-text';
      text.textContent = name;

      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'tag-x';
      x.setAttribute('aria-label', fill(T.aria.removeAttendee, { name: name }));
      x.textContent = '×';
      x.addEventListener('click', function () {
        state.attendees.splice(index, 1);
        renderTags();
        scheduleSave();
        clearFieldError('attendees');
      });

      tag.appendChild(text);
      tag.appendChild(x);
      box.insertBefore(tag, inputNode);
    });
    els.attendeesCount.textContent = state.attendees.length
      ? fill(T.basic.count, { n: state.attendees.length })
      : '';
    renderRoleOptions();
  }

  /**
   * 主持人 / 记录人只能从参会人员中选择。参会人员增删后同步刷新选项；
   * 如果原来选的人已被移出参会名单，则自动清空。
   */
  function renderRoleOptions() {
    ['host', 'recorder'].forEach(function (key) {
      var sel = els[key];
      if (!sel) return;
      var current = String(state[key] || '');
      if (current && state.attendees.indexOf(current) === -1) {
        current = '';
        state[key] = '';
      }
      sel.innerHTML = '';
      var blank = document.createElement('option');
      blank.value = '';
      blank.textContent = state.attendees.length ? T.field.unset : T.field.noAttendees;
      sel.appendChild(blank);
      state.attendees.forEach(function (name) {
        var opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
      });
      sel.value = current;
      sel.disabled = state.attendees.length === 0;
    });
  }

  function addTags(raw) {
    var parts = String(raw)
      .split(/[,，、;；\s]+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    var added = 0;
    parts.forEach(function (name) {
      if (state.attendees.indexOf(name) === -1) {
        state.attendees.push(name);
        added += 1;
      }
    });
    if (added) {
      renderTags();
      scheduleSave();
      clearFieldError('attendees');
    }
    return added;
  }

  /* ------------------------------------------------------------------ *
   * 条目状态
   * ------------------------------------------------------------------ */

  function mainStatus(it) {
    var hasTitle = String(it.title || '').trim().length > 0;
    var hasContent = String(it.content || '').trim().length > 0;
    if (!hasTitle && !hasContent) return { key: 'empty', msg: T.item.statusEmpty };
    if (!hasContent) return { key: 'no-content', msg: T.item.statusNoContent };
    return { key: 'ok', msg: '' };
  }

  function taskStatus(it) {
    var hasItem = String(it.item || '').trim().length > 0;
    if (hasItem) return { key: 'ok', msg: '' };
    var others = [it.title, it.owner, it.due].some(function (v) {
      return String(v || '').trim().length > 0;
    });
    return others
      ? { key: 'no-item', msg: T.item.statusNoItem }
      : { key: 'empty', msg: T.item.statusEmpty };
  }

  function refreshStatuses() {
    var mainEmpty = 0;
    $$('#mainList .item').forEach(function (el) {
      var it = state.main.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (!it) return;
      var st = mainStatus(it);
      var p = el.querySelector('.item-status');
      p.hidden = st.key === 'ok';
      p.textContent = st.msg;
      if (st.key !== 'ok') mainEmpty += 1;
    });
    els.mainNote.hidden = mainEmpty === 0;
    els.mainNote.textContent = mainEmpty
      ? fill(T.main.emptyNote, { n: mainEmpty })
      : '';

    var taskEmpty = 0;
    $$('#taskList .item').forEach(function (el) {
      var it = state.tasks.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (!it) return;
      var st = taskStatus(it);
      var p = el.querySelector('.item-status');
      p.hidden = st.key === 'ok';
      p.textContent = st.msg;
      if (st.key !== 'ok') taskEmpty += 1;
    });
    els.taskNote.hidden = taskEmpty === 0;
    els.taskNote.textContent = taskEmpty
      ? fill(T.tasks.emptyNote, { n: taskEmpty })
      : '';
  }

  /* ------------------------------------------------------------------ *
   * 条目渲染
   * ------------------------------------------------------------------ */

  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight + 2, 400) + 'px';
  }

  function makeTools(index, total) {
    var tools = document.createElement('div');
    tools.className = 'item-tools';

    var up = document.createElement('button');
    up.type = 'button';
    up.className = 'icon-btn';
    up.dataset.move = 'up';
    up.title = T.item.up;
    up.setAttribute('aria-label', T.item.up);
    up.textContent = '↑';
    up.disabled = index === 0;

    var down = document.createElement('button');
    down.type = 'button';
    down.className = 'icon-btn';
    down.dataset.move = 'down';
    down.title = T.item.down;
    down.setAttribute('aria-label', T.item.down);
    down.textContent = '↓';
    down.disabled = index === total - 1;

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'text-btn danger';
    del.dataset.del = '1';
    del.textContent = T.item.delete;

    tools.appendChild(up);
    tools.appendChild(down);
    tools.appendChild(del);
    return tools;
  }

  function buildField(labelText, optional, node, extra) {
    var field = document.createElement('div');
    field.className = 'field' + (extra ? ' ' + extra : '');

    var label = document.createElement('label');
    label.className = 'lbl';
    label.textContent = labelText;
    if (optional) {
      var opt = document.createElement('span');
      opt.className = 'tag-opt';
      opt.textContent = T.field.optional;
      label.appendChild(document.createTextNode(' '));
      label.appendChild(opt);
    } else {
      var req = document.createElement('span');
      req.className = 'req';
      req.textContent = T.field.required;
      label.appendChild(document.createTextNode(' '));
      label.appendChild(req);
    }
    if (node.id) label.htmlFor = node.id;
    field.appendChild(label);
    field.appendChild(node);
    return field;
  }

  function mainItemEl(it, index, total) {
    var item = document.createElement('div');
    item.className = 'item';
    item.dataset.id = it.id;

    var top = document.createElement('div');
    top.className = 'item-top';

    var no = document.createElement('span');
    no.className = 'item-no';
    no.textContent = String(index + 1);

    top.appendChild(no);
    top.appendChild(makeTools(index, total));

    var titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'inp';
    titleInput.id = 'm-title-' + it.id;
    titleInput.dataset.k = 'title';
    titleInput.placeholder = T.item.phMainTitle;
    titleInput.value = it.title || '';

    var contentInput = document.createElement('textarea');
    contentInput.className = 'inp ta';
    contentInput.id = 'm-content-' + it.id;
    contentInput.dataset.k = 'content';
    contentInput.rows = 3;
    contentInput.placeholder = T.item.phMainContent;
    contentInput.value = it.content || '';

    var contentField = buildField(T.item.content, false, contentInput);

    item.appendChild(top);
    item.appendChild(buildField(T.item.title, true, titleInput));
    item.appendChild(contentField);

    var status = document.createElement('p');
    status.className = 'item-status';
    status.hidden = true;
    item.appendChild(status);

    requestAnimationFrame(function () {
      autoGrow(contentInput);
    });

    return item;
  }

  function taskItemEl(it, index, total) {
    var item = document.createElement('div');
    item.className = 'item task';
    item.dataset.id = it.id;

    var top = document.createElement('div');
    top.className = 'item-top';

    var no = document.createElement('span');
    no.className = 'item-no';
    no.textContent = String(index + 1);

    top.appendChild(no);
    top.appendChild(makeTools(index, total));

    var grid = document.createElement('div');
    grid.className = 'task-grid';

    var titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'inp';
    titleInput.id = 't-title-' + it.id;
    titleInput.dataset.k = 'title';
    titleInput.placeholder = T.item.phTaskTitle;
    titleInput.value = it.title || '';

    // 与「会议主要内容」一致：多行文本域，Enter 换行、Ctrl+Enter 新增一条
    var itemInput = document.createElement('textarea');
    itemInput.className = 'inp ta';
    itemInput.id = 't-item-' + it.id;
    itemInput.dataset.k = 'item';
    itemInput.rows = 3;
    itemInput.placeholder = T.item.phTaskContent;
    itemInput.value = it.item || '';

    var ownerInput = document.createElement('input');
    ownerInput.type = 'text';
    ownerInput.className = 'inp';
    ownerInput.id = 't-owner-' + it.id;
    ownerInput.dataset.k = 'owner';
    ownerInput.placeholder = T.item.phOwner;
    ownerInput.value = it.owner || '';

    var dueInput = document.createElement('input');
    dueInput.type = 'date';
    dueInput.className = 'inp';
    dueInput.id = 't-due-' + it.id;
    dueInput.dataset.k = 'due';
    dueInput.value = it.due || '';

    var titleField = buildField(T.item.title, true, titleInput, 'span-2');
    grid.appendChild(titleField);

    var itemField = buildField(T.item.content, false, itemInput, 'span-2');
    grid.appendChild(itemField);

    var ownerField = buildField(T.item.owner, true, ownerInput);
    grid.appendChild(ownerField);

    var dueField = buildField(T.item.due, true, dueInput);
    grid.appendChild(dueField);

    var status = document.createElement('p');
    status.className = 'item-status';
    status.hidden = true;

    item.appendChild(top);
    item.appendChild(grid);
    item.appendChild(status);

    requestAnimationFrame(function () {
      autoGrow(itemInput);
    });

    return item;
  }

  function renderMain(focusId) {
    var list = els.mainList;
    list.innerHTML = '';
    state.main.forEach(function (it, index) {
      list.appendChild(mainItemEl(it, index, state.main.length));
    });
    refreshStatuses();
    if (focusId) {
      var input = $('#m-content-' + focusId, list) || $('#m-title-' + focusId, list);
      if (input) {
        input.focus();
        input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }

  function renderTasks(focusId) {
    var list = els.taskList;
    list.innerHTML = '';
    state.tasks.forEach(function (it, index) {
      list.appendChild(taskItemEl(it, index, state.tasks.length));
    });
    refreshStatuses();
    if (focusId) {
      var input = $('#t-item-' + focusId, list);
      if (input) {
        input.focus();
        input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * 增删改排序
   * ------------------------------------------------------------------ */

  function addMain(afterId) {
    var item = newMain();
    if (!afterId) {
      state.main.push(item);
    } else {
      var idx = state.main.map(function (x) { return x.id; }).indexOf(afterId);
      state.main.splice(idx === -1 ? state.main.length : idx + 1, 0, item);
    }
    renderMain(item.id);
    scheduleSave();
  }

  function addTask(afterId) {
    var item = newTask();
    if (!afterId) {
      state.tasks.push(item);
    } else {
      var idx = state.tasks.map(function (x) { return x.id; }).indexOf(afterId);
      state.tasks.splice(idx === -1 ? state.tasks.length : idx + 1, 0, item);
    }
    renderTasks(item.id);
    scheduleSave();
  }

  function deleteItem(kind, id) {
    var arr = kind === 'main' ? state.main : state.tasks;
    var index = arr.map(function (x) { return x.id; }).indexOf(id);
    if (index === -1) return;
    var removed = arr.splice(index, 1)[0];

    if (kind === 'main') renderMain();
    else renderTasks();

    scheduleSave();

    toast(kind === 'main' ? T.toast.deletedMain : T.toast.deletedTask, {
      action: T.common.undo,
      duration: 6000,
      onAction: function () {
        var list = kind === 'main' ? state.main : state.tasks;
        if (list.some(function (x) { return x.id === removed.id; })) return;
        list.splice(Math.min(index, list.length), 0, removed);
        if (kind === 'main') renderMain(removed.id);
        else renderTasks(removed.id);
        scheduleSave();
        toast(T.common.undone);
      }
    });
  }

  function moveItem(kind, id, dir) {
    var arr = kind === 'main' ? state.main : state.tasks;
    var index = arr.map(function (x) { return x.id; }).indexOf(id);
    var target = index + dir;
    if (index === -1 || target < 0 || target >= arr.length) return;
    var tmp = arr[index];
    arr[index] = arr[target];
    arr[target] = tmp;
    if (kind === 'main') renderMain();
    else renderTasks();
    scheduleSave();
  }

  /* ------------------------------------------------------------------ *
   * 校验
   * ------------------------------------------------------------------ */

  function clearFieldError(name) {
    var field = document.querySelector('[data-field="' + name + '"]');
    if (!field) return;
    field.classList.remove('has-error');
    var msg = field.querySelector('.err-msg');
    if (msg) msg.hidden = true;
    var input = field.querySelector('input,textarea,select');
    if (input) input.removeAttribute('aria-invalid');
  }

  function setFieldError(name, message) {
    var field = document.querySelector('[data-field="' + name + '"]');
    if (!field) return null;
    field.classList.add('has-error');
    var msg = field.querySelector('.err-msg');
    if (msg) {
      msg.textContent = message;
      msg.hidden = false;
    }
    var input = field.querySelector('input,textarea,select');
    if (input) input.setAttribute('aria-invalid', 'true');
    return field;
  }

  function validate() {
    ['theme', 'datetime', 'place', 'attendees', 'main'].forEach(clearFieldError);

    var problems = [];

    if (!String(state.theme || '').trim()) {
      var f1 = setFieldError('theme', T.validate.theme);
      if (f1) problems.push(f1);
    }
    if (!String(state.datetime || '').trim()) {
      var f2 = setFieldError('datetime', T.validate.datetime);
      if (f2) problems.push(f2);
    }
    if (!String(state.place || '').trim()) {
      var f3 = setFieldError('place', T.validate.place);
      if (f3) problems.push(f3);
    }
    if (!state.attendees.length) {
      var f4 = setFieldError('attendees', T.validate.attendees);
      if (f4) problems.push(f4);
    }
    var validMain = state.main.filter(function (it) {
      return String(it.content || '').trim();
    });
    if (!validMain.length) {
      var card = els.mainCard;
      card.classList.add('has-error');
      var err = card.querySelector('.section-error');
      err.textContent = T.validate.main;
      err.hidden = false;
      problems.push(card);
    }

    return problems;
  }

  function guard() {
    var problems = validate();
    if (!problems.length) return true;

    toast(fill(T.validate.left, { n: problems.length }), { type: 'error' });

    var first = problems[0];
    first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    var focusable = first.querySelector('input, textarea, select, button');
    if (focusable) {
      setTimeout(function () {
        focusable.focus({ preventScroll: true });
      }, 320);
    }
    return false;
  }

  /* ------------------------------------------------------------------ *
   * 导出
   * ------------------------------------------------------------------ */

  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 5000);
  }

  function exportTxt() {
    if (!guard()) return;
    var model = MMG.normalize(state);
    var text = MMG.buildTxt(model);
    download(new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' }), MMG.buildFilename(model, 'txt'));
    toast(T.exportToast.txt);
  }

  function exportMarkdown() {
    if (!guard()) return;
    var model = MMG.normalize(state);
    var text = MMG.buildMarkdown(model);
    download(new Blob([text], { type: 'text/markdown;charset=utf-8' }), MMG.buildFilename(model, 'md'));
    toast(T.exportToast.md);
  }

  function exportDocx() {
    if (!guard()) return;
    var model = MMG.normalize(state);
    setDocxBusy(true);
    MMG.buildDocx(model)
      .then(function (blob) {
        download(blob, MMG.buildFilename(model, 'docx'));
        toast(T.exportToast.docx);
      })
      .catch(function (err) {
        console.error(err);
        toast(T.exportToast.docxFailed, { type: 'error' });
      })
      .then(function () {
        setDocxBusy(false);
      });
  }

  function setDocxBusy(busy) {
    $$('[data-act="docx"]').forEach(function (btn) {
      btn.disabled = busy;
      if (btn.dataset.label === undefined) btn.dataset.label = btn.textContent;
      btn.textContent = busy ? T.toolbar.exporting : btn.dataset.label;
    });
    // 桌面端「导出」按钮同步显示状态，避免菜单收起后没有任何反馈
    var label = els.exportLabel;
    if (label) {
      if (label.dataset.label === undefined) label.dataset.label = label.textContent;
      label.textContent = busy ? T.toolbar.exporting : label.dataset.label;
    }
  }

  /* 桌面端把三种导出收进「导出」下拉菜单：按钮负责开关，菜单项各自沿用 data-act */

  var exportOpen = false;

  function exportItems() {
    return els.exportMenu ? $$('.export-item', els.exportMenu) : [];
  }

  function setExportOpen(open) {
    exportOpen = !!open;
    if (!els.exportMenu) return;
    els.exportMenu.hidden = !exportOpen;
    els.exportBtn.setAttribute('aria-expanded', exportOpen ? 'true' : 'false');
  }

  function focusExportItem(index) {
    var items = exportItems();
    if (!items.length) return;
    items[(index + items.length) % items.length].focus({ preventScroll: true });
  }

  function copyText() {
    if (!guard()) return;
    var text = MMG.buildTxt(MMG.normalize(state));

    function fallback() {
      openCopyFallback(text);
    }

    if (!navigator.clipboard || !window.isSecureContext) {
      fallback();
      return;
    }
    navigator.clipboard.writeText(text).then(
      function () {
        toast(T.toast.copied);
      },
      function () {
        fallback();
      }
    );
  }

  /* ------------------------------------------------------------------ *
   * 示例 / 清空
   * ------------------------------------------------------------------ */

  function sampleData() {
    function plus(days) {
      var d = new Date();
      d.setDate(d.getDate() + days);
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    function todayAt(hour) {
      var d = new Date();
      return (
        d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(hour) + ':00'
      );
    }
    var demo = T.sample;
    return {
      v: 1,
      theme: demo.theme,
      datetime: todayAt(14).slice(0, 10),
      place: demo.place,
      host: demo.host,
      recorder: demo.recorder,
      attendees: demo.attendees.slice(),
      type: demo.type,
      customType: '',
      headings: MMG.defaultHeadings(),
      main: demo.main.map(function (it) {
        return { id: uid('m'), title: it.title, content: it.content };
      }),
      tasks: demo.tasks.map(function (it, i) {
        return {
          id: uid('t'),
          title: it.title,
          item: it.item,
          owner: it.owner,
          due: plus(i === 0 ? 5 : 15)
        };
      })
    };
  }

  function applySample() {
    state = sampleData();
    renderAll();
    saveNow();
    toast(T.toast.sampleFilled);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function fillSample() {
    if (!hasContent(state)) {
      applySample();
      return;
    }
    openModal({
      title: T.confirm.sampleTitle,
      body: T.confirm.sampleBody,
      confirmText: T.confirm.sampleOk,
      danger: true
    }).then(function (ok) {
      if (ok) applySample();
    });
  }

  function clearAll() {
    openModal({
      title: T.confirm.clearTitle,
      body: T.confirm.clearBody,
      confirmText: T.confirm.clearOk,
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      state = createEmptyState();
      renderAll();
      clearDraft();
      toast(T.toast.cleared);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  /* ------------------------------------------------------------------ *
   * 渲染全部 / 绑定事件
   * ------------------------------------------------------------------ */

  var headingMeasureCtx = null;

  function headingsOf() {
    if (!state.headings) state.headings = MMG.defaultHeadings();
    return state.headings;
  }

  /** 用 canvas 量文字宽度，让标题输入框贴合内容，避免标题被截断 */
  function fitHeading(input) {
    if (!headingMeasureCtx) {
      headingMeasureCtx = document.createElement('canvas').getContext('2d');
    }
    if (!headingMeasureCtx) return;
    var cs = window.getComputedStyle(input);
    var font = cs.font;
    if (!font) font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    headingMeasureCtx.font = font;
    var text = input.value || DEFAULT_HEADINGS[input.dataset.heading] || '';
    var spacing = parseFloat(cs.letterSpacing) || 0;
    var extra =
      (parseFloat(cs.paddingLeft) || 0) +
      (parseFloat(cs.paddingRight) || 0) +
      (parseFloat(cs.borderLeftWidth) || 0) +
      (parseFloat(cs.borderRightWidth) || 0);
    input.style.width =
      Math.ceil(headingMeasureCtx.measureText(text).width + text.length * spacing + extra + 2) + 'px';
  }

  function updateHeadingReset(key) {
    var btn = els.headingResetMap && els.headingResetMap[key];
    if (!btn) return;
    btn.hidden = String(headingsOf()[key] || '').trim() === DEFAULT_HEADINGS[key];
  }

  function renderHeadings() {
    var headings = headingsOf();
    els.headingInputs.forEach(function (input) {
      var key = input.dataset.heading;
      input.value = headings[key] || DEFAULT_HEADINGS[key];
      fitHeading(input);
      updateHeadingReset(key);
    });
  }

  function onHeadingInput(e) {
    var input = e.currentTarget;
    var key = input.dataset.heading;
    headingsOf()[key] = input.value;
    fitHeading(input);
    updateHeadingReset(key);
    scheduleSave();
  }

  function onHeadingBlur(e) {
    var input = e.currentTarget;
    var key = input.dataset.heading;
    var value = input.value.replace(/\s+/g, ' ').trim();
    var next = value || DEFAULT_HEADINGS[key];
    var changed = headingsOf()[key] !== next;
    headingsOf()[key] = next;
    if (input.value !== next) {
      input.value = next;
      fitHeading(input);
    }
    updateHeadingReset(key);
    if (changed) scheduleSave();
  }

  function resetHeading(key) {
    var input = null;
    els.headingInputs.some(function (el) {
      if (el.dataset.heading === key) {
        input = el;
        return true;
      }
      return false;
    });
    var next = DEFAULT_HEADINGS[key];
    headingsOf()[key] = next;
    if (input) {
      input.value = next;
      fitHeading(input);
    }
    updateHeadingReset(key);
    scheduleSave();
  }

  function renderAll() {
    renderHeadings();
    els.theme.value = state.theme || '';
    els.datetime.value = state.datetime || '';
    els.place.value = state.place || '';
    els.type.value = state.type || '';
    els.customType.value = state.customType || '';
    toggleCustomType();
    renderTags();
    renderMain();
    renderTasks();
    updateSaveLabel();
  }

  function toggleCustomType() {
    var isOther = els.type.value === T.typeOptions.other;
    els.customTypeWrap.hidden = !isOther;
    if (isOther) els.customType.focus();
  }

  function onListInput(kind, e) {
    var target = e.target;
    if (!target.dataset || !target.dataset.k) return;
    var itemEl = target.closest('.item');
    if (!itemEl) return;
    var id = itemEl.dataset.id;
    var arr = kind === 'main' ? state.main : state.tasks;
    var item = arr.filter(function (x) { return x.id === id; })[0];
    if (!item) return;
    item[target.dataset.k] = target.value;
    if (target.tagName === 'TEXTAREA') autoGrow(target);
    refreshStatuses();
    scheduleSave();
  }

  function onListKeydown(kind, e) {
    var target = e.target;
    var itemEl = target.closest ? target.closest('.item') : null;
    if (!itemEl) return;
    var isEnter = e.key === 'Enter';
    if (!isEnter) return;

    var tag = target.tagName;
    var key = target.dataset.k;

    if (kind === 'main') {
      if (tag === 'TEXTAREA' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        addMain(itemEl.dataset.id);
      } else if (tag === 'INPUT' && key === 'title') {
        e.preventDefault();
        addMain(itemEl.dataset.id);
      }
    } else if (tag === 'TEXTAREA') {
      // 工作安排内容：Enter 换行，Ctrl+Enter / Cmd+Enter 新增一条
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        addTask(itemEl.dataset.id);
      }
    } else if (tag === 'INPUT' && key === 'title') {
      e.preventDefault();
      addTask(itemEl.dataset.id);
    }
  }

  function bindEvents() {
    els.theme.addEventListener('input', function () {
      state.theme = els.theme.value;
      clearFieldError('theme');
      scheduleSave();
    });
    els.datetime.addEventListener('input', function () {
      state.datetime = els.datetime.value;
      clearFieldError('datetime');
      scheduleSave();
    });
    els.place.addEventListener('input', function () {
      state.place = els.place.value;
      clearFieldError('place');
      scheduleSave();
    });
    els.host.addEventListener('change', function () {
      state.host = els.host.value;
      scheduleSave();
    });
    els.recorder.addEventListener('change', function () {
      state.recorder = els.recorder.value;
      scheduleSave();
    });
    els.type.addEventListener('change', function () {
      state.type = els.type.value;
      toggleCustomType();
      scheduleSave();
    });
    els.customType.addEventListener('input', function () {
      state.customType = els.customType.value;
      scheduleSave();
    });

    els.headingInputs.forEach(function (input) {
      input.addEventListener('input', onHeadingInput);
      input.addEventListener('blur', onHeadingBlur);
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          input.blur();
        }
      });
    });
    els.headingResets.forEach(function (btn) {
      btn.addEventListener('click', function () {
        resetHeading(btn.dataset.resetHeading);
      });
    });

    els.tagInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，' || e.key === '、' || e.key === ';' || e.key === '；') {
        if (e.key !== 'Enter') e.preventDefault();
        if (els.tagInput.value.trim()) {
          e.preventDefault();
          addTags(els.tagInput.value);
          els.tagInput.value = '';
        } else if (e.key === 'Enter') {
          e.preventDefault();
        }
      } else if (e.key === 'Backspace' && !els.tagInput.value && state.attendees.length) {
        state.attendees.pop();
        renderTags();
        scheduleSave();
      }
    });
    els.tagInput.addEventListener('paste', function (e) {
      var text = (e.clipboardData || window.clipboardData).getData('text');
      if (!text) return;
      e.preventDefault();
      els.tagInput.value = '';
      addTags(text);
    });
    els.tagInput.addEventListener('blur', function () {
      // 失焦时把未提交的内容也保存为标签，避免用户输入后被丢弃
      if (els.tagInput.value.trim()) {
        addTags(els.tagInput.value);
        els.tagInput.value = '';
      }
    });
    els.attendees.addEventListener('click', function (e) {
      if (e.target === els.attendees) els.tagInput.focus();
    });

    els.mainList.addEventListener('input', function (e) { onListInput('main', e); });
    els.mainList.addEventListener('keydown', function (e) { onListKeydown('main', e); });
    els.mainList.addEventListener('click', function (e) {
      var itemEl = e.target.closest('.item');
      if (!itemEl) return;
      if (e.target.dataset && e.target.dataset.del) deleteItem('main', itemEl.dataset.id);
      if (e.target.dataset && e.target.dataset.move) {
        moveItem('main', itemEl.dataset.id, e.target.dataset.move === 'up' ? -1 : 1);
      }
    });

    els.taskList.addEventListener('input', function (e) { onListInput('task', e); });
    els.taskList.addEventListener('keydown', function (e) { onListKeydown('task', e); });
    els.taskList.addEventListener('click', function (e) {
      var itemEl = e.target.closest('.item');
      if (!itemEl) return;
      if (e.target.dataset && e.target.dataset.del) deleteItem('task', itemEl.dataset.id);
      if (e.target.dataset && e.target.dataset.move) {
        moveItem('task', itemEl.dataset.id, e.target.dataset.move === 'up' ? -1 : 1);
      }
    });

    els.addMain.addEventListener('click', function () { addMain(); });
    els.addTask.addEventListener('click', function () { addTask(); });

    // 导出下拉菜单：点击按钮开关，点击外部 / Esc 收起；方向键在菜单内循环移动
    els.exportBtn.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      if (!exportOpen) setExportOpen(true);
      focusExportItem(e.key === 'ArrowUp' ? -1 : 0);
    });

    els.exportMenu.addEventListener('keydown', function (e) {
      if (!exportOpen) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusExportItem(exportItems().indexOf(document.activeElement) + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        focusExportItem(exportItems().indexOf(document.activeElement) - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        focusExportItem(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        focusExportItem(-1);
      } else if (e.key === 'Tab') {
        setExportOpen(false);
      }
    });

    document.addEventListener('keydown', function (e) {
      if (!exportOpen || e.key !== 'Escape') return;
      e.preventDefault();
      setExportOpen(false);
      els.exportBtn.focus({ preventScroll: true });
    });

    document.addEventListener('click', function (e) {
      if (!exportOpen) return;
      if (els.exportWrap && els.exportWrap.contains(e.target)) return;
      setExportOpen(false);
    });

    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var act = btn.dataset.act;
      if (act === 'export') {
        setExportOpen(!exportOpen);
        return;
      }
      if (exportOpen) setExportOpen(false);
      if (act === 'copy') copyText();
      else if (act === 'txt') exportTxt();
      else if (act === 'md') exportMarkdown();
      else if (act === 'docx') exportDocx();
      else if (act === 'sample') fillSample();
      else if (act === 'clear') clearAll();
    });

    els.mMore.addEventListener('click', openSheet);

    window.addEventListener('beforeunload', function () {
      if (saveTimer) saveNow();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && saveTimer) saveNow();
    });

    // 窗口尺寸变化（转屏 / 改窗口大小）后重新计算多行输入框高度，避免文字被裁切
    var resizeTimer = null;
    function relayoutTextareas() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        $$('.list textarea').forEach(autoGrow);
      }, 120);
    }
    window.addEventListener('resize', relayoutTextareas);
    window.addEventListener('orientationchange', relayoutTextareas);
  }

  function openSheet() {
    var actions = [
      { act: 'txt', label: T.sheet.txt },
      { act: 'md', label: T.sheet.md },
      { act: 'docx', label: T.sheet.docx },
      { act: 'sample', label: T.sheet.sample },
      { act: 'clear', label: T.sheet.clear, danger: true }
    ];

    var overlay = document.createElement('div');
    overlay.className = 'overlay sheet-overlay';
    var sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');

    var grab = document.createElement('div');
    grab.className = 'sheet-grab';
    sheet.appendChild(grab);

    actions.forEach(function (a) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sheet-item' + (a.danger ? ' danger' : '');
      btn.dataset.act = a.act;
      btn.textContent = a.label;
      sheet.appendChild(btn);
    });

    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'sheet-item cancel';
    cancel.textContent = T.sheet.cancel;
    sheet.appendChild(cancel);

    overlay.appendChild(sheet);
    els.modalHost.appendChild(overlay);
    document.body.classList.add('modal-open');

    function close() {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('modal-open');
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('mousedown', function (e) {
      if (e.target === overlay) close();
    });
    cancel.addEventListener('click', close);
    sheet.addEventListener('click', function (e) {
      var btn = e.target.closest('.sheet-item');
      if (!btn || !btn.dataset.act) return;
      // 阻止事件继续冒泡到 document 上的 [data-act] 分发器：
      // 否则面板项会被执行两次（例如清空会叠出两层确认弹窗，关掉一层后还留一层）。
      e.stopPropagation();
      close();
      var map = {
        copy: copyText,
        txt: exportTxt,
        md: exportMarkdown,
        docx: exportDocx,
        sample: fillSample,
        clear: clearAll
      };
      if (map[btn.dataset.act]) map[btn.dataset.act]();
    });

    requestAnimationFrame(function () {
      overlay.classList.add('show');
    });
  }

  /* ------------------------------------------------------------------ *
   * 启动
   * ------------------------------------------------------------------ */

  /** 把 strings.js 的静态文案写入页面：template.html 里用 data-t 等属性占位 */
  function applyStaticStrings() {
    function get(key) {
      return key.split('.').reduce(function (obj, part) {
        return obj == null ? undefined : obj[part];
      }, T);
    }
    $$('[data-t]').forEach(function (el) {
      var value = get(el.getAttribute('data-t'));
      if (value != null) el.textContent = value;
    });
    $$('[data-t-ph]').forEach(function (el) {
      var value = get(el.getAttribute('data-t-ph'));
      if (value != null) el.placeholder = value;
    });
    $$('[data-t-title]').forEach(function (el) {
      var value = get(el.getAttribute('data-t-title'));
      if (value != null) el.title = value;
    });
    $$('[data-t-aria]').forEach(function (el) {
      var value = get(el.getAttribute('data-t-aria'));
      if (value != null) el.setAttribute('aria-label', value);
    });
    $$('[data-t-content]').forEach(function (el) {
      var value = get(el.getAttribute('data-t-content'));
      if (value != null) el.setAttribute('content', value);
    });
  }

  function init() {
    applyStaticStrings();
    els.theme = $('#theme');
    els.datetime = $('#datetime');
    els.place = $('#place');
    els.host = $('#host');
    els.recorder = $('#recorder');
    els.type = $('#type');
    els.customType = $('#customType');
    els.customTypeWrap = $('#customTypeWrap');
    els.attendees = $('#attendees');
    els.attendeesCount = $('#attendeesCount');
    els.tagInput = $('#tagInput');
    els.mainList = $('#mainList');
    els.taskList = $('#taskList');
    els.addMain = $('#addMain');
    els.addTask = $('#addTask');
    els.mainNote = $('#mainNote');
    els.taskNote = $('#taskNote');
    els.mainCard = $('#mainCard');
    els.mMore = $('#mMore');
    els.exportWrap = $('#exportWrap');
    els.exportBtn = $('#exportBtn');
    els.exportMenu = $('#exportMenu');
    els.exportLabel = els.exportBtn.querySelector('.export-label');
    els.toastHost = $('#toastHost');
    els.modalHost = $('#modalHost');
    els.saveLabel = $('#saveLabel');
    els.headingInputs = $$('.heading-input');
    els.headingResets = $$('.heading-reset');
    els.headingResetMap = {};
    els.headingResets.forEach(function (btn) {
      els.headingResetMap[btn.dataset.resetHeading] = btn;
    });

    var restored = loadDraft();
    if (!restored) {
      state.datetime = defaultDate();
    }
    renderAll();
    bindEvents();

    // 首次使用：会议时间保持默认；恢复草稿时给一次明确提示
    if (restored) {
      setTimeout(function () {
        toast(T.toast.restored);
      }, 500);
    }
    updateSaveLabel();
  }

  /* ------------------------------------------------------------------ *
   * 对外集成接口：供同页的 ai.js（AI 智能填表）读写表单状态
   * ------------------------------------------------------------------ */

  window.MMGApp = {
    getState: function () { return state; },
    applyState: function (next) {
      state = next;
      renderAll();
      saveNow();
    },
    renderAll: renderAll,
    saveNow: saveNow,
    toast: toast,
    openModal: openModal
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
