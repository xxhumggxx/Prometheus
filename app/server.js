// Local web app that wraps the Prometheus Lua obfuscator CLI (cli.lua).
//
// Everything runs on localhost; nothing is uploaded anywhere. Temp files are
// removed after each request.
//
// Based on Prometheus by Elias Oelschner, https://github.com/prometheus-lua/Prometheus

const express = require('express');
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');

const { STEPS, PRESETS } = require('./steps');

const PORT = Number(process.env.PORT) || 3000;
// The Prometheus checkout that contains cli.lua (this app lives inside it).
const PROMETHEUS_DIR = process.env.PROMETHEUS_DIR || path.resolve(__dirname, '..');
const CLI = path.join(PROMETHEUS_DIR, 'cli.lua');

// ---------------------------------------------------------------------------
// Lua interpreter discovery
// ---------------------------------------------------------------------------
function detectLua() {
  if (process.env.LUA_BIN) return process.env.LUA_BIN;
  for (const bin of ['lua5.1', 'luajit', 'lua']) {
    try {
      execFileSync(bin, ['-v'], { stdio: 'ignore' });
      return bin;
    } catch (_) {
      /* try next */
    }
  }
  return null;
}
const LUA_BIN = detectLua();

// ---------------------------------------------------------------------------
// Serialize a JS config object into a Lua config file (`return { ... }`).
// ---------------------------------------------------------------------------
function luaValue(v) {
  if (v === null || v === undefined) return 'nil';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'string') {
    // Long-bracket string avoids any escaping pitfalls.
    return '[==[' + v + ']==]';
  }
  if (Array.isArray(v)) {
    return '{ ' + v.map(luaValue).join(', ') + ' }';
  }
  if (typeof v === 'object') {
    const parts = [];
    for (const [k, val] of Object.entries(v)) {
      if (val === undefined) continue;
      parts.push(`[ [==[${k}]==] ] = ${luaValue(val)}`);
    }
    return '{ ' + parts.join(', ') + ' }';
  }
  return 'nil';
}

function buildConfigLua(config) {
  return 'return ' + luaValue(config) + '\n';
}

// Coerce/validate a step coming from the client against its metadata so we
// never forward arbitrary keys/values into the config.
const STEP_BY_NAME = Object.fromEntries(STEPS.map((s) => [s.name, s]));

function sanitizeStep(step) {
  const def = STEP_BY_NAME[step && step.Name];
  if (!def) throw new Error(`Unknown step: ${step && step.Name}`);
  const settings = {};
  const provided = (step && step.Settings) || {};
  for (const s of def.settings) {
    let val = provided[s.key];
    if (val === undefined || val === null || val === '') continue;
    if (s.type === 'number') {
      val = Number(val);
      if (!Number.isFinite(val)) continue;
      if (s.min !== undefined && val < s.min) val = s.min;
      if (s.max !== undefined && val > s.max) val = s.max;
    } else if (s.type === 'boolean') {
      val = Boolean(val);
    } else if (s.type === 'enum') {
      if (!s.values.includes(val)) continue;
    } else {
      val = String(val);
    }
    settings[s.key] = val;
  }
  return { Name: def.name, Settings: settings };
}

// ---------------------------------------------------------------------------
// Run the Prometheus CLI on a temp input file, return output + logs.
// ---------------------------------------------------------------------------
function runObfuscation(source, config) {
  const id = crypto.randomBytes(8).toString('hex');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-'));
  const inFile = path.join(tmpDir, `${id}.lua`);
  const outFile = path.join(tmpDir, `${id}.obfuscated.lua`);
  const cfgFile = path.join(tmpDir, `${id}.config.lua`);

  fs.writeFileSync(inFile, source, 'utf8');
  fs.writeFileSync(cfgFile, buildConfigLua(config), 'utf8');

  const started = Date.now();
  const res = spawnSync(
    LUA_BIN,
    [CLI, '--config', cfgFile, '--nocolors', inFile, '--out', outFile],
    { cwd: PROMETHEUS_DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000 },
  );
  const elapsedMs = Date.now() - started;

  let output = null;
  if (fs.existsSync(outFile)) output = fs.readFileSync(outFile, 'utf8');

  // Best-effort cleanup of all temp artifacts.
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (_) {
    /* ignore */
  }

  return {
    ok: res.status === 0 && output !== null,
    status: res.status,
    output,
    log: (res.stderr || '') + (res.stdout || ''),
    elapsedMs,
  };
}

