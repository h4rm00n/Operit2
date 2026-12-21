import { manageSessions } from "./sessions";
import { TerminalProgress } from "./progress";

type TerminalParams = {
    worker_status_file?: string;
    command?: string;
    profileId?: string;
    cwd?: string;
};

type TerminalSessionParams = {
    sessionId: string;
};

type TerminalInputParams = TerminalSessionParams & {
    input?: string;
    control?: string;
};

type PersistedTerminalOutput = {
    output_saved_to: string;
    output_chars: number;
};

/* METADATA
{
    "api_version": "2.0.1",
    "name": "super_admin",
    "display_name": {
        "zh": "超级管理员",
        "en": "Super Admin"
    },
    "description": {
        "zh": "提供终端命令和会话控制。",
        "en": "Runs terminal commands and manages sessions."
    },
    "enabledByDefault": true,
    "category": "System",
    "states": [
        {
            "id": "windows", "condition": "platform.windows", "inheritTools": true,
            "tools": [{
                "name": "platform_paths", "advice": true, "parameters": [],
                "description": {
                    "zh": "当前为 Windows。文件工具中 /virtual/windows/c/... 对应本机 C:\\...，其他盘符同理。原生终端使用 Windows 路径和所选 Shell 的语法；WSL 配置使用所选发行版的 Linux 路径，由 Host 转换工作目录，不要手拼 /mnt/<盘符> 或把 Windows VFS 前缀交给 Bash。",
                    "en": "Current platform: Windows. File-tool path /virtual/windows/c/... maps to native C:\\...; other drives follow the same pattern. Native terminals use Windows paths and the selected shell syntax. WSL profiles use Linux paths in the selected distribution; the Host converts the working directory. Do not guess /mnt/<drive> mappings or pass Windows VFS prefixes to Bash."
                }
            }]
        },
        {
            "id": "linux", "condition": "platform.linux", "inheritTools": true,
            "tools": [{
                "name": "platform_paths", "advice": true, "parameters": [],
                "description": {
                    "zh": "当前为 Linux。文件工具中 /virtual/linux/... 对应本机 /...，例如 /virtual/linux/app/run.py 对应终端 /app/run.py。终端的 /app 是本机目录；文件工具的 /app 是应用 VFS 别名，两者不能按名字视为同一目录。终端使用所选 Shell 的 POSIX 路径和语法。",
                    "en": "Current platform: Linux. File-tool path /virtual/linux/... maps to native /..., e.g. /virtual/linux/app/run.py maps to terminal path /app/run.py. Terminal /app is a native directory; file-tool /app is an application VFS alias, so matching names do not imply the same directory. Use POSIX paths and the selected shell syntax."
                }
            }]
        },
        {
            "id": "macos", "condition": "platform.macos", "inheritTools": true,
            "tools": [{
                "name": "platform_paths", "advice": true, "parameters": [],
                "description": {
                    "zh": "当前为 macOS。文件工具中 /virtual/macos/... 对应本机 /...，例如 /virtual/macos/Users/alice/project 对应终端 /Users/alice/project。终端使用所选 Shell 的语法；文件访问受应用已有授权限制。",
                    "en": "Current platform: macOS. File-tool path /virtual/macos/... maps to native /..., e.g. /virtual/macos/Users/alice/project maps to terminal /Users/alice/project. Use the selected shell syntax. File access remains subject to existing application grants."
                }
            }]
        },
        {
            "id": "android", "condition": "platform.android", "inheritTools": true,
            "tools": [{
                "name": "platform_paths", "advice": true, "parameters": [],
                "description": {
                    "zh": "当前为 Android。文件工具中 /virtual/android/root/... 对应系统 /...，/virtual/android/sdcard/... 对应共享存储 /sdcard/...。/virtual/android/documents/<id>/... 是已授权的 SAF 文档树，可用文件工具访问，不能作为终端物理路径。仅使用 list_terminals 中可用的配置，各终端有自己的根目录与权限；所选配置由环境信息给出，Host 负责工作目录映射，不要混用各自的 /root、/home、/data 路径。",
                    "en": "Current platform: Android. File-tool /virtual/android/root/... maps to system /...; /virtual/android/sdcard/... maps to shared storage /sdcard/.... /virtual/android/documents/<id>/... is an authorized SAF document tree for file tools, not a physical terminal path. Use only available profiles from list_terminals. Each has distinct roots and permissions. Environment context identifies the selected profile; the Host maps its working directory. Do not mix their /root, /home or /data paths."
                }
            }]
        },
        {
            "id": "ios", "condition": "platform.ios", "inheritTools": true,
            "tools": [{
                "name": "platform_paths", "advice": true, "parameters": [],
                "description": {
                    "zh": "当前为 iOS。文件工具中 /virtual/ios/... 表示宿主 /...，访问受应用沙箱及已有授权限制。终端配置可能有独立文件系统；使用 Host 已映射的工作目录和相对路径，不要把宿主 VFS 地址当作终端内部路径。",
                    "en": "Current platform: iOS. File-tool /virtual/ios/... denotes host /..., subject to the application sandbox and existing grants. Terminal profiles can have a separate filesystem. Use the Host-mapped working directory and relative paths; host VFS addresses are not terminal-internal paths."
                }
            }]
        },
        {
            "id": "ohos", "condition": "platform.ohos", "inheritTools": true,
            "tools": [{
                "name": "platform_paths", "advice": true, "parameters": [],
                "description": {
                    "zh": "当前为 OpenHarmony。文件工具中 /virtual/ohos/... 对应宿主 /...，访问受应用沙箱和授权限制。终端中的宿主目录由 Host 映射到 /mnt/host-root 下；直接使用当前工作目录的相对路径，不要套用 Android 的共享存储路径。",
                    "en": "Current platform: OpenHarmony. File-tool /virtual/ohos/... maps to host /..., subject to sandbox permissions and grants. The Host maps host directories beneath /mnt/host-root in the terminal. Use paths relative to the current working directory; Android shared-storage paths do not apply."
                }
            }]
        },
        {
            "id": "web", "condition": "platform.web", "inheritTools": true,
            "tools": [{
                "name": "platform_paths", "advice": true, "parameters": [],
                "description": {
                    "zh": "当前为 Web。文件工具访问浏览器私有存储和已授权资源挂载，没有本机盘符或本机 POSIX 根目录。终端运行于虚拟环境，Host 通过 /mnt/operit-host 暴露浏览器文件系统并映射工作目录；使用当前目录的相对路径，不要推测用户电脑上的物理路径。",
                    "en": "Current platform: Web. File tools access browser-private storage and authorized resource mounts, with no native drive letters or native POSIX root. The terminal runs in a virtual environment; the Host exposes browser storage through /mnt/operit-host and maps the working directory. Use relative paths from that directory rather than guessing physical paths on the user's computer."
                }
            }]
        }
    ],
    "tools": [
        {
            "name": "usage_advice", "advice": true, "parameters": [],
            "description": {
                "zh": "用户指定终端时先查 list_terminals，使用匹配的实际 profileId，不猜 ID，不因命令失败擅自切换终端。cwd 只选启动目录，命令和脚本按进程当前目录解析相对路径。",
                "en": "For a requested terminal use its exact profileId from list_terminals. Never guess IDs or switch terminals on failure. cwd selects the initial directory. Commands and scripts resolve paths from the process's current directory."
            }
        },
        {
            "name": "list_terminals",
            "display": {
                "label": {
                    "zh": "列出终端配置",
                    "en": "List terminal profiles"
                },
                "icon": "terminal"
            },
            "description": {
                "zh": "查询用户配置的全部终端、可用状态和默认配置 ID。执行前可用此工具选择具体配置；不同版本或不同发行版有不同的 profileId。",
                "en": "List saved terminal profiles, availability and the default profile ID. Different versions or distributions have independent profile IDs."
            },
            "parameters": []
        },
        {
            "name": "terminal",
            "display": {
                "label": {
                    "zh": "运行终端命令",
                    "en": "Run terminal command"
                },
                "icon": "terminal",
                "targetParameter": "command"
            },
            "description": {
                "zh": "项目命令首选。传 command，可选 cwd、profileId，默认使用已选终端。20 秒内完成就直接返回输出及 exitCode，超长输出附 output_saved_to。超过等待时间会转到后台，AI 可结束当前轮；命令结束后宿主自动把完整结果送回同一对话并续接任务，不要对该命令调用 package_wait 或重跑。结束后自动关闭。运行中可用 sessionId 读屏、输入或终止。需要保留状态用 terminal_open。",
                "en": "Preferred for commands. Pass command, optional cwd and profileId. Commands finishing within 20 seconds return output and exitCode directly, with output_saved_to for long output. Longer commands continue in the background; the AI can finish its turn and the host sends the final result back to the same chat to resume the task. Do not call package_wait or rerun that command. Closes on completion. Use sessionId for screen, input or close while running. Use terminal_open to preserve state."
            },
            "parameters": [
                {
                    "name": "command",
                    "description": {
                        "zh": "按终端语法执行，脚本内用 ./文件名，不要拼接 cwd 参数。",
                        "en": "Use the selected shell syntax. Use ./filename in scripts, never prepend the cwd argument."
                    },
                    "type": "string",
                    "required": true
                },
                { "name": "worker_status_file", "type": "string", "required": false, "description": {"zh":"仅用于自行脱离的 POSIX 编译脚本。传原子更新的状态文件路径（如 _build/runtime/current-task），每行 key=value，须有 pid 和 status，等待新 Worker 的 success/failed/interrupted/timeout。","en":"Detached POSIX builds only. Atomic key=value status file with pid and status, e.g. _build/runtime/current-task. Wait for a new worker's success/failed/interrupted/timeout."} },
                { "name": "cwd", "type": "string", "required": false, "description": { "zh": "Android 完整权限支持终端内绝对路径。工作区相对路径或节点://目录，默认 .。启动后该目录就是 .。", "en": "Android Full access also accepts native absolute paths. Workspace-relative path or node://folder (default .). The process starts there as ." } },
                {
                    "name": "profileId",
                    "description": {
                        "zh": "list_terminals 返回的配置 ID；省略使用默认配置。",
                        "en": "Profile ID from list_terminals; omission uses the default."
                    },
                    "type": "string",
                    "required": false
                }
            ]
        },
        {
            "name": "terminal_open",
            "display": {
                "label": {
                    "zh": "打开交互终端",
                    "en": "Open interactive terminal"
                },
                "icon": "terminal"
            },
            "description": {
                "zh": "打开持久 Shell，保留变量、cd 和前台程序。用 input 输入，get_screen 读屏，无单条命令退出码，用完须 close。",
                "en": "Open a persistent shell retaining variables, cd and foreground jobs. Use input and get_screen. No per-command exit status. Call close when done."
            },
            "parameters": [
                { "name": "cwd", "type": "string", "required": false, "description": { "zh": "Android 完整权限支持终端内绝对路径。工作区相对路径或节点://目录，默认 .。进入后 . 随 cd 改变。", "en": "Android Full access also accepts native absolute paths. Workspace-relative path or node://folder (default .). In this shell, . follows cd." } },
                {
                    "name": "profileId",
                    "description": {
                        "zh": "list_terminals 返回的配置 ID；省略使用默认配置。",
                        "en": "Profile ID from list_terminals; omission uses the default."
                    },
                    "type": "string",
                    "required": false
                }
            ]
        },
        {
            "name": "close",
            "display": {
                "label": {
                    "zh": "关闭终端会话",
                    "en": "Close terminal session"
                },
                "icon": "terminal",
                "targetParameter": "sessionId"
            },
            "description": {
                "zh": "结束 terminal_open 创建的交互会话，或提前终止 terminal 启动且仍在运行的命令。关闭后会释放资源并使 sessionId 失效。",
                "en": "End an interactive session created by terminal_open or stop a still-running terminal command early. Closing releases its resources and invalidates the sessionId."
            },
            "parameters": [
                {
                    "name": "sessionId",
                    "description": {
                        "zh": "要关闭的终端会话ID。",
                        "en": "ID of the terminal session to close."
                    },
                    "type": "string",
                    "required": true
                }
            ]
        },
        {
            "name": "get_screen",
            "display": {
                "label": {
                    "zh": "读取终端屏幕",
                    "en": "Read terminal screen"
                },
                "icon": "terminal",
                "targetParameter": "sessionId"
            },
            "description": {
                "zh": "获取当前终端会话可见屏幕内容（仅一屏，不包含历史滚动缓冲）。",
                "en": "Get the current visible screen content for the active terminal session (single screen only, no scrollback history)."
            },
            "parameters": [
                {
                    "name": "sessionId",
                    "description": {
                        "zh": "目标终端会话ID。",
                        "en": "Target terminal session ID."
                    },
                    "type": "string",
                    "required": true
                },
                {"name":"tail_chars","type":"number","required":false,"description":"Visible screen tail in characters, 1–12000, default 4000. For commands prefer terminal with command, cwd and profileId."}
            ]
        },
        {
            "name": "input",
            "display": {
                "label": {
                    "zh": "发送终端输入",
                    "en": "Send terminal input"
                },
                "icon": "terminal",
                "targetParameter": "sessionId"
            },
            "description": {
                "zh": "向当前终端会话写入输入。input 与 control 至少传一个。input 与 control=enter 可一起发送，原子提交一行；control=ctrl 且 input=c 可发送 Ctrl+C。",
                "en": "Write input to the active terminal session. Provide at least one of input or control. Send input together with control=enter to submit a line atomically; use control=ctrl with input=c for Ctrl+C."
            },
            "parameters": [
                {
                    "name": "sessionId",
                    "description": {
                        "zh": "目标终端会话ID。",
                        "en": "Target terminal session ID."
                    },
                    "type": "string",
                    "required": true
                },
                {
                    "name": "input",
                    "description": {
                        "zh": "写入终端的文本",
                        "en": "Text to write to terminal."
                    },
                    "type": "string",
                    "required": false
                },
                {
                    "name": "control",
                    "description": {
                        "zh": "控制键，例如 enter / tab / esc / ctrl",
                        "en": "Control key, e.g. enter / tab / esc / ctrl."
                    },
                    "type": "string",
                    "required": false
                }
            ]
        }
    ]
}
*/

