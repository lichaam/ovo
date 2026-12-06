/**
 * 酒馆助手脚本急救管理器 (TH Script Rescue)
 * 专门用于：酒馆拓展栏内部 / 酒馆助手面板被脚本隐藏或无法点击时，
 * 直接通过独立悬浮窗接管酒馆助手的全局、预设、角色卡脚本并恢复拓展栏 UI。
 */

const MODULE_NAME = 'th_script_rescue';
const DEFAULT_SETTINGS = {
  showFloatingButton: true,
};

// 检测可能隐藏或破坏拓展栏/酒馆界面的危险关键字
const SUSPECT_UI_REGEX =
  /(extensions_settings|rm_extensions_block|extensions-settings-button|top-bar|top-settings|inline-drawer|tavern_helper|js-slash-runner|drawer-content|display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0|pointer-events\s*:\s*none|clip-path|\.hide\s*\(|\.remove\s*\(|createElement\s*\(\s*['"]style['"])/i;

let currentScope = 'global'; // 'global' | 'preset' | 'character'
let searchKeyword = '';
let onlySuspect = false;

function getContextSafe() {
  return window.SillyTavern?.getContext?.() || {};
}

function getPluginSettings() {
  const ctx = getContextSafe();
  if (!ctx.extensionSettings) return { ...DEFAULT_SETTINGS };
  if (!ctx.extensionSettings[MODULE_NAME]) {
    ctx.extensionSettings[MODULE_NAME] = { ...DEFAULT_SETTINGS };
  }
  return ctx.extensionSettings[MODULE_NAME];
}

function savePluginSettings() {
  const ctx = getContextSafe();
  ctx.saveSettingsDebounced?.();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function deepCloneJson(obj) {
  return JSON.parse(JSON.stringify(obj ?? []));
}

function notify(type, msg) {
  if (window.toastr?.[type]) {
    window.toastr[type](msg, '酒馆助手急救');
  } else {
    console.log(`[TH-Rescue][${type}]`, msg);
  }
}

/**
 * 强行恢复被隐藏的整个拓展栏内容、抽屉、以及酒馆助手面板
 */
function forceRestoreExtensionsUI() {
  const styleId = 'th-rescue-force-ui-style';
  let styleEl = document.getElementById(styleId);
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }

  // 用最高优先级规则覆盖其他脚本注入的隐藏 CSS
  styleEl.textContent = `
    html body #top-bar,
    html body #top-settings-holder,
    html body #extensions-settings-button,
    html body #extensions-settings-button .drawer-toggle {
      display: flex !important;
      visibility: visible !important;
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: none !important;
    }

    html body #rm_extensions_block.openDrawer,
    html body #extensions_settings,
    html body #extensions_settings2,
    html body #extensions_settings > *,
    html body #extensions_settings2 > *,
    html body #extensions_settings .inline-drawer,
    html body #extensions_settings2 .inline-drawer,
    html body #extensions_settings .inline-drawer-header,
    html body #extensions_settings2 .inline-drawer-header,
    html body .extension_container,
    html body [id*="tavern_helper" i],
    html body [id*="js_slash" i],
    html body [class*="tavern_helper" i] {
      display: block !important;
      visibility: visible !important;
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: none !important;
      clip-path: none !important;
      max-height: none !important;
      width: auto !important;
      height: auto !important;
    }
  `;

  // 清除脚本直接写到元素 style 上的隐藏属性
  const targets = document.querySelectorAll(
    '#top-bar, #top-settings-holder, #extensions-settings-button, #rm_extensions_block, #extensions_settings, #extensions_settings2, #extensions_settings *, #extensions_settings2 *'
  );
  targets.forEach((el) => {
    if (el.style.display === 'none') el.style.removeProperty('display');
    if (el.style.visibility === 'hidden') el.style.setProperty('visibility', 'visible', 'important');
    if (el.style.opacity === '0') el.style.setProperty('opacity', '1', 'important');
    if (el.style.pointerEvents === 'none') el.style.setProperty('pointer-events', 'auto', 'important');
    if (el.style.height === '0px' || el.style.maxHeight === '0px') {
      el.style.removeProperty('height');
      el.style.removeProperty('max-height');
    }
  });

  // 移除可能遮挡整个页面的全屏透明遮罩（保留酒馆原生弹窗和本急救插件）
  document.querySelectorAll('body > div, body > iframe').forEach((el) => {
    if (el.id === 'th-rescue-overlay' || el.id === 'shadow_popup' || el.id === 'dialogue_popup') return;
    const cs = getComputedStyle(el);
    const z = Number(cs.zIndex) || 0;
    if (cs.position === 'fixed' && z > 1000 && cs.pointerEvents !== 'none') {
      const rect = el.getBoundingClientRect();
      if (rect.width >= window.innerWidth * 0.8 && rect.height >= window.innerHeight * 0.8 && parseFloat(cs.opacity) < 0.15) {
        el.style.setProperty('pointer-events', 'none', 'important');
        el.style.setProperty('display', 'none', 'important');
      }
    }
  });

  notify('success', '已强行恢复拓展栏与酒馆助手界面！建议在下方先禁用/删除问题脚本，再刷新网页。');
}

/**
 * 读取指定作用域脚本（优先走 TavernHelper，旧版本/异常时走底层兜底）
 */
function loadScriptTrees(scope) {
  if (window.TavernHelper?.getScriptTrees) {
    try {
      const trees = window.TavernHelper.getScriptTrees({ type: scope });
      return { source: 'TavernHelper API', trees: deepCloneJson(trees || []) };
    } catch (err) {
      console.warn('[TH-Rescue] TavernHelper.getScriptTrees 调用失败，启用兜底读取:', err);
    }
  }

  const ctx = getContextSafe();

  if (scope === 'global') {
    const raw =
      ctx.extensionSettings?.tavern_helper?.script?.scripts ??
      ctx.extensionSettings?.tavern_helper?.scripts ??
      [];
    return { source: '兜底(全局配置)', trees: deepCloneJson(raw) };
  }

  if (scope === 'character') {
    const char = ctx.characters?.[ctx.characterId];
    const th = char?.data?.extensions?.tavern_helper;
    const raw = th?.script?.scripts ?? th?.scripts ?? [];
    return { source: '兜底(角色卡数据)', trees: deepCloneJson(raw) };
  }

  if (scope === 'preset') {
    const th = ctx.chatCompletionSettings?.extensions?.tavern_helper;
    const raw = th?.script?.scripts ?? th?.scripts ?? [];
    return { source: '兜底(预设数据)', trees: deepCloneJson(raw) };
  }

  return { source: '未获取到', trees: [] };
}

/**
 * 保存指定作用域脚本
 */
async function saveScriptTrees(scope, trees) {
  const cleanTrees = deepCloneJson(trees);

  if (window.TavernHelper?.replaceScriptTrees) {
    try {
      await Promise.resolve(window.TavernHelper.replaceScriptTrees(cleanTrees, { type: scope }));
      notify('success', `已通过 TavernHelper 保存 [${scope}] 脚本列表！`);
      return true;
    } catch (err) {
      console.warn('[TH-Rescue] TavernHelper.replaceScriptTrees 失败，尝试兜底写入:', err);
    }
  }

  const ctx = getContextSafe();

  if (scope === 'global' && ctx.extensionSettings?.tavern_helper) {
    if (ctx.extensionSettings.tavern_helper.script?.scripts) {
      ctx.extensionSettings.tavern_helper.script.scripts = cleanTrees;
    } else {
      ctx.extensionSettings.tavern_helper.scripts = cleanTrees;
    }
    ctx.saveSettingsDebounced?.();
    notify('warning', '已写入全局底层配置，请点击右下角“刷新酒馆网页”使其生效！');
    return true;
  }

  if (scope === 'character' && ctx.characterId !== undefined && ctx.characters?.[ctx.characterId]) {
    const oldTh = deepCloneJson(ctx.characters[ctx.characterId]?.data?.extensions?.tavern_helper || {});
    if (oldTh.script?.scripts) {
      oldTh.script.scripts = cleanTrees;
    } else {
      oldTh.scripts = cleanTrees;
    }
    if (typeof ctx.writeExtensionField === 'function') {
      await ctx.writeExtensionField(ctx.characterId, 'tavern_helper', oldTh);
      notify('warning', '已写入角色卡底层配置，请刷新酒馆网页生效！');
      return true;
    }
  }

  if (scope === 'preset' && ctx.chatCompletionSettings?.extensions?.tavern_helper) {
    const th = ctx.chatCompletionSettings.extensions.tavern_helper;
    if (th.script?.scripts) {
      th.script.scripts = cleanTrees;
    } else {
      th.scripts = cleanTrees;
    }
    ctx.saveSettingsDebounced?.();
    notify('warning', '已写入预设底层配置，请刷新酒馆网页生效！');
    return true;
  }

  notify('error', `无法保存 [${scope}]：未检测到 TavernHelper 接口或对应存档。`);
  return false;
}

function getChildrenKey(node) {
  if (Array.isArray(node?.scripts)) return 'scripts';
  if (Array.isArray(node?.children)) return 'children';
  return null;
}

function isFolderNode(node) {
  return node?.type === 'folder' || getChildrenKey(node) !== null;
}

function isSuspectScript(node) {
  if (!node || isFolderNode(node)) return false;
  return SUSPECT_UI_REGEX.test(node.content || '');
}

function matchesFilter(node) {
  const kw = searchKeyword.trim().toLowerCase();
  const childrenKey = getChildrenKey(node);

  if (childrenKey) {
    const selfMatch = !onlySuspect && (!kw || (node.name || '').toLowerCase().includes(kw));
    const childMatch = node[childrenKey].some((c) => matchesFilter(c));
    return selfMatch || childMatch;
  }

  if (onlySuspect && !isSuspectScript(node)) return false;
  if (!kw) return true;
  return (
    (node.name || '').toLowerCase().includes(kw) ||
    (node.content || '').toLowerCase().includes(kw) ||
    (node.id || '').toLowerCase().includes(kw)
  );
}

function mutateTreeByPath(trees, pathArr, actionFn) {
  const next = deepCloneJson(trees);
  let parentArr = next;
  for (let i = 0; i < pathArr.length - 1; i++) {
    const node = parentArr[pathArr[i]];
    const key = getChildrenKey(node);
    if (!key) return next;
    parentArr = node[key];
  }
  const idx = pathArr[pathArr.length - 1];
  actionFn(parentArr, idx);
  return next;
}

function disableAllInTree(trees) {
  return trees.map((node) => {
    const copy = { ...node, enabled: false };
    const key = getChildrenKey(copy);
    if (key) {
      copy[key] = disableAllInTree(copy[key]);
    }
    return copy;
  });
}

function exportJsonBackup(scope, trees) {
  const blob = new Blob([JSON.stringify(trees, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tavern-helper-${scope}-scripts-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  notify('info', `已导出 ${scope} 脚本备份`);
}

function renderScriptList() {
  const $body = $('#th-rescue-body');
  const $sourceBadge = $('#th-rescue-source-badge');
  if (!$body.length) return;

  const { source, trees } = loadScriptTrees(currentScope);
  $sourceBadge.text(`数据源: ${source}`);

  if (!trees.length) {
    $body.html(
      `<div class="th-rescue-empty">当前 [${escapeHtml(currentScope)}] 中没有脚本（如果你把脚本导入在角色卡或预设里，请切换上方标签页）。</div>`
    );
    return;
  }

  const renderNodes = (nodes, parentPath = []) => {
    let html = '';
    nodes.forEach((node, idx) => {
      if (!matchesFilter(node)) return;
      const path = [...parentPath, idx];
      const pathStr = path.join('-');
      const folder = isFolderNode(node);
      const suspect = isSuspectScript(node);
      const childrenKey = getChildrenKey(node);
      const checked = node.enabled !== false ? 'checked' : '';
      const contentLen = (node.content || '').length;

      html += `
        <div class="th-rescue-item ${folder ? 'folder' : ''} ${suspect ? 'suspect' : ''}" data-path="${pathStr}">
          <div class="th-rescue-item-row">
            <div class="th-rescue-item-left">
              <input type="checkbox" class="th-rescue-toggle" data-action="toggle" data-path="${pathStr}" ${checked} title="启用/禁用" />
              <div>
                <div class="th-rescue-name">
                  ${folder ? '📁 ' : '📜 '}${escapeHtml(node.name || '未命名脚本')}
                  ${suspect ? '<span class="th-rescue-warn-tag">⚠️ 疑似隐藏/修改了拓展栏UI</span>' : ''}
                </div>
                <div class="th-rescue-meta">
                  ${folder ? `文件夹 · ${(node[childrenKey] || []).length} 项` : `字符数: ${contentLen} · ID: ${escapeHtml(node.id || '无')}`}
                </div>
              </div>
            </div>
            <div class="th-rescue-actions">
              ${!folder ? `<button type="button" class="th-rescue-btn" data-action="edit" data-path="${pathStr}">查看/编辑源码</button>` : ''}
              <button type="button" class="th-rescue-btn th-rescue-btn-danger" data-action="delete" data-path="${pathStr}">删除</button>
            </div>
          </div>
          ${
            !folder
              ? `
            <div class="th-rescue-editor" id="th-rescue-editor-${pathStr}">
              <textarea class="th-rescue-textarea" id="th-rescue-code-${pathStr}">${escapeHtml(node.content || '')}</textarea>
              <div class="th-rescue-actions">
                <button type="button" class="th-rescue-btn th-rescue-btn-primary" data-action="save-code" data-path="${pathStr}">保存源码修改</button>
                <button type="button" class="th-rescue-btn" data-action="close-code" data-path="${pathStr}">收起</button>
              </div>
            </div>`
              : ''
          }
          ${
            childrenKey && node[childrenKey].length
              ? `<div class="th-rescue-children">${renderNodes(node[childrenKey], path)}</div>`
              : ''
          }
        </div>
      `;
    });
    return html;
  };

  const rendered = renderNodes(trees);
  $body.html(rendered || '<div class="th-rescue-empty">没有匹配当前搜索条件的脚本。</div>');
}

function ensureModalAndFab() {
  if (!document.getElementById('th-rescue-fab')) {
    const fab = document.createElement('button');
    fab.id = 'th-rescue-fab';
    fab.type = 'button';
    fab.title = '打开酒馆助手脚本急救管理器 (Alt+Shift+M)';
    fab.textContent = '🛠️ 酒馆助手急救';
    fab.addEventListener('click', () => openRescueModal());
    document.body.appendChild(fab);
  }
  updateFabVisibility();

  if (!document.getElementById('th-rescue-overlay')) {
    const overlayHtml = `
      <div id="th-rescue-overlay" role="dialog" aria-modal="true">
        <div id="th-rescue-modal">
          <div class="th-rescue-header">
            <div class="th-rescue-title">
              🛠️ 酒馆助手脚本急救管理器
              <span class="th-rescue-badge" id="th-rescue-source-badge">就绪</span>
            </div>
            <div class="th-rescue-actions">
              <button type="button" class="th-rescue-btn th-rescue-btn-success" id="th-rescue-unhide-ui">✨ 强行恢复拓展栏/酒馆助手界面</button>
              <button type="button" class="th-rescue-btn" id="th-rescue-close">关闭 (Esc)</button>
            </div>
          </div>

          <div class="th-rescue-toolbar">
            <div class="th-rescue-tabs">
              <button type="button" class="th-rescue-tab active" data-scope="global">🌐 全局脚本</button>
              <button type="button" class="th-rescue-tab" data-scope="preset">⚙️ 预设脚本</button>
              <button type="button" class="th-rescue-tab" data-scope="character">👤 角色卡脚本</button>
            </div>
            <div class="th-rescue-actions">
              <button type="button" class="th-rescue-btn" id="th-rescue-refresh">🔄 刷新</button>
              <button type="button" class="th-rescue-btn" id="th-rescue-export">💾 导出备份</button>
              <button type="button" class="th-rescue-btn th-rescue-btn-danger" id="th-rescue-disable-all">⛔ 全部禁用</button>
            </div>
          </div>

          <div class="th-rescue-search-row">
            <input type="text" class="th-rescue-input" id="th-rescue-search" placeholder="搜索脚本名或代码关键词（如 extensions / display / hide）..." />
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;white-space:nowrap;">
              <input type="checkbox" class="th-rescue-toggle" id="th-rescue-only-suspect" />
              只看疑似改UI脚本
            </label>
          </div>

          <div class="th-rescue-body" id="th-rescue-body"></div>

          <div class="th-rescue-footer">
            <span>提示：找到红框标记的问题脚本点“删除”或取消勾选，再点右侧刷新网页即可彻底恢复！快捷键 <b>Alt+Shift+M</b></span>
            <button type="button" class="th-rescue-btn" id="th-rescue-reload-page">🔁 刷新酒馆网页</button>
          </div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', overlayHtml);
    bindModalEvents();
  }
}

function bindModalEvents() {
  const $overlay = $('#th-rescue-overlay');

  $('#th-rescue-close').off('click').on('click', closeRescueModal);
  $overlay.off('click').on('click', (e) => {
    if (e.target === $overlay[0]) closeRescueModal();
  });

  $('#th-rescue-unhide-ui').off('click').on('click', forceRestoreExtensionsUI);
  $('#th-rescue-reload-page').off('click').on('click', () => location.reload());
  $('#th-rescue-refresh').off('click').on('click', renderScriptList);

  $('#th-rescue-export').off('click').on('click', () => {
    const { trees } = loadScriptTrees(currentScope);
    exportJsonBackup(currentScope, trees);
  });

  $('#th-rescue-disable-all').off('click').on('click', async () => {
    const { trees } = loadScriptTrees(currentScope);
    if (!trees.length) return;
    if (!confirm(`确定要一键禁用 [${currentScope}] 中的全部脚本吗？`)) return;
    await saveScriptTrees(currentScope, disableAllInTree(trees));
    renderScriptList();
  });

  $('.th-rescue-tab').off('click').on('click', function () {
    $('.th-rescue-tab').removeClass('active');
    $(this).addClass('active');
    currentScope = $(this).data('scope');
    renderScriptList();
  });

  $('#th-rescue-search').off('input').on('input', function () {
    searchKeyword = $(this).val() || '';
    renderScriptList();
  });

  $('#th-rescue-only-suspect').off('change').on('change', function () {
    onlySuspect = this.checked;
    renderScriptList();
  });

  $('#th-rescue-body').off('click change').on('click change', '[data-action]', async function (e) {
    const $el = $(this);
    const action = $el.data('action');
    const pathStr = String($el.data('path'));
    const pathArr = pathStr.split('-').map(Number);

    if (action === 'toggle' && e.type === 'change') {
      const checked = this.checked;
      const { trees } = loadScriptTrees(currentScope);
      const next = mutateTreeByPath(trees, pathArr, (arr, idx) => {
        if (arr[idx]) arr[idx].enabled = checked;
      });
      await saveScriptTrees(currentScope, next);
      renderScriptList();
      return;
    }

    if (e.type !== 'click') return;

    if (action === 'edit') {
      $(`#th-rescue-editor-${pathStr}`).toggleClass('open');
    } else if (action === 'close-code') {
      $(`#th-rescue-editor-${pathStr}`).removeClass('open');
    } else if (action === 'save-code') {
      const newCode = $(`#th-rescue-code-${pathStr}`).val();
      const { trees } = loadScriptTrees(currentScope);
      const next = mutateTreeByPath(trees, pathArr, (arr, idx) => {
        if (arr[idx]) arr[idx].content = newCode;
      });
      await saveScriptTrees(currentScope, next);
      renderScriptList();
    } else if (action === 'delete') {
      const { trees } = loadScriptTrees(currentScope);
      let targetName = '该脚本';
      mutateTreeByPath(trees, pathArr, (arr, idx) => {
        if (arr[idx]) targetName = arr[idx].name || targetName;
      });
      if (!confirm(`确定要彻底删除 "${targetName}" 吗？`)) return;
      const next = mutateTreeByPath(trees, pathArr, (arr, idx) => {
        arr.splice(idx, 1);
      });
      await saveScriptTrees(currentScope, next);
      renderScriptList();
    }
  });
}

function openRescueModal() {
  ensureModalAndFab();
  renderScriptList();
  $('#th-rescue-overlay').addClass('open');
}

function closeRescueModal() {
  $('#th-rescue-overlay').removeClass('open');
}

function updateFabVisibility() {
  const settings = getPluginSettings();
  const fab = document.getElementById('th-rescue-fab');
  if (!fab) return;
  fab.style.setProperty('display', settings.showFloatingButton ? 'inline-flex' : 'none', 'important');
}

function injectExtensionSettingsPanel() {
  const $container = $('#extensions_settings2').length ? $('#extensions_settings2') : $('#extensions_settings');
  if (!$container.length || document.getElementById('th-rescue-ext-drawer')) return;

  const settings = getPluginSettings();
  const html = `
    <div id="th-rescue-ext-drawer" class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>🛠️ 酒馆助手脚本急救管理器</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content th-rescue-settings-box">
        <label class="checkbox_label">
          <input type="checkbox" id="th-rescue-show-fab" ${settings.showFloatingButton ? 'checked' : ''} />
          <span>在屏幕右下角显示悬浮急救按钮</span>
        </label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="menu_button" id="th-rescue-open-from-settings">打开酒馆助手脚本管理器</button>
          <button type="button" class="menu_button" id="th-rescue-restore-from-settings">强行恢复拓展栏界面</button>
        </div>
      </div>
    </div>
  `;
  $container.append(html);

  $('#th-rescue-show-fab').off('change').on('change', function () {
    const s = getPluginSettings();
    s.showFloatingButton = this.checked;
    savePluginSettings();
    updateFabVisibility();
  });

  $('#th-rescue-open-from-settings').off('click').on('click', openRescueModal);
  $('#th-rescue-restore-from-settings').off('click').on('click', forceRestoreExtensionsUI);
}

function registerHotkeyAndSlash() {
  $(document)
    .off('keydown.thRescue')
    .on('keydown.thRescue', (e) => {
      if (e.altKey && e.shiftKey && (e.key === 'M' || e.key === 'm')) {
        e.preventDefault();
        if ($('#th-rescue-overlay').hasClass('open')) {
          closeRescueModal();
        } else {
          openRescueModal();
        }
      } else if (e.key === 'Escape' && $('#th-rescue-overlay').hasClass('open')) {
        closeRescueModal();
      }
    });

  try {
    const ctx = getContextSafe();
    if (ctx.SlashCommandParser && ctx.SlashCommand) {
      ctx.SlashCommandParser.addCommandObject(
        ctx.SlashCommand.fromProps({
          name: 'th-rescue',
          aliases: ['thm'],
          callback: () => {
            openRescueModal();
            return '';
          },
          helpString: '打开酒馆助手脚本急救管理器',
        })
      );
    }
  } catch (err) {
    console.debug('[TH-Rescue] 斜杠命令跳过:', err);
  }
}

jQuery(async () => {
  ensureModalAndFab();
  injectExtensionSettingsPanel();
  registerHotkeyAndSlash();

  const ctx = getContextSafe();
  if (ctx.eventSource && ctx.event_types?.APP_READY) {
    ctx.eventSource.on(ctx.event_types.APP_READY, () => {
      ensureModalAndFab();
      injectExtensionSettingsPanel();
    });
  }
});