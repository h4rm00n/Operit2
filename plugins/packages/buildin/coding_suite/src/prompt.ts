import { config, join, type Binding } from "./config";
import { memoryDirectorySection } from "./memory";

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
