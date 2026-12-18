/**
 * 记忆路由核心（判定编排层）：游标段信号行批 → 两段判定（S1 领域名提取 → S2 词表映射）→ 倒排匹配 → 未读/未提示过滤 → ephemeral:hint + settle-continue。
 * 信号采集见 entry-shaping.ts（条目整形，turn_end 触发链喂入）；判定器配置见 keyword-routing.ts。
 */
import { createJudge, type JudgeInstance } from "@pi-atelier/shared-utils/judge";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { collectMemoryAssets, collectSpecAssets, type KnowledgeAsset } from "./asset-catalog";
import { buildVocabulary, filterByVocabulary, matchAssets, buildHintText, parseKeywords, parseTopics, MAP_SYSTEM_PROMPT, TOPIC_SYSTEM_PROMPT } from "./keyword-routing";
import { createReadTracker } from "./read-tracker";
import { loadConfig, setRoutingConfig, type RoutingConfig } from "./routing-config";
import { PromptedSet } from "./prompted-set";
import { loadRoutingState, purgeStaleStates, saveRoutingState, type RoutingCursor } from "./routing-state";

export { loadConfig, setRoutingConfig };

/** S2 词库匹配解析（未过滤的词库解析层，词表白名单包装见 judgeBatch）：parseKeywords 词库过滤后可能为 null（全部词表外），归一为空数组 */
const parseMap: (raw: string) => string[] = (raw) => parseKeywords(raw) ?? [];

/** S1 领域名提取解析：无可命名领域 → 空集（S2 不调用） */
const parseTopicList: (raw: string) => string[] = (raw) => parseTopics(raw) ?? [];

/** 幂等去重上限：超过则整表清空（防长会话无界增长） */
const JUDGED_CAP = 50;

export class MemoryRouter {
	config: RoutingConfig;
	private judgedBatches = new Set<string>();
	private topicJudge: JudgeInstance<string[]> | null = null;
	private pendingCtx: unknown = null;
	readonly prompted = new PromptedSet();
	/** 待注入计数：agent_before_settle 读到即消费（单次 continue），驱动下一 provider request */
	private pendingHintCount = 0;
	/** 判定游标（design D1）：随 RoutingState 持久化，turn_end handler 判定后推进 */
	private cursor: RoutingCursor | null = null;
	/** R33：session 级持久化绑定（首事件惰性恢复，重启不清零） */
	private sessionId: string | null = null;
	private stateDir: string | null = null;

	readonly readTracker = createReadTracker();

	constructor(private cwd: string, config: RoutingConfig) {
		this.config = { ...config };
	}

	setConfig(cfg: RoutingConfig): void {
		this.config = { ...cfg };
	}

	/** 绑定 session（幂等）：恢复已读/已推状态 + 顺扫过期残留（R33：重启清零修复） */
	bindSession(sid: string, stateDir?: string): void {
		if (this.sessionId === sid && !stateDir) return;
		this.sessionId = sid;
		this.stateDir = stateDir ?? null;
		const st = loadRoutingState(sid, stateDir);
		if (st) {
			this.readTracker.restore(st.readPaths);
			this.prompted.restore(st.prompted);
		}
		this.cursor = st?.cursor ?? null;
		purgeStaleStates();
	}

	/** 持久化当前状态（状态变更点后触发；未绑 sid 时 no-op） */
	persistState(): void {
		if (!this.sessionId) return;
		saveRoutingState(this.sessionId, {
			readPaths: [...this.readTracker.snapshot()],
			prompted: [...this.prompted.snapshot()],
			ts: Date.now(),
			cursor: this.cursor ?? undefined,
		}, this.stateDir ?? undefined);
	}

	/** 边界事件（turn_end）的 ExtensionContext —— judge 调 LLM 的必要通道，首个事件到达时注入 */
	setJudgeContext(ctx: unknown): void {
		this.pendingCtx = ctx;
		if (this.topicJudge) (this.topicJudge as unknown as { setContext(c: unknown): void }).setContext(ctx);
	}

	/** 判定游标写入（turn_end handler 判定后推进，design D4） */
	setCursor(c: RoutingCursor): void {
		this.cursor = c;
	}

	/** 只读可观测点：当前判定游标（turn_end handler 读游标段用；未绑定时 null） */
	get currentCursor(): RoutingCursor | null {
		return this.cursor;
	}

	/** agent_before_settle：消费待注入提醒——补发空消息保队列有货，continue 才合法 */
	consumePendingHint(pi: ExtensionAPI): boolean {
		if (this.pendingHintCount <= 0) return false;
		this.pendingHintCount = 0;
		try {
			pi.sendMessage({ customType: "memory-routing-hint", display: false, content: "" }, { triggerTurn: false });
			return true;
		} catch {
			return false; // 补发失败不 continue（fail-open）
		}
	}