// Optional local benchmark: run the original vs obfuscated script N times and
// measure wall-clock. Executes user code locally (opt-in from the UI).
function benchmark(source, obfuscated, iterations) {
  const n = Math.max(1, Math.min(1000, Number(iterations) || 0));
  function timeRun(code) {
    const tmp = path.join(os.tmpdir(), `prom-bench-${crypto.randomBytes(6).toString('hex')}.lua`);
    fs.writeFileSync(tmp, code, 'utf8');
    try {
      const start = process.hrtime.bigint();
      for (let i = 0; i < n; i++) {
        const r = spawnSync(LUA_BIN, [tmp], { encoding: 'utf8', timeout: 60000 });
        if (r.status !== 0) return { error: (r.stderr || '').slice(0, 500) };
      }
      const end = process.hrtime.bigint();
      return { totalMs: Number(end - start) / 1e6, perRunMs: Number(end - start) / 1e6 / n };
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch (_) {
        /* ignore */
      }
    }
  }
  return { iterations: n, original: timeRun(source), obfuscated: timeRun(obfuscated) };
}

// ---------------------------------------------------------------------------
// HTTP API
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json({ limit: '16mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/meta', (_req, res) => {
  res.json({
    steps: STEPS,
    presets: PRESETS,
    luaBin: LUA_BIN,
    luaAvailable: Boolean(LUA_BIN),
    cliPath: CLI,
  });
});

app.post('/api/obfuscate', (req, res) => {
  if (!LUA_BIN) {
    return res.status(500).json({ ok: false, error: 'No Lua interpreter (lua5.1 / luajit / lua) found on PATH.' });
  }
  const body = req.body || {};
  const source = typeof body.code === 'string' ? body.code : '';
  if (!source.trim()) {
    return res.status(400).json({ ok: false, error: 'No Lua source provided.' });
  }

  let stepsArr;
  try {
    if (body.preset && PRESETS[body.preset] && !Array.isArray(body.steps)) {
      // Preset chosen without an explicit custom step list -> pass preset name
      // straight to a config that reuses the built-in preset steps.
      stepsArr = PRESETS[body.preset].map((name) => sanitizeStep({ Name: name, Settings: {} }));
    } else {
      stepsArr = (Array.isArray(body.steps) ? body.steps : []).map(sanitizeStep);
    }
  } catch (e) {
    return res.status(400).json({ ok: false, error: String(e.message || e) });
  }

  const config = {
    LuaVersion: body.luaVersion === 'LuaU' ? 'LuaU' : 'Lua51',
    PrettyPrint: Boolean(body.prettyPrint),
    Seed: Number.isFinite(Number(body.seed)) ? Number(body.seed) : 0,
    VarNamePrefix: typeof body.varNamePrefix === 'string' ? body.varNamePrefix : '',
    NameGenerator: typeof body.nameGenerator === 'string' ? body.nameGenerator : 'MangledShuffled',
    Steps: stepsArr,
  };

  const result = runObfuscation(source, config);
  if (!result.ok) {
    return res.status(422).json({ ok: false, error: 'Obfuscation failed.', log: result.log });
  }

  const response = {
    ok: true,
    output: result.output,
    log: result.log,
    stats: {
      inputBytes: Buffer.byteLength(source, 'utf8'),
      outputBytes: Buffer.byteLength(result.output, 'utf8'),
      obfuscateMs: result.elapsedMs,
      steps: stepsArr.map((s) => s.Name),
    },
  };

  if (body.benchmark) {
    response.benchmark = benchmark(source, result.output, body.benchmarkIterations);
  }

  res.json(response);
});

app.listen(PORT, () => {
  console.log(`Prometheus local web app running at http://localhost:${PORT}`);
  if (!LUA_BIN) {
    console.warn('WARNING: no Lua interpreter found. Install lua5.1 or luajit, or set LUA_BIN.');
  } else {
    console.log(`Using Lua interpreter: ${LUA_BIN}`);
    console.log(`Prometheus CLI: ${CLI}`);
  }
});
