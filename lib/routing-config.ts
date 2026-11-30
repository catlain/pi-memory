import {
	getEffectiveConfig,
	patchSettingsSectionWithBackup,
	SETTINGS_PATH,
	type PatchBackupResult,
} from "@pi-atelier/shared-utils";

// type alias（历史选择）：shared-utils ≥1.6.1 泛型约束已放宽为 T extends object，interface/type alias 皆可，本处保持 type alias（等价）
export type RoutingConfig = {
	enabled: boolean;
	/** 批量判定字符门槛（默认 5000，重工具流 ≈4-8 回合/判） */
	batchChars: number;
	includeSpecs: boolean;
	/** 显式判定模型（缺省 = judgeModel 顶层/legacy/会话默认三层链） */
	judgeModel: string;
	/** 调试：抓真实事件形态进 fixture（写入 ~/.pi/agent/logs/memory-routing-events.jsonl，抓完关闭） */
	dumpEvents?: boolean;
}

const DEFAULTS: RoutingConfig = { enabled: true, batchChars: 5000, includeSpecs: true, judgeModel: "" };

/** 热读：跨会话立即感知 off/N 变更（写入层为全局 settings） */
export function loadConfig(cwd: string): RoutingConfig {
	try {
		const r = getEffectiveConfig("memoryRouting", { ...DEFAULTS }, cwd) as { config?: Partial<RoutingConfig> };
		return { ...DEFAULTS, ...(r.config ?? {}) };
	} catch {
		// fail-open：sources 追踪段对非法 JSON 无容错，settings.json 损坏时维持默认行为（routing 启用，与 loadInjectionConfig 同款防护）
		return { ...DEFAULTS };
	}
}

export function setRoutingConfig(patch: Partial<RoutingConfig>): PatchBackupResult<RoutingConfig> {
	return patchSettingsSectionWithBackup<RoutingConfig>("memoryRouting", patch, { ...DEFAULTS }, { settingsPath: SETTINGS_PATH });
}

export { DEFAULTS };
