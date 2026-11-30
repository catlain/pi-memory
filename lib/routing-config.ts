import {
	getEffectiveConfig,
	patchSettingsSectionWithBackup,
	SETTINGS_PATH,
	type PatchBackupResult,
} from "@pi-atelier/shared-utils";

// type alias 而非 interface：patchSettingsSectionWithBackup 泛型约束 T extends Record<string, unknown>，interface 无隐式 index signature 不满足约束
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
	const r = getEffectiveConfig("memoryRouting", { ...DEFAULTS }, cwd) as { config?: Partial<RoutingConfig> };
	return { ...DEFAULTS, ...(r.config ?? {}) };
}

export function setRoutingConfig(patch: Partial<RoutingConfig>): PatchBackupResult<RoutingConfig> {
	return patchSettingsSectionWithBackup<RoutingConfig>("memoryRouting", patch, { ...DEFAULTS }, { settingsPath: SETTINGS_PATH });
}

export { DEFAULTS };
