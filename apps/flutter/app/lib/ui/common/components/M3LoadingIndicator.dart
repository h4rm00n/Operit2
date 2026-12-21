// ignore_for_file: file_names

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

/// The motion and shapes in this file are adapted from md3Music's
/// ActivityIndicator and indeterminate progress indicator (AGPL-3.0):
/// https://github.com/zzyoxml/md3Music/tree/main/third_party/prism_ui/lib
///
/// This is the shared loading indicator for Operit2. Small instances use the
/// slow MD3 arc; page loading uses the three-shape relay animation.
class M3LoadingIndicator extends StatefulWidget {
  const M3LoadingIndicator({
    super.key,
    this.size = 36,
    this.color,
    this.semanticLabel,
    this.value,
    this.backgroundColor,
    this.constraints,
    this.strokeWidth,
    this.strokeAlign,
    this.strokeCap,
    this.trackGap,
    this.padding,
    this.semanticsValue,
  }) : _page = false;

  const M3LoadingIndicator.page({
    super.key,
    this.size = 128,
    this.color,
    this.semanticLabel,
  }) : value = null,
       backgroundColor = null,
       constraints = null,
       strokeWidth = null,
       strokeAlign = null,
       strokeCap = null,
       trackGap = null,
       padding = null,
       semanticsValue = null,
       _page = true;

  /// The nominal stroke settings remain accepted so existing call sites can
  /// move from Flutter's indicator without retaining a second visual style.
  final double size;
  final Color? color;
  final String? semanticLabel;
  final double? value;
  final Color? backgroundColor;
  final BoxConstraints? constraints;
  final double? strokeWidth;
  final double? strokeAlign;
  final StrokeCap? strokeCap;
  final double? trackGap;
  final EdgeInsetsGeometry? padding;
  final String? semanticsValue;
  final bool _page;

  @override
  State<M3LoadingIndicator> createState() => _M3LoadingIndicatorState();
}

class _M3LoadingIndicatorState extends State<M3LoadingIndicator>
    with SingleTickerProviderStateMixin {
  static final Stopwatch _clock = Stopwatch()..start();

  Duration get _loop => widget._page ? _RelayPainter.loop : _ArcPainter.loop;

  late final AnimationController _progress = AnimationController(
    vsync: this,
    duration: _loop,
    value:
        _clock.elapsedMicroseconds %
        _loop.inMicroseconds /
        _loop.inMicroseconds,
  );

  @override
  void initState() {
    super.initState();
    if (widget.value == null) _progress.repeat();
  }

  @override
  void didUpdateWidget(covariant M3LoadingIndicator oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget._page != widget._page) {
      _progress.duration = _loop;
    }
    if (widget.value == null) {
      if (!_progress.isAnimating) _progress.repeat();
    } else if (_progress.isAnimating) {
      _progress.stop();
    }
  }

  @override
  void dispose() {
    _progress.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = widget.color ?? Theme.of(context).colorScheme.primary;
    final still = MediaQuery.of(context).disableAnimations;
    final dimension = widget.size;
    final indicator = Semantics(
      label: widget.semanticLabel,
      value:
          widget.semanticsValue ??
          (widget.value == null ? null : '${(widget.value! * 100).round()}%'),
      child: RepaintBoundary(
        child: widget._page
            ? CustomPaint(
                size: Size.square(dimension),
                painter: _RelayPainter(
                  progress: _progress,
                  color: color,
                  still: still,
                ),
              )
            : CustomPaint(
                size: Size.square(dimension),
                painter: _ArcPainter(
                  progress: _progress,
                  color: color,
                  value: widget.value?.clamp(0.0, 1.0),
                  backgroundColor: widget.backgroundColor,
                  still: still,
                ),
              ),
      ),
    );
    final constraints = widget.constraints;
    return constraints == null
        ? indicator
        : ConstrainedBox(constraints: constraints, child: indicator);
  }
}

const double _trackInk = 0.2;

/// A slow, stretching arc turning over a faint ring, as in md3Music.
class _ArcPainter extends CustomPainter {
  _ArcPainter({
    required this.progress,
    required this.color,
    required this.value,
    required this.backgroundColor,
    required this.still,
  }) : super(repaint: value == null ? progress : null);

  static const Duration loop = Duration(milliseconds: 3200);
  static const double _liveArea = 20 / 24;
  static const double _minStrokeWidth = 1.5;
  static const double _maxStrokeWidth = 4.0;
  static const int _turns = 3;
  static const int _stretches = 2;
  static const double _minSweep = 0.1;
  static const double _maxSweep = 0.62;
  static const double _headLead = 0.14;

  final Animation<double> progress;
  final Color color;
  final double? value;
  final Color? backgroundColor;
  final bool still;

