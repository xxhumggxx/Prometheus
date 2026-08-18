// Frontend for the Prometheus local obfuscator web app.
const $ = (id) => document.getElementById(id);

let META = { steps: [], presets: {} };
let STEP_BY_NAME = {};
let pipeline = []; // [{ name, enabled, settings: {...} }]

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
async function init() {
  const res = await fetch('/api/meta');
  META = await res.json();
  STEP_BY_NAME = Object.fromEntries(META.steps.map((s) => [s.name, s]));

  const status = $('luaStatus');
  if (META.luaAvailable) {
    status.textContent = `Lua: ${META.luaBin}`;
  } else {
    status.textContent = 'No Lua interpreter found — install lua5.1 / luajit';
    status.classList.add('bad');
  }

  // Preset dropdown
  const presetSel = $('preset');
  for (const name of Object.keys(META.presets)) {
    presetSel.add(new Option(name, name));
  }
  presetSel.add(new Option('Custom', 'Custom'));
  presetSel.value = 'Medium';
  presetSel.addEventListener('change', () => loadPreset(presetSel.value));

  // Add-step dropdown
  const addSel = $('addStepSelect');
  for (const s of META.steps) addSel.add(new Option(s.label, s.name));

  $('addStepBtn').addEventListener('click', () => {
    addStep($('addStepSelect').value);
    $('preset').value = 'Custom';
  });
  $('obfuscateBtn').addEventListener('click', obfuscate);
  $('copyBtn').addEventListener('click', copyOutput);
  $('downloadBtn').addEventListener('click', downloadOutput);

  setupFileHandling();
  loadPreset('Medium');
}

function defaultSettings(def) {
  const s = {};
  for (const setting of def.settings) s[setting.key] = setting.default;
  return s;
}

function loadPreset(name) {
  if (name === 'Custom') return;
  const names = META.presets[name] || [];
  pipeline = names.map((n) => ({ name: n, enabled: true, settings: defaultSettings(STEP_BY_NAME[n]) }));
  // Apply preset-specific setting overrides that mirror src/presets.lua.
  applyPresetOverrides(name);
  renderSteps();
}

// Mirrors non-default settings baked into the Lua presets so the UI matches.
function applyPresetOverrides(name) {
  const set = (stepName, key, val, occurrence = 0) => {
    let seen = 0;
    for (const step of pipeline) {
      if (step.name === stepName) {
        if (seen === occurrence) { step.settings[key] = val; return; }
        seen++;
      }
    }
  };
  if (name === 'Medium' || name === 'Strong' || name === 'Maximum') {
    set('AntiTamper', 'UseDebug', false);
    for (const step of pipeline) {
      if (step.name === 'ConstantArray') {
        step.settings.Threshold = 1;
        step.settings.StringsOnly = true;
        step.settings.Shuffle = true;
        step.settings.Rotate = true;
        step.settings.LocalWrapperThreshold = 0;
      }
      if (step.name === 'NumbersToExpressions' && (name === 'Strong' || name === 'Maximum')) {
        step.settings.NumberRepresentationMutation = true;
      }
    }
  }
  if (name === 'Weak') {
    for (const step of pipeline) {
      if (step.name === 'ConstantArray') { step.settings.Threshold = 1; step.settings.StringsOnly = true; }
    }
  }
  if (name === 'Maximum') {
    for (const step of pipeline) {
      if (step.name === 'OpaquePredicates') step.settings.Count = 5;
      if (step.name === 'AntiDebug') { step.settings.Mode = 'error'; step.settings.DetectHooks = true; }
    }
  }
}

function addStep(name) {
  pipeline.push({ name, enabled: true, settings: defaultSettings(STEP_BY_NAME[name]) });
  renderSteps();
}

// ---------------------------------------------------------------------------
// Rendering pipeline steps
// ---------------------------------------------------------------------------
function renderSteps() {
  const list = $('stepList');
  list.innerHTML = '';
  pipeline.forEach((step, idx) => {
    const def = STEP_BY_NAME[step.name];
    const el = document.createElement('div');
    el.className = 'step' + (step.enabled ? '' : ' disabled');

    const top = document.createElement('div');
    top.className = 'step-top';

    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = step.enabled;
    chk.title = 'Enable / disable';
    chk.addEventListener('change', () => { step.enabled = chk.checked; renderSteps(); });

    const nameSpan = document.createElement('span');
    nameSpan.className = 'step-name';
    nameSpan.textContent = `${idx + 1}. ${def.label}`;

    const groupSpan = document.createElement('span');
    groupSpan.className = 'step-group';
    groupSpan.textContent = def.group;

    const up = iconBtn('▲', 'Move up', () => move(idx, -1));
    const down = iconBtn('▼', 'Move down', () => move(idx, 1));
    const del = iconBtn('✕', 'Remove', () => { pipeline.splice(idx, 1); $('preset').value = 'Custom'; renderSteps(); });

    top.append(chk, nameSpan, groupSpan, up, down, del);
    el.appendChild(top);

    const desc = document.createElement('div');
    desc.className = 'step-desc';
    desc.textContent = def.description;
    el.appendChild(desc);

    if (def.settings.length) {
      const settingsWrap = document.createElement('div');
      settingsWrap.className = 'step-settings';
      for (const s of def.settings) settingsWrap.appendChild(settingControl(step, s));
      el.appendChild(settingsWrap);
    }

    list.appendChild(el);
  });
}