	/** 可观测：已读计数 + 已提示集合数 */
	diagnostics(): { readPaths: number; prompted: number } {
		return { readPaths: this.readTracker.snapshot().length, prompted: this.prompted.size };
	}

	/** 判定入口（design D6）：输入 = 游标段整形行文本（阈值判定在 turn_end handler），判定后由调用方推进游标；opts.endOfTurn 的 settle-continue gate 语义保留 */
	async maybeTrigger(pi: ExtensionAPI, batch: { lines: string[]; chars?: number }, opts?: { endOfTurn?: boolean }): Promise<void> {
		// 配置热读：跨会话立即感知 off/N 变更（写入层为全局 settings）
		this.config = loadConfig(this.cwd);
		if (!this.config.enabled) return;
		if (batch.lines.length === 0) return;
		const chars = batch.chars ?? batch.lines.reduce((n, l) => n + l.length, 0);
		const narrative = batch.lines.join("\n");
		const hash = fnv1aLite(narrative);
		if (this.judgedBatches.has(hash)) return;
		this.judgedBatches.add(hash);
		if (this.judgedBatches.size > JUDGED_CAP) this.judgedBatches.clear();
		try {
			const keywords = await this.judgeBatch(narrative, `batch-${hash}(${chars}字)`);
			if (!keywords || keywords.length === 0) return;

			const assets: KnowledgeAsset[] = collectMemoryAssets(this.cwd);
			if (this.config.includeSpecs) assets.push(...collectSpecAssets(this.cwd));
			const candidates = matchAssets(keywords, assets)
				.filter((a) => !this.readTracker.hasRead(a.entry) && !this.prompted.has(a.entry))
				.slice(0, 3);
			if (candidates.length === 0) return;
			if (!this.config.enabled) return; // emit 前飞行拦截（off 后判定返回时拦截）

			for (const a of candidates) this.prompted.add(a.entry);
			this.persistState();
			pi.events.emit("ephemeral:hint", buildHintText(candidates, keywords, this.cwd));
			// 回合末才 settle-continue；工具循环中间的注入由下一循环请求自然 drain
			if (opts?.endOfTurn !== false) this.pendingHintCount = 1;
		} catch {
			/* fail-open */
		}
	}

	/** 两段判定：S1 提取领域名（无词表、不判断新不新）→ S2 领域名→词表原样词（纯映射，不给批） */
	private async judgeBatch(narrative: string, contextLabel: string): Promise<string[]> {
		const assets: KnowledgeAsset[] = collectMemoryAssets(this.cwd);
		if (this.config.includeSpecs) assets.push(...collectSpecAssets(this.cwd));
		const vocab = buildVocabulary(assets);
		if (vocab.length === 0) return [];
		// S2 解析器 = parseMap 的词表感知包装（白名单过滤 + 归一），闭包捕获本批词表；map judge 随批构建，S1 topic judge 保持既有缓存复用
		const { topic, map } = this.ensureJudges((raw) => parseMap(filterByVocabulary(raw, vocab)));
		const judgeOpts = { contextLabel, model: this.config.judgeModel || undefined };
		const topics = await topic.judge({
			question: "列出这段工作记录正在处理的知识领域名称（每行一个，最多 5 个，无可命名领域输出“无”）。",
			text: narrative,
			...judgeOpts,
		});
		if (!topics || topics.length === 0) return [];
		const mapped = await map.judge({
			question: "为下列领域名称在词库中找出最相关的词（只输出词库原样词，每行一个，最多 5 个，均不相关输出“无”）。\n词库：" + vocab.join("、"),
			text: topics.join("\n"),
			...judgeOpts,
			// 日志标签带领域名：两段共用 batch id，靠后缀区分 S1/S2（judge 日志只记 contextLabel）
			contextLabel: `${contextLabel}→map(${topics.join("/")})`,
		});
		return mapped ?? [];
	}

	private ensureJudges(mapParse: (raw: string) => string[]) {
		const logDir = `${process.env.USERPROFILE ?? process.env.HOME ?? ""}/.pi/agent/logs/`;
		const mk = (label: string, systemPrompt: string, parse: (raw: string) => string[]): JudgeInstance<string[]> => {
			const inst = createJudge<string[]>({
				label,
				systemPrompt,
				parse,
				judgeLogPath: `${logDir}memory-routing-llmjudge.log`,
				legacySectionKeys: ["memoryRouting", "shepherd"],
			});
			if (this.pendingCtx != null) (inst as unknown as { setContext(c: unknown): void }).setContext(this.pendingCtx);
			return inst;
		};
		this.topicJudge ??= mk("memory-routing-topics", TOPIC_SYSTEM_PROMPT, parseTopicList);
		const map = mk("memory-routing-map", MAP_SYSTEM_PROMPT, mapParse); // 随批构建（不跨批缓存），mk 内拿 pendingCtx
		return { topic: this.topicJudge, map };
	}
}

/** FNV-1a 32位哈希（幂等去重用，非安全场景） */
function fnv1aLite(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, "0");
}
