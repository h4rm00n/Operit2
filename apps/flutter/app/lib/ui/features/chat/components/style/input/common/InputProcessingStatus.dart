// ignore_for_file: file_names

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:operit_ui/operit_ui.dart';
import 'package:operit2/ui/features/chat/components/workspace/terminal/WorkspaceTerminalSessions.dart';
import 'package:operit2/ui/main/components/NavigationDrawerAppearance.dart';
import '../../../../../../../core/proxy/generated/CoreProxyModels.g.dart'
    as core_proxy;
import '../../../ChatCompactionMessage.dart';
import 'package:operit2/l10n/AppLocalization.dart';
import 'package:operit2/ui/common/components/M3LoadingIndicator.dart';

/// The fixed vertical space reserved at the bottom of the transcript.
const double inputProcessingStatusLaneHeight = 56;

/// Resolves the progress rendered by either composer style.
double inputProcessingProgress(core_proxy.InputProcessingState state) =>
    switch (state.tag) {
      'Processing' => 0.3,
      'Connecting' || 'Retrying' => 0.6,
      'Summarizing' => summaryStageProgress(state.message),
      'ToolProgress' => state.progress.clamp(0, 1),
      _ => 1,
    };

/// Identifies processing phases whose activity is already shown in the message.
bool inputProcessingStatusExcluded(core_proxy.InputProcessingState state) =>
    switch (state.tag) {
      'ExecutingTool' when state.toolName == 'super_admin:terminal' => false,
      'ExecutingTool' ||
      'ProcessingToolResult' ||
      'ToolProgress' ||
      'Receiving' ||
      'Processing' ||
      'Connecting' => true,
      _ => switch (state.message) {
        'enhanced_receiving_tool_result' ||
        'enhanced_receiving_response' ||
        'enhanced_processing_message' ||
        'enhanced_processing_input' ||
        'message_processing' => true,
        _ => false,
      },
    };

/// Paints the input-processing status inside the transcript overlay lane.
class InputProcessingStatusLane extends StatefulWidget {
  const InputProcessingStatusLane({
    super.key,
    required this.visible,
    required this.status,
    required this.textStyle,
    this.isSummarizing = false,
    this.isBackgroundTerminal = false,
    this.chatId,
  });

  final bool visible;
  final String status;
  final TextStyle? textStyle;
  final bool isSummarizing;
  final bool isBackgroundTerminal;
  final String? chatId;

  @override
  State<InputProcessingStatusLane> createState() =>
      _InputProcessingStatusLaneState();
}

