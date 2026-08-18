// Round-trip correctness test: obfuscate a sample script with every preset and
// with each extended step, then assert the obfuscated program produces exactly
// the same stdout as the original.
//
// Zero-dependency: run with `node test/roundtrip.test.js` (or `npm test`).

const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');
const { spawnSync, execFileSync } = require('child_process');

const PROMETHEUS_DIR = path.resolve(__dirname, '..', '..');
const CLI = path.join(PROMETHEUS_DIR, 'cli.lua');

function detectLua() {
  if (process.env.LUA_BIN) return process.env.LUA_BIN;
  for (const bin of ['lua5.1', 'luajit', 'lua']) {
    try {
      execFileSync(bin, ['-v'], { stdio: 'ignore' });
      return bin;
    } catch (_) {}
  }
  return null;
}
const LUA_BIN = detectLua();

const SAMPLE = `
local function fib(n)
  if n < 2 then return n end
  return fib(n - 1) + fib(n - 2)
end

local t = { "alpha", "beta", "gamma" }
local acc = 0
for i = 1, #t do
  print(t[i], fib(i + 3))
  acc = acc + i
end
print("sum", acc, string.upper("done"))
`;

function runLua(file) {
  const r = spawnSync(LUA_BIN, [file], { encoding: 'utf8', timeout: 60000, cwd: PROMETHEUS_DIR });
  if (r.status !== 0) throw new Error(`lua exited ${r.status}: ${r.stderr}`);
  return r.stdout;
}

function obfuscate(source, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-test-'));
  const inFile = path.join(dir, 'in.lua');
  const outFile = path.join(dir, 'out.lua');
  fs.writeFileSync(inFile, source);
  const r = spawnSync(LUA_BIN, [CLI, ...args, '--nocolors', inFile, '--out', outFile], {
    encoding: 'utf8',
    cwd: PROMETHEUS_DIR,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120000,
  });
  assert.strictEqual(r.status, 0, `CLI failed (${args.join(' ')}):\n${r.stderr}`);
  const out = fs.readFileSync(outFile, 'utf8');
  const stdout = runLua(outFile);
  fs.rmSync(dir, { recursive: true, force: true });
  return stdout;
}

function writeConfig(steps) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-cfg-'));
  const cfg = path.join(dir, 'config.lua');
  fs.writeFileSync(cfg, `return { LuaVersion="Lua51", Steps=${steps} }\n`);
  return cfg;
}

function main() {
  if (!LUA_BIN) {
    console.error('SKIP: no Lua interpreter found (install lua5.1 / luajit or set LUA_BIN).');
    process.exit(0);
  }

  const expected = (() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-ref-'));
    const f = path.join(dir, 'ref.lua');
    fs.writeFileSync(f, SAMPLE);
    const out = runLua(f);
    fs.rmSync(dir, { recursive: true, force: true });
    return out;
  })();

  let passed = 0;
  const cases = [];

  for (const preset of ['Minify', 'Weak', 'Medium', 'Strong', 'Maximum']) {
    cases.push([`preset ${preset}`, ['--preset', preset]]);
  }
  cases.push(['step AntiDebug', ['--config', writeConfig('{ { Name="AntiDebug", Settings={ Mode="error" } }, { Name="Vmify", Settings={} } }')]]);
  cases.push(['step OpaquePredicates', ['--config', writeConfig('{ { Name="OpaquePredicates", Settings={ Count=6 } } }')]]);
  cases.push(['step Watermark', ['--config', writeConfig('{ { Name="Watermark", Settings={ Content="uid=TEST-1" } }, { Name="Vmify", Settings={} } }')]]);

  for (const [name, args] of cases) {
    const got = obfuscate(SAMPLE, args);
    assert.strictEqual(got, expected, `Output mismatch for ${name}`);
    console.log(`  ok  ${name}`);
    passed++;
  }

  console.log(`\n${passed}/${cases.length} obfuscation round-trips preserved program behaviour.`);
}

main();
