// Metadata describing the obfuscation steps and presets exposed by the UI.
//
// The `name` of each step must match the registry key in
// src/prometheus/steps.lua (that is the value Prometheus expects in a config's
// `Steps[i].Name`), NOT the human-facing `Step.Name` display field.

const STEPS = [
  {
    name: 'OpaquePredicates',
    label: 'Opaque Predicates',
    group: 'Control flow',
    description:
      'Injects opaque predicates + arithmetic dispatch junk to harden control flow (extended step, prompt 3c).',
    settings: [
      { key: 'Count', type: 'number', default: 3, min: 1, max: 32, label: 'Predicate blocks' },
    ],
  },
  {
    name: 'EncryptStrings',
    label: 'Encrypt Strings',
    group: 'Strings & constants',
    description:
      'Encrypts every string literal; decrypted lazily at runtime with a per-seed cache (prompt 3e). Stack it twice for layered encryption (prompt 3b).',
    settings: [],
  },
  {
    name: 'SplitStrings',
    label: 'Split Strings',
    group: 'Strings & constants',
    description: 'Splits string literals into concatenated chunks.',
    settings: [
      { key: 'Threshold', type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Threshold' },
      { key: 'MinLength', type: 'number', default: 10, min: 1, max: 1000, label: 'Min length' },
      { key: 'MaxLength', type: 'number', default: 30, min: 1, max: 1000, label: 'Max length' },
      {
        key: 'ConcatenationType',
        type: 'enum',
        values: ['strcat', 'table', 'custom'],
        default: 'strcat',
        label: 'Concatenation',
      },
    ],
  },
  {
    name: 'ConstantArray',
    label: 'Constant Array',
    group: 'Strings & constants',
    description: 'Moves constants into a shuffled / rotated pool with optional wrapper functions (prompt 3b).',
    settings: [
      { key: 'Threshold', type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Threshold' },
      { key: 'StringsOnly', type: 'boolean', default: false, label: 'Strings only' },
      { key: 'Shuffle', type: 'boolean', default: true, label: 'Shuffle' },
      { key: 'Rotate', type: 'boolean', default: true, label: 'Rotate' },
      { key: 'LocalWrapperCount', type: 'number', default: 0, min: 0, max: 512, label: 'Local wrapper count' },
      { key: 'LocalWrapperThreshold', type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Local wrapper threshold' },
      { key: 'MaxWrapperOffset', type: 'number', default: 65535, min: 0, max: 2 ** 24, label: 'Max wrapper offset' },
    ],
  },
  {
    name: 'NumbersToExpressions',
    label: 'Numbers To Expressions',
    group: 'Strings & constants',
    description: 'Replaces number literals with equivalent arithmetic expressions.',
    settings: [
      { key: 'Treshold', type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Threshold' },
    ],
  },
  {
    name: 'Vmify',
    label: 'Vmify (custom VM)',
    group: 'Virtualization',
    description:
      'Compiles the script to a fully custom bytecode VM. Block/dispatch ids are randomized per build (prompt 3a). Stack twice for nested VMs.',
    settings: [],
  },
  {
    name: 'ProxifyLocals',
    label: 'Proxify Locals',
    group: 'Virtualization',
    description: 'Wraps local variables in metatable-backed proxy objects.',
    settings: [],
  },
  {
    name: 'AntiTamper',
    label: 'Anti Tamper',
    group: 'Anti-analysis',
    description: 'Breaks the script if the bytecode/chunk is modified. Most effective together with Vmify.',
    settings: [
      { key: 'UseDebug', type: 'boolean', default: false, label: 'Use debug library' },
    ],
  },
  {
    name: 'AntiDebug',
    label: 'Anti Debug / Anti Hook',
    group: 'Anti-analysis',
    description:
      'Runtime guard that detects an attached debugger / hooked runtime and reacts (extended step, prompt 3d). No-op on a clean interpreter.',
    settings: [
      { key: 'Mode', type: 'enum', values: ['error', 'loop', 'silent'], default: 'error', label: 'Reaction mode' },
      { key: 'DetectHooks', type: 'boolean', default: true, label: 'Detect core-function hooks' },
      { key: 'DetectExploitEnv', type: 'boolean', default: false, label: 'Detect FiveM/Roblox interceptors' },
    ],
  },
  {
    name: 'Watermark',
    label: 'Watermark / Fingerprint',
    group: 'Watermark',
    description: 'Embeds a hidden watermark (e.g. a user id) into the script for leak tracing (prompt 3f).',
    settings: [
      { key: 'Content', type: 'string', default: '', label: 'Watermark content' },
      { key: 'CustomVariable', type: 'string', default: '_WATERMARK', label: 'Watermark variable' },
    ],
  },
  {
    name: 'WrapInFunction',
    label: 'Wrap In Function',
    group: 'Packaging',
    description: 'Wraps the whole script in an immediately-invoked function.',
    settings: [
      { key: 'Iterations', type: 'number', default: 1, min: 1, max: 100, label: 'Iterations' },
    ],
  },
  {
    name: 'AddVararg',
    label: 'Add Vararg',
    group: 'Packaging',
    description: 'Adds vararg (...) to function definitions.',
    settings: [],
  },
];

// Ordered step lists for each preset (mirrors src/presets.lua so the UI can
// pre-fill the custom builder when a preset is chosen).
const PRESETS = {
  Minify: [],
  Weak: ['Vmify', 'ConstantArray', 'WrapInFunction'],
  Medium: ['EncryptStrings', 'AntiTamper', 'Vmify', 'ConstantArray', 'NumbersToExpressions', 'WrapInFunction'],
  Strong: [
    'Vmify',
    'EncryptStrings',
    'AntiTamper',
    'Vmify',
    'ConstantArray',
    'NumbersToExpressions',
    'WrapInFunction',
  ],
  Maximum: [
    'OpaquePredicates',
    'EncryptStrings',
    'Vmify',
    'AntiTamper',
    'AntiDebug',
    'EncryptStrings',
    'Vmify',
    'ConstantArray',
    'NumbersToExpressions',
    'WrapInFunction',
  ],
};

module.exports = { STEPS, PRESETS };