function iconBtn(text, title, onClick) {
  const b = document.createElement('button');
  b.className = 'icon-btn';
  b.textContent = text;
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

function move(idx, dir) {
  const j = idx + dir;
  if (j < 0 || j >= pipeline.length) return;
  [pipeline[idx], pipeline[j]] = [pipeline[j], pipeline[idx]];
  $('preset').value = 'Custom';
  renderSteps();
}

function settingControl(step, s) {
  const wrap = document.createElement('div');
  wrap.className = 'step-setting';
  const label = document.createElement('label');
  label.textContent = s.label || s.key;
  wrap.appendChild(label);

  let input;
  if (s.type === 'boolean') {
    input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(step.settings[s.key]);
    input.addEventListener('change', () => { step.settings[s.key] = input.checked; });
  } else if (s.type === 'enum') {
    input = document.createElement('select');
    for (const v of s.values) input.add(new Option(v, v));
    input.value = step.settings[s.key];
    input.addEventListener('change', () => { step.settings[s.key] = input.value; });
  } else if (s.type === 'number') {
    input = document.createElement('input');
    input.type = 'number';
    if (s.min !== undefined) input.min = s.min;
    if (s.max !== undefined) input.max = s.max;
    if (s.step !== undefined) input.step = s.step;
    input.value = step.settings[s.key];
    input.style.width = '80px';
    input.addEventListener('change', () => { step.settings[s.key] = Number(input.value); });
  } else {
    input = document.createElement('input');
    input.type = 'text';
    input.value = step.settings[s.key] || '';
    input.addEventListener('input', () => { step.settings[s.key] = input.value; });
  }
  wrap.appendChild(input);
  return wrap;
}

// ---------------------------------------------------------------------------
// File handling
// ---------------------------------------------------------------------------
function setupFileHandling() {
  $('fileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) readFile(file);
  });
  const panel = document.querySelector('.input-panel');
  ['dragenter', 'dragover'].forEach((ev) =>
    panel.addEventListener(ev, (e) => { e.preventDefault(); panel.classList.add('dragover'); }),
  );
  ['dragleave', 'drop'].forEach((ev) =>
    panel.addEventListener(ev, (e) => { e.preventDefault(); panel.classList.remove('dragover'); }),
  );
  panel.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files[0];
    if (file) readFile(file);
  });
}

let loadedFileName = 'obfuscated.lua';
function readFile(file) {
  loadedFileName = file.name.replace(/\.(lua|luau|txt)$/i, '') + '.obfuscated.lua';
  const reader = new FileReader();
  reader.onload = () => { $('code').value = reader.result; };
  reader.readAsText(file);
}

// ---------------------------------------------------------------------------
// Obfuscate
// ---------------------------------------------------------------------------
async function obfuscate() {
  const code = $('code').value;
  if (!code.trim()) return toast('Provide some Lua source first.', true);

  const btn = $('obfuscateBtn');
  btn.disabled = true;
  btn.textContent = 'Obfuscating...';

  const payload = {
    code,
    luaVersion: $('luaVersion').value,
    seed: Number($('seed').value) || 0,
    steps: pipeline.filter((s) => s.enabled).map((s) => ({ Name: s.name, Settings: s.settings })),
    benchmark: $('benchmark').checked,
    benchmarkIterations: Number($('benchIters').value) || 20,
  };

  try {
    const res = await fetch('/api/obfuscate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) {
      $('log').textContent = data.log || data.error || 'Unknown error';
      return toast(data.error || 'Obfuscation failed', true);
    }
    $('output').value = data.output;
    $('log').textContent = data.log || '';
    $('copyBtn').disabled = false;
    $('downloadBtn').disabled = false;
    renderStats(data.stats, data.benchmark);
    toast('Done.');
  } catch (e) {
    toast('Request failed: ' + e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Obfuscate';
  }
}

function renderStats(stats, bench) {
  const ratio = ((stats.outputBytes / stats.inputBytes) * 100).toFixed(0);
  const parts = [
    `in <b>${fmtBytes(stats.inputBytes)}</b>`,
    `out <b>${fmtBytes(stats.outputBytes)}</b>`,
    `size <b>${ratio}%</b>`,
    `time <b>${stats.obfuscateMs} ms</b>`,
  ];
  if (bench) {
    const o = bench.original, b = bench.obfuscated;
    if (o.error || b.error) {
      parts.push(`<b>bench error</b>`);
    } else {
      const slow = (b.perRunMs / o.perRunMs).toFixed(2);
      parts.push(`orig <b>${o.perRunMs.toFixed(2)} ms/run</b>`);
      parts.push(`obf <b>${b.perRunMs.toFixed(2)} ms/run</b>`);
      parts.push(`slowdown <b>${slow}x</b>`);
    }
  }
  $('stats').innerHTML = parts.join(' · ');
}

function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

function copyOutput() {
  navigator.clipboard.writeText($('output').value).then(() => toast('Copied.'));
}

function downloadOutput() {
  const blob = new Blob([$('output').value], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = loadedFileName;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------------------------------------------------------------------------
let toastTimer;
function toast(msg, isErr) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 2500);
}

init();
