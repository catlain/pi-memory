/**
 * 写入失败 notify 共享模板（D8/R1「写入校验失败」）：errors 非空 = 写盘未发生，
 * notify 失败原因 + 热读当前生效值（不回填内存态）。
 */

/** PatchBackupResult.errors 的结构化最小面（只依赖 description，不拉 shared-utils 类型） */
type ConfigErrors = readonly { description: string }[];

export function notifyWriteFailure(
	notify: (text: string) => void,
	field: string,
	errors: ConfigErrors,
	readCurrent: () => unknown,
): void {
	notify(`❌ ${field} 写入失败：${errors.map((e) => e.description).join("；")}\n当前生效值：${field} = ${readCurrent()}`);
}