  @override
  void paint(Canvas canvas, Size size) {
    final side = size.shortestSide;
    final strokeWidth = ui.clampDouble(
      side / 9,
      _minStrokeWidth,
      _maxStrokeWidth,
    );
    final radius = (side * _liveArea - strokeWidth) / 2;
    if (radius <= 0) return;

    final center = size.center(Offset.zero);
    final ring = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..color = (backgroundColor ?? color).withValues(
        alpha: (backgroundColor ?? color).a * _trackInk,
      );
    canvas.drawCircle(center, radius, ring);

    final progressValue = value;
    if (progressValue != null) {
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: radius),
        -math.pi / 2,
        progressValue * 2 * math.pi,
        false,
        ring
          ..strokeCap = StrokeCap.round
          ..color = color,
      );
      return;
    }

    final t = progress.value;
    if (still) {
      final breath = 0.5 - 0.5 * math.cos(t * 4 * math.pi);
      canvas.drawCircle(
        center,
        radius,
        ring..color = color.withValues(alpha: color.a * (0.3 + 0.5 * breath)),
      );
      return;
    }

    final stretch = 0.5 - 0.5 * math.cos(t * _stretches * 2 * math.pi);
    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      (t * _turns + _headLead * stretch) * 2 * math.pi,
      ui.lerpDouble(_minSweep, _maxSweep, stretch)! * 2 * math.pi,
      false,
      ring
        ..strokeCap = StrokeCap.round
        ..color = color,
    );
  }

  @override
  bool shouldRepaint(_ArcPainter oldDelegate) =>
      oldDelegate.progress != progress ||
      oldDelegate.color != color ||
      oldDelegate.value != value ||
      oldDelegate.backgroundColor != backgroundColor ||
      oldDelegate.still != still;
}

/// Three shapes hop in sequence above their grounding marks on a page load.
class _RelayPainter extends CustomPainter {
  _RelayPainter({
    required this.progress,
    required this.color,
    required this.still,
  }) : super(repaint: progress);

  static const Duration loop = Duration(milliseconds: 1200);
  static const double _canvas = 160;
  static const double _shapeRadius = 20;
  static const double _spacing = 52;
  static const double _shapeY = 6;
  static const double _hop = 30;
  static const double _hopShare = 0.25;
  static const double _stagger = 1 / 6;
  static const Cubic _hopCurve = Cubic(0.3, 0, 0.3, 1);
  static const double _groundY = 41;
  static const Size _groundSize = Size(44, 6);
  static const double _groundInk = 0.4;

  static final List<Path> _shapes = <Path>[
    _outline((_) => 1),
    _outline((angle) => 1 + 0.055 * math.cos(12 * angle)),
    _outline((angle) {
      final c = math.pow(math.cos(angle).abs(), 4.5);
      final s = math.pow(math.sin(angle).abs(), 4.5);
      return 0.92 / math.pow(c + s, 1 / 4.5);
    }),
  ];

  static Path _outline(double Function(double) radius) {
    const points = 96;
    final path = Path();
    for (var i = 0; i < points; i++) {
      final angle = i / points * 2 * math.pi;
      final point = Offset.fromDirection(angle, radius(angle));
      if (i == 0) {
        path.moveTo(point.dx, point.dy);
      } else {
        path.lineTo(point.dx, point.dy);
      }
    }
    return path..close();
  }

  final Animation<double> progress;
  final Color color;
  final bool still;

  double _height(double phase) {
    if (phase >= _hopShare * 2) return 0;
    return phase < _hopShare
        ? _hopCurve.transform(phase / _hopShare)
        : 1 - _hopCurve.transform(phase / _hopShare - 1);
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.shortestSide <= 0) return;
    final t = progress.value;
    final scale = size.shortestSide / _canvas;
    final fade = 1.0;
    final solid = Paint();
    final ground = Paint()
      ..color = color.withValues(alpha: color.a * _groundInk * fade);

    canvas.save();
    canvas.translate(size.width / 2, size.height / 2);
    canvas.scale(scale);
    for (var i = 0; i < _shapes.length; i++) {
      final x = (i - 1) * _spacing;
      final phase = (t - i * _stagger) % 1;
      final groundRect = Rect.fromCenter(
        center: Offset(x, _groundY),
        width: _groundSize.width,
        height: _groundSize.height,
      );
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          groundRect,
          Radius.circular(_groundSize.height / 2),
        ),
        ground,
      );

      final breath = 0.5 - 0.5 * math.cos(phase * 2 * math.pi);
      solid.color = color.withValues(
        alpha: color.a * fade * (still ? 0.4 + 0.6 * breath : 1),
      );
      canvas.save();
      canvas.translate(x, _shapeY - (still ? 0 : _height(phase) * _hop));
      canvas.scale(_shapeRadius);
      canvas.drawPath(_shapes[i], solid);
      canvas.restore();
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_RelayPainter oldDelegate) =>
      oldDelegate.progress != progress ||
      oldDelegate.color != color ||
      oldDelegate.still != still;
}

/// The determinate or two-segment indeterminate MD3 pill progress indicator.
class M3LoadingProgressBar extends StatefulWidget {
  const M3LoadingProgressBar({
    super.key,
    this.value,
    this.backgroundColor,
    this.color,
    this.valueColor,
    this.minHeight = 4,
    this.semanticsLabel,
    this.semanticsValue,
    this.borderRadius,
  });

