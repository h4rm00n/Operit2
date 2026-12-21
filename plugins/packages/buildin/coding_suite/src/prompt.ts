import { config, join, type Binding } from "./config";
import { memoryDirectorySection } from "./memory";

const REQUIRED_GIT_WORKFLOW = `Git 提交规则（固定要求）：
凡是要改动当前项目的代码、配置、资源或其他项目文件，开始写入前先在该项目仓库检查 git status --short --branch 和 git diff，记录已有改动。只要本次任务会修改文件，就必须在交付前提交本次修改。
每完成一组可独立审阅的相关改动，检查 git diff --check 和 git diff，再用明确的文件路径执行 git add -- <文件>，随后用说明目的的提交信息执行 git commit。无关改动分开提交；不要把多个无关任务合并。构建、格式化或必要检查后来又改了文件时，也要提交这些改动。
只暂存当前代理本次修改的文件；禁止 git add .、git add -A、提交用户已有改动或其他代理尚未交接的改动。发现已有改动时先保留并区分；若无法安全分开，停止修改并说明原因。不要改全局 Git 身份，不要 amend、reset、clean 或 rebase。是否推送遵循用户要求和项目指令。
没有 Git 仓库时不要擅自初始化并提交整项目基线；先说明无法保证提交记录，再等待用户处理仓库。Git 提交失败时保留改动并如实报告，不得声称修改已完成。收尾前查看 git status 和 git log -1，确认本次提交及剩余改动。项目 Git 操作使用项目终端或可用 Git 工具，不用 Operit 平台命令代替。`;

/** Refreshes project context in the main runtime, including edits made since the last request. */
export async function composeContext(request: { binding: Binding }): Promise<string> {
    const settings = await config();
    const sections: string[] = [];
    if (settings.prompt.trim() !== "") sections.push(settings.prompt);
    sections.push("文件工具优先使用当前目录的相对路径或工具返回的完整路径。Android 共享存储在文件工具中用 /virtual/android/sdcard/，直接传 /sdcard/ 或 /storage/emulated/0/ 会指向旧插件数据。读取生成物前确认生成步骤已完成并使用实际输出路径。路径不确定时先列父目录，失败后根据原因修正，避免原样重复调用。");
    if (request.binding.workspace !== null) {
        const path = join(request.binding.workspace, "AGENTS.md");
        const file = await Tools.Files.exists(path);
        if (file.exists) {
            if (file.isDirectory) throw new Error("Workspace AGENTS.md must be a file");
            sections.push("Project instructions (" + path + "):\n" + (await Tools.Files.read(path)).content);
        }
    }
    if (settings.memoryEnabled) sections.push(await memoryDirectorySection(request.binding));
    sections.push(REQUIRED_GIT_WORKFLOW);
    return sections.join("\n\n");
}

/** Prepends fresh coding instructions to the same system prompt used by character cards. */
export async function onCodingPrompt(event: ToolPkg.SystemPromptComposeHookEvent): Promise<ToolPkg.PromptHookObjectResult | null> {
    const payload = event.eventPayload;
    if (payload.stage !== "compose_system_prompt_sections" || payload.promptFunctionType !== "CHAT" || !payload.chatId) return null;
    if (typeof payload.systemPrompt !== "string") throw new Error("Coding Suite requires the composed system prompt");
    const binding = await promptBinding(payload.metadata, payload.chatId);
    const content = await ToolPkg.ipc.call<{ binding: Binding }, string>("coding.context", { binding }, { targetRuntime: "main" });
    return content === "" ? null : { systemPrompt: content + "\n\n" + payload.systemPrompt };
}

/** Records the memory destination without changing the persisted model input. */
export async function onCodingBinding(event: ToolPkg.PromptFinalizeHookEvent): Promise<ToolPkg.PromptHookObjectResult | null> {
    const payload = event.eventPayload;
    if (payload.stage !== "before_send_to_model" || payload.promptFunctionType !== "CHAT" || !payload.chatId) return null;
    await ToolPkg.ipc.call("coding.binding", { chatId: payload.chatId, binding: await promptBinding(payload.metadata, payload.chatId) }, { targetRuntime: "main" });
    return null;
}

/** Persists the executing conversation's authoritative destination in the main runtime. */
export async function recordBinding(request: { chatId: string; binding: Binding }): Promise<void> {
    const settings = await config();
    const previous = settings.bindings[request.chatId];
    if (previous?.group !== request.binding.group || previous?.base !== request.binding.base || previous?.workspace !== request.binding.workspace) {
        settings.bindings = { ...settings.bindings, [request.chatId]: request.binding };
        await PluginConfig.flush(settings);
    }
}

/** Resolves coding context from the same Host-owned roots used by file tools. */
async function promptBinding(metadata: ToolPkg.HookMetadata | undefined, chatId: string): Promise<Binding> {
    const workspace = metadata?.workspacePath;
    const output = metadata?.outputPath;
    if (workspace !== null && workspace !== undefined && (typeof workspace !== "string" || workspace === "")) throw new Error("Invalid workspace VFS path");
    if (typeof workspace === "string") return { base: workspace, workspace };
    const group = (await Tools.Chat.listAll()).chats.find(chat => chat.id === chatId)?.group;
    return { base: requireOutputPath(output), workspace: null, ...(group ? { group } : {}) };
}

/** Requires the host's actual conversation output binding when no workspace is selected. */
function requireOutputPath(value: unknown): string {
    if (typeof value !== "string" || value === "") throw new Error("Coding Suite requires the host conversation output path");
    return value;
}
