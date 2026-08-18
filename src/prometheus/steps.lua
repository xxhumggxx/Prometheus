-- This Script is Part of the Prometheus Obfuscator by levno-710
--
-- steps.lua
--
-- This Script provides a collection of obfuscation steps.

return {
	WrapInFunction = require("prometheus.steps.WrapInFunction"),
	SplitStrings = require("prometheus.steps.SplitStrings"),
	Vmify = require("prometheus.steps.Vmify"),
	ConstantArray = require("prometheus.steps.ConstantArray"),
	ProxifyLocals = require("prometheus.steps.ProxifyLocals"),
	AntiTamper = require("prometheus.steps.AntiTamper"),
	EncryptStrings = require("prometheus.steps.EncryptStrings"),
	NumbersToExpressions = require("prometheus.steps.NumbersToExpressions"),
	AddVararg = require("prometheus.steps.AddVararg"),
	WatermarkCheck = require("prometheus.steps.WatermarkCheck"),
	-- Watermarking / fingerprinting (prompt 3f). Present in the source tree but
	-- previously unregistered, so it was not selectable from configs.
	Watermark = require("prometheus.steps.Watermark"),
	-- Extended steps added on top of Prometheus:
	AntiDebug = require("prometheus.steps.AntiDebug"),           -- prompt 3d
	OpaquePredicates = require("prometheus.steps.OpaquePredicates"), -- prompt 3c
}