class _InputProcessingStatusLaneState extends State<InputProcessingStatusLane>
    with SingleTickerProviderStateMixin {
  final WorkspaceTerminalSessions _terminalSessions =
      const WorkspaceTerminalSessions();
  late final AnimationController _runningAnimation;
  StreamSubscription<List<WorkspaceTerminalSessionInfo>>? _terminalSubscription;
  List<WorkspaceTerminalSessionInfo> _sessions =
      const <WorkspaceTerminalSessionInfo>[];

  @override
  void initState() {
    super.initState();
    _runningAnimation = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 900),
    );
    _syncAnimation();
    _syncTerminalSubscription();
  }

  @override
  void didUpdateWidget(covariant InputProcessingStatusLane oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.visible != widget.visible ||
        oldWidget.isBackgroundTerminal != widget.isBackgroundTerminal) {
      _syncAnimation();
    }
    if (oldWidget.isBackgroundTerminal != widget.isBackgroundTerminal ||
        oldWidget.chatId != widget.chatId) {
      _syncTerminalSubscription();
    }
  }

  void _syncAnimation() {
    if (widget.visible && widget.isBackgroundTerminal) {
      if (!_runningAnimation.isAnimating) _runningAnimation.repeat();
      return;
    }
    if (_runningAnimation.isAnimating) _runningAnimation.stop();
    _runningAnimation.reset();
  }

  void _syncTerminalSubscription() {
    if (!widget.isBackgroundTerminal) {
      unawaited(_terminalSubscription?.cancel());
      _terminalSubscription = null;
      _sessions = const <WorkspaceTerminalSessionInfo>[];
      return;
    }
    if (_terminalSubscription != null) return;
    _terminalSubscription = _terminalSessions.watchSessions().listen(
      (sessions) {
        if (!mounted) return;
        setState(() => _sessions = sessions);
      },
      onError: (Object error, StackTrace stackTrace) {
        debugPrint('Unable to follow active terminal sessions: $error');
      },
    );
  }

  List<String> get _activeTerminalLabels {
    final chatId = widget.chatId?.trim();
    if (chatId == null || chatId.isEmpty) return const <String>[];
    final suffix = '_$chatId';
    final labels = <String>{};
    for (final session in _sessions) {
      if (!session.commandRunning ||
          !session.sessionName.startsWith('super_admin_default_session_') ||
          !session.sessionName.endsWith(suffix)) {
        continue;
      }
      final implementation = session.terminal.trim();
      final shell = session.terminalType.trim();
      final label = implementation.isEmpty
          ? shell
          : shell.isEmpty || implementation.toLowerCase() == shell.toLowerCase()
          ? implementation
          : '$implementation · $shell';
      if (label.isNotEmpty) labels.add(label);
    }
    return labels.toList(growable: false);
  }

  String _terminalStatus(BuildContext context) {
    final labels = _activeTerminalLabels;
    final chinese = context.l10n.localeName.startsWith('zh');
    if (labels.isEmpty) {
      return chinese
          ? '终端命令正在运行，结束后自动继续'
          : 'Terminal command running · Resuming on exit';
    }
    final terminal = labels.join(chinese ? '、' : ', ');
    return chinese
        ? '$terminal 正在运行，结束后自动继续'
        : '$terminal running · Resuming on exit';
  }

  /// Builds the always-reserved status lane and its optional floating label.
  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      height: inputProcessingStatusLaneHeight,
      child: Stack(
        children: <Widget>[
          Positioned(
            left: 12,
            right: 12,
            bottom: 4,
            child: IgnorePointer(
              ignoring: !widget.visible,
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                switchInCurve: Curves.easeOutCubic,
                switchOutCurve: Curves.easeInCubic,
                transitionBuilder: (child, animation) => FadeTransition(
                  opacity: animation,
                  child: SlideTransition(
                    position: Tween<Offset>(
                      begin: const Offset(0, 0.16),
                      end: Offset.zero,
                    ).animate(animation),
                    child: child,
                  ),
                ),
                child: !widget.visible
                    ? const SizedBox.shrink(key: ValueKey('hidden-status'))
                    : widget.isBackgroundTerminal
                    ? _terminalStatusPill(context)
                    : _plainStatus(context),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _plainStatus(BuildContext context) => Align(
    key: const ValueKey('plain-status'),
    alignment: Alignment.centerLeft,
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        if (widget.isSummarizing) ...[
          const SizedBox(
            key: ValueKey('summary-processing-indicator'),
            width: 14,
            height: 14,
            child: M3LoadingIndicator(strokeWidth: 2),
          ),
          const SizedBox(width: 8),
        ],
        Flexible(child: Text(widget.status, style: widget.textStyle)),
      ],
    ),
  );

  Widget _terminalStatusPill(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final status = _terminalStatus(context);
    return Align(
      key: const ValueKey('terminal-running-status'),
      alignment: Alignment.centerLeft,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: scheme.surfaceContainerHigh,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(
            color: scheme.outlineVariant.withValues(alpha: 0.48),
          ),
          boxShadow: <BoxShadow>[
            BoxShadow(
              color: scheme.shadow.withValues(alpha: 0.12),
              blurRadius: 14,
              offset: const Offset(0, 4),
            ),
          ],
        ),
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(12, 8, 14, 8),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              ThemeConversationStatusHandle(
                isRunning: true,
                tooltip: status,
                selected: false,
                hovered: false,
                appearance: navigationDrawerAppearanceOf(context),
                animation: _runningAnimation,
                compact: true,
              ),
              const SizedBox(width: 10),
              Flexible(
                child: Text(
                  status,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style:
                      widget.textStyle ??
                      Theme.of(context).textTheme.labelLarge,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  void dispose() {
    unawaited(_terminalSubscription?.cancel());
    _runningAnimation.dispose();
    super.dispose();
  }
}

/// Converts a processing state into a visible status message.
String inputProcessingStatusText(
  AppLocalizations l10n,
  core_proxy.InputProcessingState state,
) {
  if (state.tag == 'Retrying') return l10n.chatReplyRetrying(state.attempt);
  final message = _inputProcessingMessageText(l10n, state.message);
  if (message.isNotEmpty) {
    return message;
  }
  return switch (state.tag) {
    'Idle' => '',
    'Completed' => '',
    'Error' => state.message.trim(),
    'Processing' => l10n.processingMessage,
    'Connecting' => l10n.connectingAiService,
    'Receiving' => l10n.receivingAiResponse,
    'Summarizing' => l10n.summarizingMemories,
    'ExecutingPlan' => l10n.executingPlan,
    'ExecutingTool' when state.toolName == 'super_admin:terminal' =>
      l10n.localeName.startsWith('zh')
          ? '正在执行终端命令'
          : 'Executing terminal command',
    'ExecutingTool' => l10n.executingTool(state.toolName),
    'ProcessingToolResult' => l10n.processingToolResult(state.toolName),
    'ToolProgress' => _toolProgressStatusText(l10n, state),
    _ => throw ArgumentError(
      'Unsupported input processing state tag: ${state.tag}',
    ),
  };
}

/// Converts tool progress into a visible status message.
String _toolProgressStatusText(
  AppLocalizations l10n,
  core_proxy.InputProcessingState state,
) {
  final message = _inputProcessingMessageText(l10n, state.message);
  if (message.isNotEmpty) {
    return state.toolName.isEmpty
        ? message
        : l10n.toolStatusWithName(state.toolName, message);
  }
  if (state.toolName.isEmpty) {
    return l10n.toolRunning;
  }
  return l10n.toolRunningWithName(state.toolName);
}

/// Maps internal processing message keys to localized text.
String _inputProcessingMessageText(AppLocalizations l10n, String key) {
  return switch (key) {
    '' => '',
    'enhanced_processing_input' => l10n.processingInput,
    'enhanced_processing_message' => l10n.processingMessage,
    'enhanced_connecting_service' => l10n.connectingAiService,
    'enhanced_receiving_response' => l10n.receivingAiResponse,
    'enhanced_receiving_tool_result' => l10n.receivingToolResultAiResponse,
    'message_processing' => l10n.processingMessage,
    'message_summarizing' => l10n.summarizingMemories,
    'chat_summarizing_generating' => l10n.summaryGenerating,
    'summary_preparing' => l10n.summaryGenerating,
    'summary_core_task' => l10n.summaryStageCore,
    'summary_user_constraints' => l10n.summaryStageConstraints,
    'summary_key_files' => l10n.summaryStageFiles,
    'summary_errors' => l10n.summaryStageErrors,
    'summary_interaction' => l10n.summaryStageInteraction,
    'summary_next_steps' => l10n.summaryStageNext,
    'summary_formatting' => l10n.summaryStageFormatting,
    'chat_compressing_history' => l10n.chatCompressingHistory,
    _ => chatCompactionMessage(l10n, key) ?? key.trim(),
  };
}

/// Estimated stage within a streamed summary, not a percentage of model work.
double summaryStageProgress(String message) => switch (message) {
  'summary_core_task' => 0.2,
  'summary_user_constraints' => 0.32,
  'summary_key_files' => 0.44,
  'summary_errors' => 0.56,
  'summary_interaction' => 0.68,
  'summary_next_steps' => 0.8,
  'summary_formatting' => 0.9,
  _ => 0.05,
};
