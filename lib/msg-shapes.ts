/**
 * SDK 消息形态解析公共层（1.4.3 教训：同一数据的防御解析出现多处时必须收敛到一处）
 * content 形态矩阵：string（UserMessage）/ 数组（Assistant|ToolResultMessage 的 text|toolCall|thinking|image 块）/ null
 */

export function contentBlocksOf(event: unknown): Array<{ type?: string }> {
	const c = (event as { message?: { content?: unknown } } | undefined)?.message?.content;
	return Array.isArray(c) ? (c as Array<{ type?: string }>) : [];
}

export function roleOf(event: unknown): string | undefined {
	return (event as { message?: { role?: string } } | undefined)?.message?.role;
}

/** UserMessage text 提取：content 为 string 时整条返回；数组形态逐 text 块取文本，image 等其他块跳过 */
export function userTextsOf(event: unknown): string[] {
	const c = (event as { message?: { content?: unknown } } | undefined)?.message?.content;
	if (typeof c === "string") return [c];
	if (!Array.isArray(c)) return [];
	const out: string[] = [];
	for (const b of c) {
		const blk = b as { type?: string; text?: unknown } | undefined;
		if (blk?.type === "text" && typeof blk.text === "string") out.push(blk.text);
	}
	return out;
}
