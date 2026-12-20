import type { ComposeDslContext, ComposeNode } from "../../../../types/v200/compose-dsl";

interface MemorySummary {
    id: string;
    title: string;
    summary: string;
    category: string;
    kind: string;
    tags: string[];
    importance: number;
    pinned: boolean;
    status: string;
    updatedAt: number;
    version: number;
}

interface MemoryBrowsePage {
    categories: { name: string; count: number }[];
    items: MemorySummary[];
    total: number;
    offset: number;
    nextOffset: number | null;
    legacyState: string;
}

interface MemoryDetails extends MemorySummary {
    content: string;
    sourceChatId: string;
    createdAt: number;
    historyCount: number;
}

/** Browses the memory belonging to the active chat's trusted coding workspace. */
export default function MemoryBrowser(ctx: ComposeDslContext): ComposeNode {
    const { UI, Modifier: M } = ctx;
    const colors = ctx.MaterialTheme.colorScheme;
    const [chatSidebar] = ctx.useState<{ currentChatId?: string }>("chatSidebar", {});
    const [routeChatId] = ctx.useState<string>("chatId", "");
    const activeChat = chatSidebar.currentChatId || routeChatId;
    type Scope = { owner: string; label: string; projectLabel: string; groupLabel: string; chatNames: string[]; chatCount: number; current: boolean };
    const [scopes, setScopes] = ctx.useState<Scope[]>("memory-scopes", []);
    const [chatId, choose] = ctx.useState("memory-owner", "");
    const [revision, refresh] = ctx.useState("memory-revision", 0);
    const [notice, notify] = ctx.useState("memory-notice", "");
    const [confirmOwner, confirm] = ctx.useState("memory-confirm", "");
    ctx.useEffect("memory-owners", () => {
        let live = true;
        void ToolPkg.ipc.call<{ chatId: string }, Scope[]>("coding.memory.scopes", { chatId: activeChat }, { targetRuntime: "main" })
            .then(rows => {
                if (!live) return;
                setScopes(rows);
                choose(rows.find(row => row.current)?.owner ?? rows[0]?.owner ?? "");
            }).catch(reason => { if (live) notify(String(reason)); });
        return () => { live = false; };
    }, [activeChat]);

    async function transfer(mode: "append" | "replace" | "export") {
        confirm("");
        try {
            const file = mode === "export" ? null : await ctx.openFilePicker({ picker: "document", allowMultiple: false, mimeTypes: ["application/json"] });
            if (file && (file.cancelled || !file.files.length)) return;
            const result = await ToolPkg.ipc.call<{ owner: string; mode: string; path?: string }, string>(
                "coding.memory.transfer", { owner: chatId, mode, ...(file ? { path: file.files[0].path } : {}) }, { targetRuntime: "main" });
            if (mode === "export") {
                const saved = await ctx.saveFile({ suggestedName: "coding-memory.json", content: result, extensions: ["json"], mimeType: "application/json" });
                if (!saved.cancelled) notify("已导出记忆");
            } else { notify(result); refresh(revision + 1); }
        } catch (error) { notify(String(error)); }
    }
    const [category, setCategory] = ctx.useState<string | null>("memory-category", null);
    const [includeArchived, setIncludeArchived] = ctx.useState("memory-archived", false);
    const [page, setPage] = ctx.useState<MemoryBrowsePage | null>("memory-page", null);
    const [selectedId, setSelectedId] = ctx.useState<string | null>("memory-selected-id", null);
    const [details, setDetails] = ctx.useState<MemoryDetails | null>("memory-details", null);
    const [loading, setLoading] = ctx.useState("memory-loading", false);
    const [loadingMore, setLoadingMore] = ctx.useState("memory-loading-more", false);
    const [detailLoading, setDetailLoading] = ctx.useState("memory-detail-loading", false);
    const [error, setError] = ctx.useState("memory-error", "");
    const [detailError, setDetailError] = ctx.useState("memory-detail-error", "");
    const requestGeneration = ctx.useRef("memory-request-generation", 0);

    /** Clears a previously open directory when the sidebar switches conversations. */
    ctx.useEffect("memory-chat-reset", () => {
        setCategory(null);
        setSelectedId(null);
        setDetails(null);
        setDetailError("");
        return () => { requestGeneration.current++; };
    }, [chatId]);

    /** Reads only the directory index; opening this screen never imports or edits memory. */
    ctx.useEffect("memory-directory-load", () => {
        const generation = ++requestGeneration.current;
        let active = true;
        setPage(null);
        setDetails(null);
        setLoading(true);
        setError("");
        if (chatId === "") {
            setLoading(false);
            setError("请先打开一个对话，再查看这个对话关联的项目记忆。");
            return () => { active = false; };
        }
        void ToolPkg.ipc.call<
            { chatId: string; category: string | null; includeArchived: boolean; limit: number; offset: number },
            MemoryBrowsePage
        >("coding.memory.browse", { chatId, category, includeArchived, limit: 50, offset: 0 }, { targetRuntime: "main" })
            .then(result => {
                if (active && requestGeneration.current === generation) setPage(result);
            })
            .catch(reason => {
                if (active && requestGeneration.current === generation) setError(reason instanceof Error ? reason.message : String(reason));
            })
            .finally(() => {
                if (active && requestGeneration.current === generation) setLoading(false);
            });
        return () => { active = false; };
    }, [chatId, category, includeArchived, revision]);

    /** Opens the full record only after its visible directory row is selected. */
    async function openMemory(item: MemorySummary): Promise<void> {
        const generation = ++requestGeneration.current;
        setSelectedId(item.id);
        setDetails(null);
        setDetailError("");
        setDetailLoading(true);
        try {
            const result = await ToolPkg.ipc.call<{ chatId: string; id: string }, MemoryDetails>(
                "coding.memory.browserRead", { chatId, id: item.id }, { targetRuntime: "main" });
            if (requestGeneration.current === generation) setDetails(result);
        } catch (reason) {
            if (requestGeneration.current === generation) setDetailError(reason instanceof Error ? reason.message : String(reason));
        } finally {
            if (requestGeneration.current === generation) setDetailLoading(false);
        }
    }

    /** Extends a category page without reloading its already visible rows. */
    async function loadMore(): Promise<void> {
        if (page?.nextOffset === null || page === null || loadingMore || category === null) return;
        setLoadingMore(true);
        setError("");
        try {
            const next = await ToolPkg.ipc.call<
                { chatId: string; category: string; includeArchived: boolean; limit: number; offset: number },
                MemoryBrowsePage
            >("coding.memory.browse", { chatId, category, includeArchived, limit: 50, offset: page.nextOffset }, { targetRuntime: "main" });
            setPage({ ...next, items: [...page.items, ...next.items] });
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
            setLoadingMore(false);
        }
    }

    function back(): void {
        if (selectedId !== null) {
            requestGeneration.current++;
            setSelectedId(null);
            setDetails(null);
            setDetailError("");
        } else if (category !== null) {
            setCategory(null);
        }
    }

    function section(children: ComposeNode[]): ComposeNode {
        return UI.Card({
            fillMaxWidth: true,
            containerColor: colors.surfaceContainerLow,
            shape: { cornerRadius: 14 },
            border: { color: colors.outlineVariant, width: 1 },
            elevation: 0,
        }, UI.Column({ fillMaxWidth: true, modifier: M.padding(14), spacing: 8 }, children));
    }

    function recordRow(item: MemorySummary): ComposeNode {
        return UI.InkWell({
            key: "memory-row:" + item.id,
            shape: { cornerRadius: 10 },
            onClick: () => { void openMemory(item); },
        }, section([
            UI.Row({ fillMaxWidth: true, spacing: 8, verticalAlignment: "center" }, [
                ...(item.pinned ? [UI.Icon({ name: "push_pin", size: 15, tint: colors.primary })] : []),
                UI.Text({ text: item.title, style: "titleSmall", color: colors.onSurface, maxLines: 2, overflow: "ellipsis", weight: 1 }),
                UI.Icon({ name: "chevron_right_rounded", size: 17, tint: colors.onSurfaceVariant }),
            ]),
            UI.Text({ text: item.summary, style: "bodySmall", color: colors.onSurfaceVariant, maxLines: 4, overflow: "ellipsis" }),
            UI.Text({ text: `${item.kind} · v${item.version}${item.status === "active" ? "" : " · " + item.status}`, style: "labelSmall", color: colors.onSurfaceVariant }),
        ]));
    }

    const children: ComposeNode[] = [];
    if (selectedId !== null) {
        if (details === null) {
            children.push(UI.Text({ text: detailLoading ? "正在读取记忆…" : detailError, style: "bodyMedium", color: detailError ? colors.error : colors.onSurfaceVariant }));
            if (detailError !== "") children.push(UI.OutlinedButton({ onClick: () => {
                const item = page?.items.find(candidate => candidate.id === selectedId);
                if (item !== undefined) void openMemory(item);
            } }, UI.Text({ text: "重试", inheritStyle: true })));
        } else {
            children.push(section([
                UI.Text({ text: details.title, style: "titleLarge", color: colors.onSurface }),
                UI.Text({ text: details.summary, style: "bodyMedium", color: colors.onSurfaceVariant }),
                UI.Text({ text: `目录：${details.category}　类型：${details.kind}`, style: "labelMedium", color: colors.onSurfaceVariant }),
                UI.Text({ text: `重要度：${details.importance.toFixed(2)}　版本：${details.version}${details.pinned ? "　已置顶" : ""}`, style: "labelSmall", color: colors.onSurfaceVariant }),
                ...(details.tags.length ? [UI.Text({ text: "标签：" + details.tags.join("、"), style: "bodySmall", color: colors.onSurfaceVariant })] : []),
                UI.Divider({ height: 1, thickness: 1, color: colors.outlineVariant }),
                UI.Text({ text: details.content, style: "bodyMedium", color: colors.onSurface }),
            ]));
        }
    } else if (category === null) {
        children.push(UI.Text({ text: "点开目录可查看其中的记忆条目。", style: "bodySmall", color: colors.onSurfaceVariant }));
        if (page?.categories.length === 0 && !loading) {
            children.push(section([
                UI.Text({ text: "这个工作区还没有记忆条目。", style: "bodyMedium", color: colors.onSurfaceVariant }),
                ...(page?.legacyState === "not_checked" ? [UI.Text({ text: "旧版记忆会在助手首次搜索时导入。", style: "bodySmall", color: colors.onSurfaceVariant })] : []),
            ]));
        }
        for (const folder of page?.categories ?? []) {
            children.push(UI.InkWell({
                key: "memory-folder:" + folder.name,
                shape: { cornerRadius: 10 },
                onClick: () => setCategory(folder.name),
            }, section([
                UI.Row({ fillMaxWidth: true, spacing: 10, verticalAlignment: "center" }, [
                    UI.Icon({ name: "folder_outlined", size: 20, tint: colors.primary }),
                    UI.Text({ text: folder.name, style: "titleSmall", color: colors.onSurface, weight: 1 }),
                    UI.Text({ text: String(folder.count), style: "labelMedium", color: colors.onSurfaceVariant }),
                    UI.Icon({ name: "chevron_right_rounded", size: 17, tint: colors.onSurfaceVariant }),
                ]),
            ])));
        }
    } else {
        children.push(UI.Text({ text: `${page?.total ?? 0} 条记忆`, style: "bodySmall", color: colors.onSurfaceVariant }));
        for (const folder of page?.categories ?? []) {
            const childName = category === null ? folder.name : folder.name.slice(category.length + 1);
            children.push(UI.InkWell({
                key: "memory-folder:" + folder.name,
                shape: { cornerRadius: 10 },
                onClick: () => setCategory(folder.name),
            }, section([
                UI.Row({ fillMaxWidth: true, spacing: 10, verticalAlignment: "center" }, [
                    UI.Icon({ name: "folder_outlined", size: 20, tint: colors.primary }),
                    UI.Text({ text: childName, style: "titleSmall", color: colors.onSurface, weight: 1 }),
                    UI.Text({ text: String(folder.count), style: "labelMedium", color: colors.onSurfaceVariant }),
                    UI.Icon({ name: "chevron_right_rounded", size: 17, tint: colors.onSurfaceVariant }),
                ]),
            ])));
        }
        if (page?.items.length === 0 && !loading) {
            if (page.categories.length === 0) children.push(section([UI.Text({ text: "这个目录下没有记忆条目。", style: "bodyMedium", color: colors.onSurfaceVariant })]));
        }
        for (const item of page?.items ?? []) children.push(recordRow(item));
        if (page?.nextOffset !== null && page !== null) {
            children.push(UI.OutlinedButton({ enabled: !loadingMore, onClick: () => { void loadMore(); } },
                UI.Text({ text: loadingMore ? "正在加载…" : "加载更多", inheritStyle: true })));
        }
    }

    const header: ComposeNode[] = [];
    if (category !== null || selectedId !== null) {
        header.push(UI.TextButton({ compact: true, contentColor: colors.onSurfaceVariant, onClick: back }, [
            UI.Icon({ name: "arrow_back_rounded", size: 17 }),
            UI.Text({ text: selectedId !== null ? (category ?? "记忆目录") : "全部目录", style: "labelMedium" }),
        ]));
    }
    header.push(UI.Text({ text: selectedId !== null ? (details?.title ?? "记忆详情") : (category ?? "项目与分组记忆"), style: "titleMedium", color: colors.onSurface }));
    if (!selectedId && !category) {
        const button = (text: string, onClick: () => void) => UI.OutlinedButton({ onClick }, UI.Text({ text, inheritStyle: true }));
        for (const scope of scopes) header.push(UI.InkWell({
            key: "memory-scope:" + scope.owner,
            shape: { cornerRadius: 12 },
            onClick: () => { choose(scope.owner); confirm(""); notify(""); },
        }, section([
            UI.Row({ fillMaxWidth: true, spacing: 8, verticalAlignment: "center" }, [
                UI.Icon({ name: scope.owner === chatId ? "check_circle" : "folder_outlined", size: 19, tint: colors.primary }),
                UI.Text({ text: scope.label, style: "titleSmall", color: colors.onSurface, weight: 1, maxLines: 2, overflow: "ellipsis" }),
            ]),
            UI.Text({ text: scope.owner.startsWith("group:") ? `项目 · ${scope.projectLabel}` : scope.groupLabel, style: "bodySmall", color: colors.onSurfaceVariant, maxLines: 2, overflow: "ellipsis" }),
            UI.Text({ text: scope.chatCount ? `对话 · ${scope.chatNames.join("、")}${scope.chatCount > scope.chatNames.length ? ` 等 ${scope.chatCount} 个对话` : ""}` : "对话 · 暂无关联对话", style: "bodySmall", color: colors.onSurfaceVariant, maxLines: 2, overflow: "ellipsis" }),
        ])));
        if (chatId) {
            header.push(button("另存为 JSON", () => void transfer("export")),
                button("导入新增（跳过同名）", () => void transfer("append")),
                button("导入覆盖", () => confirm(chatId)));
            if (confirmOwner === chatId) header.push(button("确认替换当前库及修订（保留旧档案）并选文件", () => void transfer("replace")),
                button("取消", () => confirm("")));
        }
        if (notice) header.push(UI.Text({ text: notice, style: "bodySmall" }));
    }
    if (selectedId === null) header.push(UI.Row({ fillMaxWidth: true, spacing: 8, verticalAlignment: "center" }, [
        UI.Text({ text: "包含已归档", style: "bodySmall", color: colors.onSurfaceVariant, weight: 1 }),
        UI.Switch({ checked: includeArchived, onCheckedChange: setIncludeArchived }),
    ]));

    return UI.ScrollArea({ key: "coding-memory-browser", modifier: M.fillMaxSize(), thumbVisibility: true },
        UI.Box({ contentAlignment: "topCenter", modifier: M.fillMaxWidth().padding(16, 14, 16, 24) },
            UI.Column({ modifier: M.widthIn(0, 720).fillMaxWidth(), spacing: 12 }, [
                UI.Column({ fillMaxWidth: true, spacing: 6 }, header),
                ...(loading ? [UI.Text({ text: "正在读取记忆目录…", style: "bodyMedium", color: colors.onSurfaceVariant })] : []),
                ...(error !== "" ? [UI.Text({ text: error, style: "bodyMedium", color: colors.error })] : []),
                ...children,
            ])));
}