  final double? value;
  final Color? backgroundColor;
  final Color? color;
  final Animation<Color>? valueColor;
  final double minHeight;
  final String? semanticsLabel;
  final String? semanticsValue;
  final BorderRadiusGeometry? borderRadius;

  @override
  State<M3LoadingProgressBar> createState() => _M3LoadingProgressBarState();
}

class _M3LoadingProgressBarState extends State<M3LoadingProgressBar>
    with SingleTickerProviderStateMixin {
  static const Duration _indeterminate = Duration(milliseconds: 1800);

  late final AnimationController _progress = AnimationController(
    vsync: this,
    duration: _indeterminate,
  );

  @override
  void initState() {
    super.initState();
    if (widget.value == null) _progress.repeat();
  }

  @override
  void didUpdateWidget(covariant M3LoadingProgressBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value == null && !_progress.isAnimating) {
      _progress.repeat();
    } else if (widget.value != null && _progress.isAnimating) {
      _progress.stop();
    }
  }

  @override
  void dispose() {
    _progress.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final value = widget.value?.clamp(0.0, 1.0);
    final height = widget.minHeight;
    final indicator = SizedBox(
      width: double.infinity,
      height: height,
      child: CustomPaint(
        painter: _ProgressBarPainter(
          track: widget.backgroundColor ?? scheme.secondaryContainer,
          fill: widget.valueColor?.value ?? widget.color ?? scheme.primary,
          value: value,
          textDirection: Directionality.of(context),
          progress: _progress,
        ),
      ),
    );
    final radius = widget.borderRadius ?? BorderRadius.circular(height / 2);
    return Semantics(
      label: widget.semanticsLabel,
      value:
          widget.semanticsValue ??
          (value == null ? null : '${(value * 100).round()}%'),
      child: RepaintBoundary(
        child: ClipRRect(borderRadius: radius, child: indicator),
      ),
    );
  }
}

class _ProgressBarPainter extends CustomPainter {
  _ProgressBarPainter({
    required this.track,
    required this.fill,
    required this.value,
    required this.textDirection,
    required this.progress,
  }) : super(repaint: value == null ? progress : null);

  static const double _durationMs = 1800;
  static const Interval _line1Head = Interval(
    0,
    750 / _durationMs,
    curve: Cubic(0.2, 0, 0.8, 1),
  );
  static const Interval _line1Tail = Interval(
    333 / _durationMs,
    (333 + 750) / _durationMs,
    curve: Cubic(0.4, 0, 1, 1),
  );
  static const Interval _line2Head = Interval(
    1000 / _durationMs,
    (1000 + 567) / _durationMs,
    curve: Cubic(0, 0, 0.65, 1),
  );
  static const Interval _line2Tail = Interval(
    1267 / _durationMs,
    (1267 + 533) / _durationMs,
    curve: Cubic(0.1, 0, 0.45, 1),
  );

  final Color track;
  final Color fill;
  final double? value;
  final TextDirection textDirection;
  final Animation<double> progress;

  void _drawPill(
    Canvas canvas,
    Size size,
    double start,
    double end,
    Color color,
  ) {
    if (end - start <= 0) return;
    final ltr = textDirection == TextDirection.ltr;
    final left = (ltr ? start : 1 - end) * size.width;
    final right = (ltr ? end : 1 - start) * size.width;
    final radius = size.height / 2;
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTRB(left, 0, right, size.height),
        Radius.circular(radius),
      ),
      Paint()..color = color,
    );
  }

  @override
  void paint(Canvas canvas, Size size) {
    _drawPill(canvas, size, 0, 1, track);
    final value = this.value;
    if (value != null) {
      _drawPill(canvas, size, 0, value, fill);
      return;
    }
    final t = progress.value;
    _drawPill(
      canvas,
      size,
      _line1Tail.transform(t),
      _line1Head.transform(t),
      fill,
    );
    _drawPill(
      canvas,
      size,
      _line2Tail.transform(t),
      _line2Head.transform(t),
      fill,
    );
  }

  @override
  bool shouldRepaint(_ProgressBarPainter oldDelegate) =>
      oldDelegate.track != track ||
      oldDelegate.fill != fill ||
      oldDelegate.value != value ||
      oldDelegate.textDirection != textDirection;
}

class M3LoadingPane extends StatelessWidget {
  const M3LoadingPane({super.key, this.size = 128});

  final double size;

  @override
  Widget build(BuildContext context) =>
      Center(child: M3LoadingIndicator.page(size: size));
}

class M3LoadingOverlay extends StatelessWidget {
  const M3LoadingOverlay({super.key});

  @override
  Widget build(BuildContext context) => const M3LoadingPane(size: 128);
}

class M3LoadingFooter extends StatelessWidget {
  const M3LoadingFooter({super.key});

  @override
  Widget build(BuildContext context) =>
      const Center(child: M3LoadingIndicator(size: 24));
}