/**
 * Creates the super admin terminal tool exports.
 */
const superAdmin = (function () {
    const MAX_INLINE_TERMINAL_OUTPUT_CHARS = 12000;

    /**
     * Saves oversized terminal output to a temporary file and returns its summary.
     */
    async function persistTerminalOutputIfTooLong(outputStr: string): Promise<PersistedTerminalOutput | null> {
        if (outputStr.length <= MAX_INLINE_TERMINAL_OUTPUT_CHARS) {
            return null;
        }
        await Tools.Files.mkdir(OPERIT_CLEAN_ON_EXIT_DIR, true);
        const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
        const rand = Math.floor(Math.random() * 1000000);
        const filePath = `${OPERIT_CLEAN_ON_EXIT_DIR}/terminal_output_${timestamp}_${rand}.log`;
        await Tools.Files.write(filePath, outputStr, false);
        return {
            output_saved_to: filePath,
            output_chars: outputStr.length,
        };
    }
    /** Returns completion metadata without repeating output already published as stream events. */
    async function commandResult(profileId: string, result: Awaited<ReturnType<typeof Tools.System.terminal.run>>) {
        const persisted = await persistTerminalOutputIfTooLong(result.output);
        return {
            sessionId: result.sessionId,
            ...persisted,
            profileId,
            terminal: result.terminal,
            terminalType: result.terminalType,
            timedOut: result.timedOut,
            exitCode: result.exitCode,
            ...(result.exitCode === 137 && !result.timedOut ? {
                diagnostic: "退出码 137 通常对应 SIGKILL，也可能是脚本主动返回。检查编译日志、内存压力和系统杀进程记录，不能据此判断终端不可用。保持所选配置，确认构建状态后再决定是否降低并行度。",
            } : {}),
        };
    }

    /** Resolves the same advertised profile for commands and interactive sessions. */
    async function selectProfile(requested?: string) {
        const info = await Tools.System.terminal.info();
        const profileId = requested === undefined ? info.defaultProfileId : requested;
        const profile = info.profiles.find(entry => entry.id === profileId);
        if (!profile?.available) {
            const choices = info.profiles.filter(entry => entry.available)
                .map(entry => entry.name + " (" + entry.terminal + ", profileId=" + entry.id + ")");
            throw new Error("Terminal profile not configured or unavailable: " + profileId +
                ". Command not started. Available profiles: " + choices.join(", "));
        }
        const sessionName = `super_admin_default_session_${profileId}_${getChatId()}`;
        return { profileId, sessionName, sessionFamily: `${sessionName}_profile_${profileId}` };
    }

    /** Keep the launcher session alive for scripts that publish a separate worker PID. */
    function waitForWorker(command: string, file: string): string {
        if (!file.trim() || file.includes("\0")) throw new Error("Invalid worker_status_file");
        const quoted = "'" + file.replace(/'/g, "'\\''") + "'";
        return `operit_status_file=${quoted}
operit_field() {
    printf '%s\\n' "$1" | sed -n "s/^$2=//p" | head -n 1
}
operit_old=$(cat 2>/dev/null < "$operit_status_file" || :)
operit_old_pid=$(operit_field "$operit_old" pid)
if [ "$(operit_field "$operit_old" status)" = running ] && [ -n "$operit_old_pid" ]; then
    case "$operit_old_pid" in
        *[!0-9]*) ;;
        *) if kill -0 "$operit_old_pid" 2>/dev/null; then echo "Worker already running: $operit_old_pid" >&2; exit 1; fi ;;
    esac
fi
(
${command}
)
operit_rc=$?
[ "$operit_rc" = 0 ] || exit "$operit_rc"
operit_worker=
operit_grace=30
while :; do
    operit_snapshot=$(cat 2>/dev/null < "$operit_status_file" || :)
    operit_pid=$(operit_field "$operit_snapshot" pid)
    case "$operit_pid" in
        ''|0|*[!0-9]*) operit_pid= ;;
    esac
    if [ -n "$operit_pid" ] && [ "$operit_pid" != "$operit_old_pid" ]; then
        if [ -n "$operit_worker" ] && [ "$operit_worker" != "$operit_pid" ]; then
            echo "Worker identity changed" >&2
            exit 1
        fi
        operit_worker=$operit_pid
        case "$(operit_field "$operit_snapshot" status)" in
            success) echo "$operit_snapshot"; exit 0 ;;
            failed|interrupted|timeout) echo "$operit_snapshot"; exit 1 ;;
            running) if kill -0 "$operit_pid" 2>/dev/null; then operit_grace=3; fi ;;
        esac
    fi
    operit_grace=$((operit_grace - 1))
    if [ "$operit_grace" -le 0 ]; then
        echo "No live worker or final status in $operit_status_file" >&2
        exit 1
    fi
    sleep 1
done`;
    }

    /** Streams one command through completion while the package runtime owns foreground waiting. */
    async function terminal(params: TerminalParams) {
        let acquiredFamily: string | undefined;
        let activeSession: string | undefined;
        const progress = new TerminalProgress();
        /** Publishes only command text; the execution runtime owns identity and delivery order. */
        function emitChunk(chunk: string): void {
            if (chunk) sendIntermediateResult(chunk);
        }
        try {
            if (!params.command) {
                throw new Error("命令不能为空");
            }
            const command = params.worker_status_file === undefined
                ? params.command
                : waitForWorker(params.command, params.worker_status_file);
            const { profileId, sessionName, sessionFamily } = await selectProfile(params.profileId);
            await manageSessions({ action: "acquire_family", sessionName: sessionFamily });
            acquiredFamily = sessionFamily;
            console.log(`执行终端命令: ${command}`);
            for await (const event of Tools.System.terminal.runStream({
                sessionName,
                profileId,
                ...(params.cwd !== undefined ? { cwd: params.cwd } : {}),
                command,
            })) {
                if (event.type === "completed") {
                    emitChunk(progress.finish());
                    return await commandResult(profileId, event.result);
                }
                if (event.type === "chunk") {
                    emitChunk(progress.write(event.chunk, Date.now()));
                    continue;
                }
                if (event.type === "start") {
                    await manageSessions({ action: "track", sessionId: event.sessionId, sessionName: sessionFamily });
                    activeSession = event.sessionId;
                    await manageSessions({ action: "release_family", sessionName: sessionFamily });
                    acquiredFamily = undefined;
                }
                sendIntermediateResult({ sessionId: event.sessionId, profileId });
            }
            throw new Error("Terminal stream ended without a completion result");
        }
        catch (error) {
            console.error(`[terminal] 错误: ${error.message}`);
            console.error(error.stack);
            throw error;
        }
        finally {
            emitChunk(progress.finish());
            try {
                if (activeSession !== undefined) {
                    const result = await close({ sessionId: activeSession });
                    if (!result.success) throw new Error(result.message);
                }
            } finally {
                if (activeSession !== undefined) await manageSessions({ action: "release_session", sessionId: activeSession });
                if (acquiredFamily !== undefined) await manageSessions({ action: "release_family", sessionName: acquiredFamily });
            }
        }
    }

    /** Lists user-managed profiles and their default without platform assumptions. */
    async function list_terminals() {
        return Tools.System.terminal.info();
    }

    /** Closes the specified terminal session through the host terminal API. */
    async function close(params: TerminalSessionParams) {
        await manageSessions({ action: "acquire_session", sessionId: params.sessionId });
        try {
            const result = await Tools.System.terminal.close(params.sessionId);
            if (result.success) await manageSessions({ action: "forget", sessionId: params.sessionId });
            return result;
        } finally {
            await manageSessions({ action: "release_session", sessionId: params.sessionId });
        }
    }
    /**
     * Gets the visible screen content for a terminal session.
     * @param sessionId - Target session ID.
     */
    async function get_screen(params: TerminalSessionParams & { tail_chars?: number }) {
        const limit = params.tail_chars ?? 4000;
        if (!Number.isInteger(limit) || limit < 1 || limit > 12000) {
            throw new Error("tail_chars must be an integer from 1 to 12000");
        }
        await manageSessions({ action: "acquire_session", sessionId: params.sessionId });
        try {
            const sessionId = params.sessionId;
            const result = await Tools.System.terminal.screen(sessionId);
            return {
                sessionId: result.sessionId,
                terminalType: result.terminalType,
                rows: result.rows,
                cols: result.cols,
                content: result.content.slice(-limit),
                truncated: result.content.length > limit,
                totalChars: result.content.length,
                commandRunning: result.commandRunning
            };
        }
        catch (error) {
            console.error(`[get_screen] 错误: ${error.message}`);
            console.error(error.stack);
            throw error;
        }
        finally {
            await manageSessions({ action: "release_session", sessionId: params.sessionId });
        }
    }
    /**
     * Writes input or a control key to a terminal session.
     * @param sessionId - Target session ID.
     * @param input - Text input.
     * @param control - Control key.
     */
    async function input(params: TerminalInputParams) {
        await manageSessions({ action: "acquire_session", sessionId: params.sessionId });
        try {
            if (params.input === undefined && params.control === undefined) {
                throw new Error("input和control至少需要提供一个");
            }
            const sessionId = params.sessionId;
            const options = {
                ...(params.input !== undefined ? { input: params.input } : {}),
                ...(params.control !== undefined ? { control: params.control } : {}),
            };
            const result = await Tools.System.terminal.input(sessionId, options);
            return {
                sessionId: sessionId,
                ...options,
                result
            };
        }
        catch (error) {
            console.error(`[input] 错误: ${error.message}`);
            console.error(error.stack);
            throw error;
        }
        finally {
            await manageSessions({ action: "release_session", sessionId: params.sessionId });
        }
    }
    /** Opens a persistent interactive shell; its process remains available until explicit close. */
    async function terminal_open(params: Pick<TerminalParams, "profileId" | "cwd">) {
        const { profileId, sessionName, sessionFamily } = await selectProfile(params.profileId);
        const session = await Tools.System.terminal.open({
            sessionName,
            profileId,
            ...(params.cwd !== undefined ? { cwd: params.cwd } : {}),
        });
        await manageSessions({ action: "track", sessionId: session.sessionId, sessionName: sessionFamily });
        await manageSessions({ action: "release_session", sessionId: session.sessionId });
        return { ...session, profileId, context_preserved: true, mode: "interactive",
            message: "交互终端已打开。input 发送文本或按键，get_screen 读屏；用 close 显式关闭。交互输入不提供单条命令退出码。" };
    }

    return {
        terminal_open,
        terminal,
        list_terminals,
        close,
        get_screen,
        input
    };
})();
// 逐个导出
exports.terminal_open = superAdmin.terminal_open;
exports.terminal = superAdmin.terminal;
exports.list_terminals = superAdmin.list_terminals;
exports.close = superAdmin.close;
exports.get_screen = superAdmin.get_screen;
exports.input = superAdmin.input;
