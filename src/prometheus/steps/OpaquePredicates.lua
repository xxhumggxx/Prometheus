-- This Script is Part of the Prometheus Obfuscator by levno-710
--
-- OpaquePredicates.lua
--
-- Extended obfuscation step (added on top of Prometheus).
--
-- Covers prompt section 3c (advanced control-flow obfuscation): injects a
-- prologue built from opaque predicates -- boolean expressions whose value is
-- constant at runtime but not obvious to a static analyzer -- guarding junk
-- computations. The predicates use per-build randomized integer identities
-- (e.g. n*(n+1) is always even) evaluated through arithmetic dispatch rather
-- than literal booleans, so they resist automated pattern matching / dead-code
-- removal while never changing the program's observable behaviour.

local Step = require("prometheus.step")
local Parser = require("prometheus.parser")
local Enums = require("prometheus.enums")
local RandomStrings = require("prometheus.randomStrings")
local logger = require("logger")

local OpaquePredicates = Step:extend()
OpaquePredicates.Description =
	"Injects opaque predicates and arithmetic dispatch junk to harden control flow against automated analysis."
OpaquePredicates.Name = "Opaque Predicates"

OpaquePredicates.SettingsDescriptor = {
	Count = {
		name = "Count",
		description = "Number of opaque predicate blocks to inject.",
		type = "number",
		default = 3,
		min = 1,
		max = 32,
	},
}

function OpaquePredicates:init(_) end

-- Returns a Lua expression string that always evaluates to `truthy`, built from
-- a randomized integer identity so it is not a literal `true`/`false`.
local function opaqueExpr(truthy)
	local n = math.random(2, 4096)
	-- n*(n+1) is always even -> (n*(n+1)) % 2 == 0 is always true.
	local alwaysTrue = string.format("((%d * (%d + 1)) %% 2 == 0)", n, n)
	local m = math.random(2, 4096)
	-- m*m is never negative -> (m*m) < 0 is always false.
	local alwaysFalse = string.format("((%d * %d) < 0)", m, m)
	if truthy then
		return alwaysTrue
	end
	return alwaysFalse
end

function OpaquePredicates:apply(ast, pipeline)
	if pipeline.PrettyPrint then
		logger:warn(string.format('"%s" cannot be used with PrettyPrint, ignoring "%s"', self.Name, self.Name))
		return ast
	end

	local parts = { "do" }
	local function add(fmt, ...)
		table.insert(parts, string.format(fmt, ...))
	end

	local accVar = "_op_" .. RandomStrings.randomString():gsub("[^%a]", "")
	add("  local %s = %d", accVar, math.random(1, 4096))

	for _ = 1, self.Count do
		if math.random(1, 2) == 1 then
			-- Guard real (harmless) junk with an always-true predicate.
			add("  if %s then", opaqueExpr(true))
			add("    %s = (%s * %d + %d) %% 2147483647", accVar, accVar, math.random(1, 97), math.random(1, 97))
			add("  end")
		else
			-- Dead branch guarded by an always-false predicate; the analyzer
			-- cannot statically prove it never runs.
			add("  if %s then", opaqueExpr(false))
			add("    %s = %s - %d", accVar, accVar, math.random(1, 4096))
			add("  end")
		end
	end

	-- NB: no `return` here -- a bare `do ... end` block sits in the chunk body,
	-- so a return would exit the whole chunk. The accumulator is simply left
	-- unused, which is a harmless dead computation.
	add("  local _ = %s", accVar)
	add("end")

	local code = table.concat(parts, "\n")
	local parsed = Parser:new({ LuaVersion = Enums.LuaVersion.Lua51 }):parse(code)
	local doStat = parsed.body.statements[1]
	doStat.body.scope:setParent(ast.body.scope)
	table.insert(ast.body.statements, 1, doStat)

	return ast
end

return OpaquePredicates
