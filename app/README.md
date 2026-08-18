# Prometheus Local Obfuscator Web App

A **local** (localhost-only) web UI for obfuscating Lua / LuaU scripts, built on
top of the open-source [Prometheus](https://github.com/prometheus-lua/Prometheus)
obfuscator. Nothing is uploaded anywhere — the backend shells out to
Prometheus' `cli.lua` on your own machine and deletes temp files after each run.

> Based on Prometheus by Elias Oelschner, https://github.com/prometheus-lua/Prometheus

---

## Architecture

```
app/
  server.js          Express backend: generates a Lua config and calls cli.lua
  steps.js           Metadata for every pipeline step + preset (drives the UI)
  public/            Zero-build vanilla frontend (index.html, app.js, styles.css)
  test/roundtrip.test.js   Correctness test (obfuscated output == original behaviour)
```

- **Backend** (`Node.js` + `Express`) runs on `localhost:3000`. For each request
  it serializes the chosen pipeline into a Prometheus config file and invokes:

  ```
  lua5.1 <repo>/cli.lua --config <tmp.config.lua> --nocolors <input.lua> --out <output.lua>
  ```

- **Frontend** — paste or drag-drop a `.lua` file, pick a preset or build a
  custom pipeline (toggle / reorder / configure each step), obfuscate, view
  stats + log, copy or download the result.

## Requirements

- **Node.js** 18+
- A **Lua 5.1** interpreter (`lua5.1`) or **LuaJIT** on your `PATH`.
  - Ubuntu/Debian: `sudo apt-get install -y lua5.1`
  - Override with `LUA_BIN=/path/to/lua`.

## Run

```bash
cd app
npm install
npm run dev          # -> http://localhost:3000
```

Environment variables:

| var              | default                | meaning                                  |
| ---------------- | ---------------------- | ---------------------------------------- |
| `PORT`           | `3000`                 | HTTP port                                |
| `LUA_BIN`        | auto (`lua5.1`/`luajit`/`lua`) | Lua interpreter to use          |
| `PROMETHEUS_DIR` | repo root (`..`)       | Prometheus checkout containing `cli.lua` |

## Test

```bash
cd app
npm test
```

Obfuscates a sample script with every preset and every extended step, then
asserts the obfuscated program prints exactly the same output as the original.

---

## Presets

| Preset    | Protection | Notes                                                        |
| --------- | ---------- | ------------------------------------------------------------ |
| `Minify`  | none       | whitespace/rename only                                       |
| `Weak`    | low        | single VM pass + constant array                              |
| `Medium`  | moderate   | string encryption + anti-tamper + VM + constant array        |
| `Strong`  | high       | nested VM + encryption + anti-tamper                         |
| `Maximum` | highest    | opaque predicates + **double** VM + **double** string encryption + anti-tamper + anti-debug + constant array (extended) |

## Pipeline steps

Steps registered in `src/prometheus/steps.lua`. Order matters — the pipeline
runs top → bottom.

**Original Prometheus steps:** `Vmify`, `ConstantArray`, `EncryptStrings`,
`SplitStrings`, `NumbersToExpressions`, `ProxifyLocals`, `AntiTamper`,
`WrapInFunction`, `AddVararg`.

**Steps added / exposed by this project:**

| Step               | Prompt | What it does |
| ------------------ | ------ | ------------ |
| `OpaquePredicates` | 3c     | Injects opaque predicates (always-true/false arithmetic identities) guarding junk computations, to resist static pattern-matching. Semantics-preserving. |
| `AntiDebug`        | 3d     | Runtime guard that detects an attached debugger (installed `debug` hook) and hooked core functions; optional FiveM/Roblox interceptor detection (`hookfunction`, `getrawmetatable`). Reacts with `error` / infinite `loop` / `silent` corruption. **No-op on a clean interpreter.** |
| `Watermark`        | 3f     | Embeds a hidden watermark string (e.g. a user id) for leak tracing. Present in Prometheus but was previously unregistered; now selectable. |

## How the prompt's security upgrades map to this build

- **3a — Randomized VM instruction set per build:** Prometheus' `Vmify` already
  emits a *fully custom* bytecode VM whose block/dispatch ids are randomized
  every build (`src/prometheus/compiler/block.lua`), seeded from a secure RNG
  when `Seed = 0`. Stacking `Vmify` twice (as `Strong`/`Maximum` do) nests VMs.
- **3b — Multi-layer constant/string encryption:** achieved by stacking
  `EncryptStrings` (per-seed stream cipher) with `ConstantArray`
  (shuffled/rotated pool + wrapper functions). `Maximum` applies two encryption
  passes so cracking one layer is not enough.
- **3c — Advanced control flow:** `OpaquePredicates` (new). The VM dispatcher
  itself is already non-linear (block-id keyed).
- **3d — Anti-tamper & anti-debug:** existing `AntiTamper` + new `AntiDebug`.
- **3e — String obfuscation with lazy chunk decode + cache:** `EncryptStrings`
  decrypts each string on first use and caches it per seed
  (`realStrings[seed]`), so nothing is stored as plaintext and decryption is not
  repeated.
- **3f — Watermarking/fingerprinting:** `Watermark` (now registered).

### Honest limitations vs. commercial VM obfuscators (e.g. Luraph)

Prometheus is a **source-to-source / AST** obfuscator: the output is still Lua
*text* that is re-compiled by the target Lua runtime. Commercial tools like
Luraph ship a hand-written binary bytecode VM with a randomized opcode table and
encrypted operands at the bytecode level. The upgrades here meaningfully raise
the bar (per-build randomization, layered encryption, nested VMs, anti-debug,
watermarking) **within the AST architecture**, but they do not reach 1:1 parity
with a closed-source binary-bytecode VM. For most game-addon / FiveM / internal
IP-protection use cases this is more than sufficient; if you need bytecode-level
protection you would need a different engine.

---

## Adding a new module

1. Create `src/prometheus/steps/YourStep.lua`:

   ```lua
   local Step = require("prometheus.step")
   local YourStep = Step:extend()
   YourStep.Name = "Your Step"
   YourStep.Description = "..."
   YourStep.SettingsDescriptor = {
     Foo = { type = "number", default = 1, min = 0, max = 10 },
   }
   function YourStep:init(settings) end
   function YourStep:apply(ast, pipeline)
     -- transform ast (see AntiTamper.lua / EncryptStrings.lua for the pattern
     -- of parsing a Lua snippet and inserting it into the chunk)
     return ast
   end
   return YourStep
   ```

2. Register it in `src/prometheus/steps.lua`.
3. Add its metadata to `app/steps.js` so it shows up in the UI.
4. Add a case to `app/test/roundtrip.test.js`.

**Correctness rule:** an obfuscation step must not change observable program
behaviour. Prologue-injection steps (like `AntiDebug`, `OpaquePredicates`) use a
bare `do ... end` block — never a top-level `return`, which would exit the whole
chunk.
