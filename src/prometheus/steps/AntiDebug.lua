-- This Script is Part of the Prometheus Obfuscator by levno-710
--
-- AntiDebug.lua
--
-- Extended obfuscation step (added on top of Prometheus).
-- Injects a runtime guard at the start of the chunk that detects an active
-- debugger / hooked runtime and reacts silently. On a clean, untampered
-- interpreter the guard is a no-op, so program semantics are preserved.
--
-- Covers prompt section 3d (anti-debug / anti-hook):
--   * detects an installed debug hook (debug.sethook interception)
--   * detects hooks on frequently-intercepted core functions
--   * optional environment detection for FiveM / Roblox style interceptors
--     (hookfunction / getrawmetatable presence)
--   * reacts with either a silent semantic corruption, a hard error, or an
--     infinite loop, chosen per-build.

local Step = require("prometheus.step")
local Parser = require("prometheus.parser")
local Enums = require("prometheus.enums")
local RandomStrings = require("prometheus.randomStrings")
local logger = require("logger")

local AntiDebug = Step:extend()
AntiDebug.Description =
	"Injects a runtime anti-debug / anti-hook guard that reacts when the script is run under a debugger or a hooked runtime."
AntiDebug.Name = "Anti Debug"

AntiDebug.SettingsDescriptor = {
	Mode = {
		name = "Mode",
		description = "How the script reacts when tampering is detected.",
		type = "enum",
		values = { "error", "loop", "silent" },
		default = "error",
	},
	DetectHooks = {
		name = "Detect Hooks",
		description = "Detect hooks on core functions (pcall, string.char, ...).",
		type = "boolean",
		default = true,
	},
	DetectExploitEnv = {
		name = "Detect Exploit Env",
		description = "Detect FiveM / Roblox style interceptor globals (hookfunction, getrawmetatable, ...).",
		type = "boolean",
		default = false,
	},
}

function AntiDebug:init(_) end

function AntiDebug:apply(ast, pipeline)
	if pipeline.PrettyPrint then
		logger:warn(string.format('"%s" cannot be used with PrettyPrint, ignoring "%s"', self.Name, self.Name))
		return ast
	end

	local token = RandomStrings.randomString()

	-- The reaction that fires when tampering is detected.
	local react
	if self.Mode == "loop" then
		react = "while true do end"
	elseif self.Mode == "silent" then
		-- Silent: quietly poison a runtime global so downstream logic misbehaves
		-- without throwing an obvious error. Only ever runs when tampering is
		-- actually detected, so a clean run is unaffected.
		react = "local _p = tostring; tostring = function() return _p(nil) end"
	else
		react = string.format("error(%q)", token)
	end

	local parts = {}
	local function add(fmt, ...)
		table.insert(parts, string.format(fmt, ...))
	end

	add("do")
	add("  local dbg = debug")
	add("  local tampered = false")

	-- 1) An installed line/call hook means a debugger is attached.
	add("  if dbg and type(dbg.gethook) == 'function' then")
	add("    local ok, hook = pcall(dbg.gethook)")
	add("    if ok and hook ~= nil then tampered = true end")
	add("  end")

	-- 2) Core functions that must be native C functions. If they have been
	--    replaced with Lua wrappers (a hook), getinfo(...).what stops being 'C'.
	if self.DetectHooks then
		add("  if dbg and type(dbg.getinfo) == 'function' then")
		add("    local core = { pcall, string.char, string.sub, table.concat }")
		add("    for i = 1, #core do")
		add("      local ok, info = pcall(dbg.getinfo, core[i])")
		add("      if ok and info and info.what ~= 'C' then tampered = true end")
		add("    end")
		add("  end")
	end

	-- 3) Exploit-environment interceptors (opt-in; these globals do not exist
	--    in a normal Lua 5.1 / LuaJIT runtime).
	if self.DetectExploitEnv then
		add("  local g = _G or _ENV")
		add("  if g then")
		add("    if type(rawget(g, 'hookfunction')) == 'function' then tampered = true end")
		add("    if type(rawget(g, 'getrawmetatable')) == 'function' then tampered = true end")
		add("    if type(rawget(g, 'debug.getregistry')) == 'function' then tampered = true end")
		add("  end")
	end

	add("  if tampered then %s end", react)
	add("end")

	local code = table.concat(parts, "\n")
	local parsed = Parser:new({ LuaVersion = Enums.LuaVersion.Lua51 }):parse(code)
	local doStat = parsed.body.statements[1]
	doStat.body.scope:setParent(ast.body.scope)
	table.insert(ast.body.statements, 1, doStat)

	return ast
end

return AntiDebug
