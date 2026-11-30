import {
	getEffectiveConfig,
	patchSettingsSectionWithBackup,
	SETTINGS_PATH,
	type PatchBackupResult,
} from "@pi-atelier/shared-utils";

// type alias 而非 interface：patchSettingsSectionWithBackup 泛型约束 T extends Record<string, unknown>，interface 无隐式 index signature 不满足约束
export type InjectionConfig = {
	/** 记忆注入开关（默认 true = before_agent_start 拼记忆段；false = 本次 run 不改写提示词） */
	enabled: boolean;
}

const DEFAULTS: InjectionConfig = { enabled: true };

/** 热读：每 run 现读，跨会话下一 run 生效（写入层为全局 settings，读取层 defaults → 全局 → 项目三层合并） */
export function loadInjectionConfig(cwd: string): InjectionConfig {
	try {
		const r = getEffectiveConfig("memoryInjection", { ...DEFAULTS }, cwd) as { config?: Partial<InjectionConfig> };
		const { config } = r;
		// fail-open：白名单只过滤 key 不校验值类型，手写非 boolean 值在此归一回落默认
		if (typeof config?.enabled !== "boolean") return { ...DEFAULTS };
		return { ...DEFAULTS, enabled: config.enabled };
	} catch {
		// fail-open：sources 追踪段对非法 JSON 无容错，settings.json 损坏时维持默认行为（继续注入）
		return { ...DEFAULTS };
	}
}

/** 写入走带备份的安全写入（显式传全局路径，不依赖缺省行为）；errors 非空 = 校验失败未写盘，config 为 {...DEFAULTS, ...当前存储值} */
export function setInjectionConfig(patch: Partial<InjectionConfig>): PatchBackupResult<InjectionConfig> {
	return patchSettingsSectionWithBackup("memoryInjection", patch, DEFAULTS, { settingsPath: SETTINGS_PATH });
}

export { DEFAULTS };
