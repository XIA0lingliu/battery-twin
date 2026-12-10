(function () {
  "use strict";

  const font = '12px "Microsoft YaHei", "PingFang SC", sans-serif';
  const tickFont = '11px ui-monospace, Consolas, monospace';
  const palette = ["#1769aa", "#b14716", "#087755", "#7750a3", "#a42e60"];
  const plotColors = {
    bg: "#fff", grid: "#e6edf3", axis: "#9baebd", label: "#526575", crosshair: "#627889",
    actual: "#1769aa", future: "#087755", model: "#b14716", baseline: "#7750a3", threshold: "#a42e60",
    charge: "#49cbb0", limit: "#a0443b",
  };
  const gridColors = {
    bg: "#08182b", grid: "#304965", axis: "#789cbb", label: "#b6cee3", crosshair: "#9dcced",
    model: "#63ccff", limit: "#ff9b99", threshold: "#ff9b99",
  };
  const finite = Number.isFinite;
  const maxPlotPoints = 360;
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  const customColor = /^--[\w-]+$/;
  const joins = (previous, point) => previous && previous.y !== null && point.y !== null && !point.gapBefore;

  function validColor(value) {
    return typeof value === "string" && !/\bvar\s*\(|^(inherit|initial|unset|revert(-layer)?)$/i.test(value)
      && CSS.supports("color", value);
  }

  function resolveColor(style, value, fallback) {
    if (typeof value !== "string") return fallback;
    const color = customColor.test(value) ? style.getPropertyValue(value).trim() : value;
    if (/^currentcolor$/i.test(color)) return style.color;
    return validColor(color) ? color : fallback;
  }

  function lowerBound(items, x, getX = value => value, left = 0, right = items.length) {
    while (left < right) {
      const middle = (left + right) >>> 1;
      if (getX(items[middle]) < x) left = middle + 1;
      else right = middle;
    }
    return left;
  }

  function nearest(items, x, first = 0, last = items.length - 1) {
    const right = lowerBound(items, x, undefined, first, last + 1);
    if (right === first) return first;
    if (right > last || x - items[right - 1] <= items[right] - x) return right - 1;
    return right;
  }

  function pointerValue([min, max], ratio) {
    if (ratio === 1) return max;
    const span = max - min;
    return finite(span) ? Math.min(max, min + span * ratio) : min * (1 - ratio) + max * ratio;
  }

  function pointerBins(xs, domain) {
    // Power-of-two bins keep their boundaries exact in the pointer ratio.
    const count = 2 ** Math.ceil(Math.log2(xs.length));
    const bins = new Uint32Array(count + 1);
    let index = 0;
    for (let bin = 1; bin <= count; bin++) {
      const x = pointerValue(domain, bin / count);
      while (index + 1 < xs.length && x - xs[index] > xs[index + 1] - x) index++;
      bins[bin] = index;
    }
    return bins;
  }

  function validDomain(domain) {
    return Array.isArray(domain) && finite(domain[0]) && finite(domain[1]) && domain[0] < domain[1];
  }

  function dataDomain(min, max, padding) {
    if (min < max && !padding) return [min, max];
    const pad = min === max ? Math.max(Math.abs(min) * 0.05, 0.001) : (max - min) * padding;
    return [finite(min - pad) ? min - pad : min, finite(max + pad) ? max + pad : max];
  }

  function fraction(value, domain) {
    const [min, max] = domain;
    const span = max - min;
    if (!finite(span)) return (value / 2 - min / 2) / (max / 2 - min / 2);
    return (value - min) / span;
  }

  function tickStep(raw) {
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 2.5, 5, 10].find(value => value >= raw / magnitude) * magnitude;
  }

  function ticks(domain, count) {
    const [min, max] = domain;
    const step = tickStep((max - min) / count);
    if (!finite(step) || !step) return [min, max];
    const values = [];
    const start = Math.ceil(min / step - 1e-10);
    for (let i = 0; i <= count + 1; i++) {
      const value = (start + i) * step;
      if (value > max + step * 1e-10) break;
      if (value >= min - step * 1e-10 && value !== values.at(-1)) values.push(value);
    }
    return values.length >= 2 ? values : [min, max];
  }

  function digits(value) {
    return Number.isInteger(value) ? clamp(value, 0, 15) : undefined;
  }

  function format(value, precision) {
    const absolute = Math.abs(value);
    if (absolute >= 1e10 || (absolute && absolute < 1e-6)) {
      return value.toExponential(precision ?? 5).replace(/\.?0+e/, "e");
    }
    return precision === undefined ? String(Number(value.toPrecision(12))) : String(Number(value.toFixed(precision)));
  }

  function labels(values, precision) {
    let result = values.map(value => format(value, precision));
    if (new Set(result).size < values.length) result = values.map(value => String(value));
    return result;
  }

  function withUnit(label, unit) {
    return label && unit ? `${label}（${unit}）` : label || unit;
  }

  function swatch(className, series) {
    const node = document.createElement("span");
    node.className = className;
    node.setAttribute("aria-hidden", "true");
    const color = customColor.test(series.color) ? `var(${series.color}, ${series.fallbackColor})` : series.color;
    node.style.setProperty("--swatch-color", color);
    node.style.background = series.dashed
      ? `repeating-linear-gradient(90deg, ${color} 0 5px, transparent 5px 8px)`
      : color;
    return node;
  }

  function normalize(series, index, tooltipOnly = false) {
    const points = [];
    const values = new Map();
    let gapBefore = false;
    for (let i = 0; i < (series.x?.length ?? 0); i++) {
      if (!finite(series.x[i])) {
        gapBefore = true;
        continue;
      }
      const y = finite(series.y?.[i]) ? series.y[i] : null;
      values.set(series.x[i], y);
      if (!tooltipOnly) points.push({ x: series.x[i], y, gapBefore });
      gapBefore = false;
    }
    points.sort((a, b) => a.x - b.x);
    const colorKey = typeof series.color === "string" && series.color.startsWith("--plot-") && series.color.slice(7);
    const fallbackColor = Object.hasOwn(plotColors, colorKey) ? plotColors[colorKey] : palette[index % palette.length];
    const color = typeof series.color === "string" && (customColor.test(series.color) || validColor(series.color))
      ? series.color : fallbackColor;
    return {
      points,
      values,
      firstValueX: points.find(point => point.y !== null)?.x ?? Infinity,
      lastValueX: points.findLast(point => point.y !== null)?.x ?? -Infinity,
      name: String(series.name ?? `曲线 ${index + 1}`),
      color,
      fallbackColor,
      dashed: Boolean(series.dashed),
      unit: typeof series.unit === "string" ? series.unit : undefined,
      digits: digits(series.digits),
      signed: series.signed === true,
      width: finite(series.width) ? clamp(series.width, 0.75, 8) : 2,
      glow: series.glow === true,
      endLabel: typeof series.endLabel === "string" ? series.endLabel.trim() : "",
      visible: true,
    };
  }

  function samplePoints(points, [left, right], annotations, limits) {
    if (points.length <= maxPlotPoints) return points;
    const getX = point => point.x;
    const first = Math.max(0, lowerBound(points, left, getX) - 1);
    let last = lowerBound(points, right, getX);
    while (last < points.length && points[last].x === right) last++;
    last = Math.min(points.length - 1, last);
    if (last - first + 1 <= maxPlotPoints) return points.slice(first, last + 1);

    const mandatory = new Set([first, last]);
    let firstValue = first;
    while (firstValue <= last && points[firstValue].y === null) firstValue++;
    if (firstValue > last) return [];
    let lastValue = last;
    while (points[lastValue].y === null) lastValue--;
    mandatory.add(firstValue);
    mandatory.add(lastValue);
    for (const note of annotations) {
      if (note.x < left || note.x > right || mandatory.size > maxPlotPoints - 2) continue;
      const index = lowerBound(points, note.x, getX, first, last + 1);
      if (index <= last) mandatory.add(index);
      if (index > first && points[index]?.x !== note.x) mandatory.add(index - 1);
    }

    const boundaries = new Set();
    for (let i = first + 1; i <= last && mandatory.size + boundaries.size <= maxPlotPoints; i++) {
      const previous = points[i - 1];
      const point = points[i];
      const connected = joins(previous, point);
      const crossesLimit = connected && limits.some(limit => {
        const from = limit.values.get(previous.x);
        const to = limit.values.get(point.x);
        return finite(from) && finite(to) && Math.sign(previous.y - from) !== Math.sign(point.y - to);
      });
      if (connected && !crossesLimit) continue;
      if (previous.y !== null && !mandatory.has(i - 1)) boundaries.add(i - 1);
      if (point.y !== null && !mandatory.has(i)) boundaries.add(i);
    }
    // If there are too many boundaries, the drawing still breaks across every skipped gap.
    if (mandatory.size + boundaries.size <= maxPlotPoints) {
      for (const index of boundaries) mandatory.add(index);
    }

    const remaining = maxPlotPoints - mandatory.size;
    const available = last - first + 1 - mandatory.size;
    const sampled = [];
    let candidate = 0;
    let slot = 1;
    let broken = false;
    for (let i = first; i <= last; i++) {
      const point = points[i];
      broken ||= i > first && !joins(points[i - 1], point);
      if (!mandatory.has(i)) {
        if (slot > remaining || candidate++ !== Math.round(slot * (available + 1) / (remaining + 1)) - 1) continue;
        slot++;
      }
      sampled.push(broken && !point.gapBefore ? { ...point, gapBefore: true } : point);
      broken = false;
    }
    return sampled;
  }

  function zeroScale(domain, count) {
    const extent = Math.max(Math.abs(domain[0]), Math.abs(domain[1]));
    const pairs = Math.max(1, Math.floor(count / 2));
    const step = tickStep(extent / pairs);
    const limit = step * pairs;
    if (!finite(limit) || limit < extent) return { domain: [-extent, extent], ticks: [-extent, 0, extent] };
    return {
      domain: [-limit, limit],
      ticks: Array.from({ length: pairs * 2 + 1 }, (_, i) => (i - pairs) * step),
    };
  }

  function crossesViewport(points, [left, right], [bottom, top]) {
    return points.some((point, index) => {
      const previous = points[index - 1];
      if (!previous || point.gapBefore || previous.y === null || point.y === null ||
          point.x < left || previous.x > right) return false;
      if (previous.x === point.x) {
        return Math.min(previous.y, point.y) <= top && Math.max(previous.y, point.y) >= bottom;
      }
      const domain = [previous.x, point.x];
      const from = fraction(Math.max(left, previous.x), domain);
      const to = fraction(Math.min(right, point.x), domain);
      const y1 = previous.y * (1 - from) + point.y * from;
      const y2 = previous.y * (1 - to) + point.y * to;
      return Math.min(y1, y2) <= top && Math.max(y1, y2) >= bottom;
    });
  }

  function overlaps(a, b) {
    return a.x < b.x + b.width + 2 && b.x < a.x + a.width + 2 &&
      a.y < b.y + b.height + 2 && b.y < a.y + a.height + 2;
  }

  function crossesLabel({ ax, ay, bx, by, margin }, box) {
    const left = box.x - margin;
    const right = box.x + box.width + margin;
    const top = box.y - margin;
    const bottom = box.y + box.height + margin;
    if (bx < left || ax > right || Math.max(ay, by) < top || Math.min(ay, by) > bottom) return false;
    if (ax === bx) return true;
    const from = ay + (by - ay) * (Math.max(left, ax) - ax) / (bx - ax);
    const to = ay + (by - ay) * (Math.min(right, bx) - ax) / (bx - ax);
    return Math.min(from, to) <= bottom && Math.max(from, to) >= top;
  }

  class BatteryChart {
    constructor(canvas, tooltip, legend, { onCursor } = {}) {
      this.canvas = canvas;
      this.tooltip = tooltip;
      this.legend = legend;
      this.onCursor = onCursor;
      this.ctx = canvas.getContext("2d");
      this.base = document.createElement("canvas");
      this.baseCtx = this.base.getContext("2d");
      this.events = new AbortController();
      this.frame = null;
      this.selected = null;
      this.input = null;
      this.paintedSelection = null;
      this.paintedLocal = false;
      this.cursorXs = [];
      this.series = [];
      this.tooltipSeries = [];
      this.dirty = true;
      this.status = document.createElement("span");
      this.status.setAttribute("role", "status");
      this.status.setAttribute("aria-atomic", "true");
      this.status.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
      canvas.after(this.status);
      canvas.tabIndex = 0;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight Home End Escape");
      canvas.setAttribute("aria-label", "折线图。当前范围暂无数据");
      canvas.style.width ||= "100%";
      canvas.style.aspectRatio ||= "2 / 1";
      tooltip.setAttribute("aria-hidden", "true");
      tooltip.style.position = "absolute";
      tooltip.style.pointerEvents = "none";
      tooltip.style.boxSizing = "border-box";
      tooltip.style.overflow = "hidden";
      tooltip.style.overflowWrap = "anywhere";
      tooltip.style.width = "max-content";
      this.hideTooltip();

      const options = { signal: this.events.signal };
      canvas.addEventListener("pointermove", event => {
        if (event.pointerType !== "touch") this.queuePointer(event);
      }, options);
      canvas.addEventListener("pointerdown", event => {
        if (event.button === 0) this.queuePointer(event);
      }, options);
      canvas.addEventListener("pointerleave", event => {
        if (event.pointerType === "touch") return;
        this.pointer = null;
        if (this.input === "pointer") this.clearCursor();
      }, options);
      canvas.addEventListener("pointercancel", () => {
        this.pointer = null;
        if (this.input === "pointer") this.clearCursor();
      }, options);
      canvas.addEventListener("keydown", event => this.handleKey(event), options);
      canvas.addEventListener("blur", () => {
        if (this.input === "keyboard") this.clearCursor();
      }, options);
      legend.addEventListener("click", event => {
        const series = this.series.find(item => item.button.contains(event.target));
        if (!series || (series.visible && this.series.filter(item => item.visible).length === 1)) return;
        series.visible = !series.visible;
        series.button.setAttribute("aria-pressed", String(series.visible));
        this.refresh();
      }, options);
      window.addEventListener("resize", () => this.refresh(), options);
      this.observer = new ResizeObserver(() => this.refresh());
      this.observer.observe(canvas);
      this.schedule();
    }

    setData(config) {
      if (this.events.signal.aborted) return;
      this.config = config ?? {};
      this.presentation = this.config.presentation === true;
      this.series = Array.isArray(this.config.series)
        ? this.config.series.filter(Boolean).map((series, index) => normalize(series, index)) : [];
      this.tooltipSeries = Array.isArray(this.config.tooltipSeries)
        ? this.config.tooltipSeries.filter(Boolean).map((series, index) => normalize(series, index, true)) : [];
      this.annotations = Array.isArray(this.config.annotations) ? this.config.annotations.filter(note =>
        note && finite(note.x) && typeof note.label === "string" &&
        (note.type === "vertical" || (note.type === "point" && finite(note.y)))) : [];
      this.xTitle = withUnit(this.config.xLabel, this.config.xUnit);
      this.yTitle = withUnit(this.config.yLabel, this.config.yUnit);
      this.xDigits = digits(this.config.xDigits);
      this.yDigits = digits(this.config.yDigits);
      this.legend.replaceChildren(...this.series.map(series => {
        const button = document.createElement("button");
        button.className = "legend-item";
        button.type = "button";
        button.setAttribute("aria-pressed", "true");
        button.append(swatch("legend-swatch", series), document.createTextNode(series.name));
        series.button = button;
        return button;
      }));
      this.cursorXs = [];
      this.setCursor(null);
      this.refresh();
    }

    setCursor(x) {
      if (this.events.signal.aborted) return;
      this.pointer = null;
      this.updateCursor(finite(x) ? x : null, null, false);
      this.schedule();
    }

    refresh() {
      this.dirty = true;
      this.schedule();
    }

    schedule() {
      if (this.frame !== null || this.events.signal.aborted) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        const redraw = this.dirty;
        if (redraw) {
          this.dirty = false;
          this.drawBase();
        }
        if (this.pointer) this.readPointer();
        if (redraw || this.paintedSelection !== this.selected || this.paintedLocal !== Boolean(this.input)) this.paint();
      });
    }

    queuePointer(event) {
      this.pointer = { x: event.clientX, y: event.clientY };
      this.schedule();
    }

    readPointer() {
      const pointer = this.pointer;
      this.pointer = null;
      const plot = this.plot;
      if (!plot || !this.cursorXs.length) return;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (pointer.x - rect.left) * plot.width / rect.width;
      const y = (pointer.y - rect.top) * plot.height / rect.height;
      if (x < plot.left || x > plot.right || y < plot.top || y > plot.bottom) {
        if (this.input) this.updateCursor(null, null);
        return;
      }
      const ratio = (x - plot.left) / (plot.right - plot.left);
      const bins = plot.pointerBins;
      const count = bins.length - 1;
      const bin = Math.min(count - 1, Math.floor(ratio * count));
      const first = bins[bin];
      const last = bins[bin + 1];
      // A crowded bin can contain several distinct nearest-point intervals.
      const index = first === last ? first : nearest(this.cursorXs, pointerValue(plot.xDomain, ratio), first, last);
      this.updateCursor(this.cursorXs[index], "pointer");
    }

    handleKey(event) {
      if (event.key === "Escape") {
        if (this.selected === null && !this.pointer) return;
        event.preventDefault();
        this.clearCursor();
        return;
      }
      if (!this.cursorXs.length || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const last = this.cursorXs.length - 1;
      const current = this.selected === null ? null : nearest(this.cursorXs, this.selected);
      let next = 0;
      if (event.key === "End") next = last;
      if (event.key === "ArrowRight") next = current === null ? 0 : Math.min(last, current + 1);
      if (event.key === "ArrowLeft") next = current === null ? last : Math.max(0, current - 1);
      this.pointer = null;
      this.updateCursor(this.cursorXs[next], "keyboard");
      this.schedule();
    }

    clearCursor() {
      this.pointer = null;
      this.updateCursor(null, null);
      this.schedule();
    }

    updateCursor(value, input, notify = true) {
      const changed = this.selected !== value;
      if (!changed && this.input === input) return;
      const wasLocal = Boolean(this.input);
      this.selected = value;
      this.input = input;
      if (input === "keyboard") this.status.textContent = this.readout(value).map(row => row.text).join("，");
      else this.status.textContent = "";
      if (notify && (value === null ? changed : changed || !wasLocal)) this.onCursor?.(value);
    }

    hideTooltip() {
      this.tooltip.hidden = true;
      this.tooltip.style.display = "none";
      this.tooltip.replaceChildren();
    }

    drawBase() {
      const width = this.canvas.clientWidth;
      const height = this.canvas.clientHeight;
      this.plot = null;
      this.cursorXs = [];
      if (!width || !height || !this.ctx || !this.baseCtx) return;
      const scale = Math.min(window.devicePixelRatio || 1, 3, 4096 / width, 4096 / height,
        Math.sqrt(4_000_000 / (width * height)));
      const pixelWidth = Math.max(1, Math.floor(width * scale));
      const pixelHeight = Math.max(1, Math.floor(height * scale));
      for (const surface of [this.canvas, this.base]) {
        if (surface.width !== pixelWidth) surface.width = pixelWidth;
        if (surface.height !== pixelHeight) surface.height = pixelHeight;
      }
      const ctx = this.baseCtx;
      const style = getComputedStyle(this.canvas);
      const gridTheme = this.canvas.closest("[data-theme]")?.dataset.theme === "grid";
      const theme = {};
      for (const key of ["bg", "grid", "axis", "label", "crosshair", "threshold"]) {
        const fallback = (gridTheme && gridColors[key]) || plotColors[key];
        theme[key] = resolveColor(style, `--plot-${key}`, fallback);
      }
      this.theme = theme;
      ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
      ctx.fillStyle = theme.bg;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = theme.label;
      ctx.font = font;

      const { xDomain, yDomain: rawYDomain } = this.domains();
      const axisLabel = [this.yTitle, this.xTitle].filter(Boolean).join("，");
      if (!xDomain || !rawYDomain) {
        this.canvas.setAttribute("aria-label", "折线图。当前范围暂无数据");
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("当前范围暂无数据", width / 2, height / 2, width);
        return;
      }
      this.canvas.setAttribute("aria-label", `${axisLabel || "折线图"}。使用左右方向键查看数据，按 Escape 关闭读数`);
      const tickCount = this.presentation ? clamp(Math.floor((height - 36) / 52), 2, 4)
        : clamp(Math.floor((height - 50) / 42), 2, 6);
      const zero = this.config.zeroLine ? zeroScale(rawYDomain, tickCount) : null;
      const yDomain = zero?.domain ?? rawYDomain;
      const yTicks = zero?.ticks ?? ticks(yDomain, tickCount);
      const yLabels = labels(yTicks, this.yDigits);
      let left = Math.min(width * 0.42, 80);
      const yLabelInset = this.yTitle ? (this.presentation ? 25 : 31) : 8;
      if (this.presentation) {
        ctx.font = tickFont;
        const labelWidth = Math.max(...yLabels.map(label => ctx.measureText(label).width));
        left = Math.min(width * 0.30, Math.ceil(labelWidth) + yLabelInset + 2);
      }
      const right = width - (this.presentation ? 9 : 16);
      const originSlot = this.annotations.some(note => note.type === "vertical" && note.label &&
        note.x >= xDomain[0] && note.x <= xDomain[1]);
      let top = originSlot ? 33 : (this.presentation ? 10 : 13);
      const bottomInset = this.xTitle ? (this.presentation ? 34 : 42) : (this.presentation ? 22 : 26);
      let bottom = height - bottomInset;
      const xAxisY = bottom;
      if (right <= left || bottom <= top) return;

      const project = (value, domain) => clamp(fraction(value, domain), -10000, 10001);
      const x = value => left + project(value, xDomain) * (right - left);
      const y = value => bottom - project(value, yDomain) * (bottom - top);
      const bins = pointerBins(this.cursorXs, xDomain);
      const setPlot = () => {
        this.plot = { left, right, top, bottom, xAxisY, width, height, x, y, xDomain, yDomain, pointerBins: bins };
      };
      setPlot();
      const trend = this.series.find(series => series.visible && !series.dashed &&
        series.color !== "--plot-limit" && series.color !== "--plot-threshold");
      const limits = this.series.filter(series => series.visible &&
        (series.color === "--plot-limit" || series.color === "--plot-threshold"));
      for (const series of this.series) {
        if (series.visible) {
          series.drawPoints = samplePoints(series.points, xDomain, this.annotations, series === trend ? limits : []);
        }
        const fallback = gridTheme && series.color.startsWith("--plot-") && gridColors[series.color.slice(7)];
        series.plotColor = resolveColor(style, series.color, fallback || series.fallbackColor);
        const activeLimit = series.visible && series.dashed && series.color === "--plot-limit" &&
          trend?.points.some(point => {
            if (point.y === null || point.x < xDomain[0] || point.x > xDomain[1]) return false;
            const limit = series.values.get(point.x);
            return finite(limit) && point.y <= limit + Math.abs(limit) * 0.05;
          });
        series.strokeColor = activeLimit ? resolveColor(style, "--plot-limit-active", series.plotColor) : series.plotColor;
        series.strokeWidth = activeLimit ? Math.min(8, series.width + 1) :
          gridTheme && series === trend && this.canvas.id !== "station-chart"
            ? Math.max(2.5, series.width) : series.width;
        series.dash = series.dashed ? (activeLimit ? [7, 5] : [6, 4]) : [];
      }
      let notes = this.annotationLayout(style);
      const aboveBand = notes.some(note => note.point && note.label && !note.box && note.placement !== "below");
      const belowBand = notes.some(note => note.point && note.label && !note.box && note.placement === "below");
      const band = 25;
      if ((aboveBand || belowBand) && bottom - top >= 35 + band * (Number(aboveBand) + Number(belowBand))) {
        if (aboveBand) top += band;
        if (belowBand) bottom -= band;
        setPlot();
        notes = this.annotationLayout(style, aboveBand, belowBand);
      }
      this.drawTrendArea(trend, style, gridTheme);
      this.drawAxes(yTicks, yLabels, yLabelInset, gridTheme);
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, right - left, bottom - top);
      ctx.clip();
      for (const series of this.series) {
        if (series.visible) this.drawSeries(series);
      }
      ctx.restore();
      this.drawAnnotations(notes);
      this.drawEndLabels();
    }

    domains() {
      const config = this.config ?? {};
      const fixedX = validDomain(config.xDomain) ? config.xDomain : null;
      const fixedY = validDomain(config.yDomain) ? config.yDomain : null;
      let xMin = Infinity;
      let xMax = -Infinity;
      let yMin = Infinity;
      let yMax = -Infinity;
      let hasVisiblePoint = false;
      const xs = new Set();
      for (const series of this.series) {
        if (!series.visible) continue;
        for (const point of series.points) {
          if (fixedX && (point.x < fixedX[0] || point.x > fixedX[1])) continue;
          xs.add(point.x);
          xMin = Math.min(xMin, point.x);
          xMax = Math.max(xMax, point.x);
          if (point.y === null) continue;
          yMin = Math.min(yMin, point.y);
          yMax = Math.max(yMax, point.y);
          hasVisiblePoint ||= !fixedY || (point.y >= fixedY[0] && point.y <= fixedY[1]);
        }
      }
      const xDomain = fixedX ?? dataDomain(xMin, xMax, 0);
      if (!finite(yMin) || (!hasVisiblePoint && !this.series.some(series =>
        series.visible && crossesViewport(series.points, xDomain, fixedY)))) {
        if (this.input) this.updateCursor(null, null);
        return {};
      }
      const yDomain = fixedY ?? (config.zeroLine
        ? dataDomain(Math.min(yMin, 0), Math.max(yMax, 0), 0.07) : dataDomain(yMin, yMax, 0.07));
      if (!fixedY && !config.zeroLine && this.annotations.some(note => note.type === "vertical" && note.label &&
        note.x >= xDomain[0] && note.x <= xDomain[1])) {
        const [, upper] = dataDomain(yMin, yMax, 0.12);
        yDomain[1] = upper;
      }
      this.cursorXs = [...xs].sort((a, b) => a - b);
      if (this.input && !xs.has(this.selected)) this.updateCursor(null, null);
      return { xDomain, yDomain };
    }

    drawTrendArea(trend, style, gridTheme) {
      if (!trend) return;
      const ctx = this.baseCtx;
      const { left, right, top, bottom, x, y } = this.plot;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, right - left, bottom - top);
      ctx.clip();
      ctx.beginPath();
      const points = trend.drawPoints;
      for (let index = 1; index < points.length; index++) {
        const previous = points[index - 1];
        const point = points[index];
        if (!joins(previous, point) || previous.x === point.x) continue;
        const from = x(previous.x);
        const to = x(point.x);
        ctx.moveTo(from, y(previous.y));
        ctx.lineTo(to, y(point.y));
        ctx.lineTo(to, bottom);
        ctx.lineTo(from, bottom);
        ctx.closePath();
      }
      const fill = ctx.createLinearGradient(0, top, 0, bottom);
      fill.addColorStop(0, resolveColor(style, "--plot-area-top",
        gridTheme ? "rgba(99, 204, 255, .32)" : "rgba(99, 174, 232, .22)"));
      fill.addColorStop(1, resolveColor(style, "--plot-area-bottom",
        gridTheme ? "rgba(99, 204, 255, .03)" : "rgba(99, 174, 232, .03)"));
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();
    }

    drawAxes(yTicks, yLabels, yLabelInset, gridTheme) {
      const ctx = this.baseCtx;
      const { left, right, top, bottom, xAxisY, width, height, x, y, xDomain, yDomain } = this.plot;
      const xTickCount = this.presentation ? clamp(Math.floor((right - left) / 92), 2, 5)
        : clamp(Math.floor((right - left) / 76), 2, 8);
      const xTicks = ticks(xDomain, xTickCount);
      const xLabels = labels(xTicks, this.xDigits);
      ctx.lineWidth = 1;
      ctx.strokeStyle = this.theme.grid;
      if (gridTheme) ctx.setLineDash([4, 4]);
      ctx.beginPath();
      for (const value of yTicks) {
        const py = clamp(y(value), top, bottom);
        ctx.moveTo(left, py);
        ctx.lineTo(right, py);
      }
      for (const value of xTicks) {
        const px = clamp(x(value), left, right);
        ctx.moveTo(px, top);
        ctx.lineTo(px, bottom);
      }
      ctx.stroke();
      if (gridTheme) ctx.setLineDash([]);
      ctx.strokeStyle = this.theme.axis;
      ctx.lineWidth = gridTheme ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(left, top);
      ctx.lineTo(left, bottom);
      ctx.lineTo(right, bottom);
      ctx.stroke();
      if (this.config.zeroLine && yDomain[0] <= 0 && yDomain[1] >= 0) {
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(left, y(0));
        ctx.lineTo(right, y(0));
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.font = tickFont;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const yLabelWidth = Math.max(8, left - yLabelInset);
      yTicks.forEach((value, index) => {
        ctx.fillText(yLabels[index], left - 7, clamp(y(value), top, bottom), yLabelWidth);
      });
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const tickWidth = Math.min(105, (right - left) / (xTicks.length - 1) * 0.88);
      xTicks.forEach((value, index) => {
        const half = Math.min(ctx.measureText(xLabels[index]).width, tickWidth) / 2;
        ctx.fillText(xLabels[index], clamp(x(value), half, width - half), xAxisY + 6, tickWidth);
      });
      ctx.font = font;
      if (this.xTitle) ctx.fillText(this.xTitle, (left + right) / 2, height - 15, right - left);
      if (this.yTitle) {
        ctx.save();
        ctx.translate(this.presentation ? 10 : 13, (top + bottom) / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.textBaseline = "middle";
        ctx.fillText(this.yTitle, 0, 0, bottom - top);
        ctx.restore();
      }
    }

    drawSeries(series) {
      const ctx = this.baseCtx;
      const { x, y, xDomain, yDomain } = this.plot;
      const isolated = [];
      ctx.strokeStyle = series.strokeColor;
      ctx.fillStyle = series.plotColor;
      ctx.lineWidth = series.strokeWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.setLineDash(series.dash);
      ctx.beginPath();
      series.drawPoints.forEach((point, index, points) => {
        if (point.y === null) return;
        const previous = points[index - 1];
        const next = points[index + 1];
        const connected = joins(previous, point);
        if (connected) ctx.lineTo(x(point.x), y(point.y));
        else ctx.moveTo(x(point.x), y(point.y));
        if (!connected && (!next || next.y === null || next.gapBefore) &&
            point.x >= xDomain[0] && point.x <= xDomain[1] && point.y >= yDomain[0] && point.y <= yDomain[1]) {
          isolated.push(point);
        }
      });
      if (series.glow) {
        ctx.save();
        ctx.shadowColor = "rgba(37, 220, 255, 0.38)";
        ctx.shadowBlur = 4 * this.base.width / this.plot.width;
      }
      ctx.stroke();
      for (const point of isolated) {
        ctx.beginPath();
        ctx.arc(x(point.x), y(point.y), Math.max(2, series.width / 2), 0, Math.PI * 2);
        ctx.fill();
      }
      if (series.glow) ctx.restore();
    }

    drawEndLabels() {
      const ctx = this.baseCtx;
      const { left, right, top, bottom, x, y, xDomain, yDomain } = this.plot;
      const padding = 4;
      const height = 18;
      const maxTextWidth = right - left - 4 - padding * 2;
      if (maxTextWidth <= 0 || bottom - top < height + 4) return;
      ctx.save();
      ctx.font = font;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      for (const series of this.series) {
        if (!series.visible || !series.endLabel) continue;
        const end = series.points.findLast(point => point.y !== null);
        if (!end || end.x < xDomain[0] || end.x > xDomain[1] || end.y < yDomain[0] || end.y > yDomain[1]) continue;
        const px = x(end.x);
        const py = y(end.y);
        const textWidth = Math.min(ctx.measureText(series.endLabel).width, maxTextWidth);
        const width = textWidth + padding * 2;
        const gap = Math.ceil(series.strokeWidth / 2) + 3;
        const labelX = clamp(px - width, left + 2, right - width - 2);
        const above = py - height - gap;
        const labelY = clamp(above >= top + 2 ? above : py + gap, top + 2, bottom - height - 2);
        ctx.fillStyle = this.theme.bg;
        ctx.fillRect(labelX, labelY, width, height);
        ctx.fillStyle = series.strokeColor;
        ctx.fillText(series.endLabel, labelX + padding, labelY + height / 2, textWidth);
      }
      ctx.restore();
    }

    annotationLayout(style, aboveBand = false, belowBand = false) {
      const ctx = this.baseCtx;
      const { left, right, top, bottom, x, y, xDomain, yDomain } = this.plot;
      const notes = [];
      for (const note of this.annotations) {
        if (note.x < xDomain[0] || note.x > xDomain[1]) continue;
        const point = note.type === "point";
        if (point && (note.y < yDomain[0] || note.y > yDomain[1])) continue;
        const px = x(note.x);
        const py = point ? y(note.y) : top;
        const previous = point && notes.findLast(item => item.point && Math.hypot(item.px - px, item.py - py) < 7);
        notes.push({
          px, py, point, label: note.label, placement: note.placement,
          radius: finite(note.radius) ? clamp(note.radius, 1, 16) : previous ? previous.radius + 3 : 4.5,
          ring: typeof note.ring === "boolean" ? note.ring : Boolean(previous),
          strokeColor: resolveColor(style, note.strokeColor, this.theme.bg),
          strokeWidth: finite(note.strokeWidth) ? clamp(note.strokeWidth, 0, 4) : 1,
          color: resolveColor(style, note.color, this.theme.threshold),
        });
      }
      if (!notes.length) return notes;

      const padding = 5;
      const labelHeight = 18;
      const occupied = notes.filter(note => note.point).map(({ px, py, radius, ring, strokeWidth }) => {
        const margin = radius + Math.max(1.5, (ring ? 0.75 : 0) + strokeWidth / (ring ? 1 : 2));
        return { x: px - margin, y: py - margin, width: margin * 2, height: margin * 2 };
      });
      const strokes = [];
      if (notes.some(note => note.point && note.label)) {
        for (const series of this.series) {
          if (!series.visible) continue;
          const margin = series.strokeWidth / 2 + 2;
          series.drawPoints.forEach((point, index, points) => {
            if (point.y === null) return;
            const previous = points[index - 1];
            const connected = joins(previous, point);
            const next = points[index + 1];
            if (connected && point.x >= xDomain[0] && previous.x <= xDomain[1]) {
              strokes.push({ ax: x(previous.x), ay: y(previous.y), bx: x(point.x), by: y(point.y), margin });
            } else if (!connected && (!next || next.y === null || next.gapBefore) &&
              point.x >= xDomain[0] && point.x <= xDomain[1] && point.y >= yDomain[0] && point.y <= yDomain[1]) {
              strokes.push({ ax: x(point.x), ay: y(point.y), bx: x(point.x), by: y(point.y), margin });
            }
          });
        }
      }
      ctx.font = font;
      for (const note of notes) {
        const maxWidth = right - left - 4 - padding * 2;
        if (!note.label || maxWidth <= 0) continue;
        const width = Math.min(ctx.measureText(note.label).width, maxWidth) + padding * 2;
        const boxAt = (shift, row) => ({
          x: clamp(note.px + shift - width / 2, left + 2, right - width - 2),
          y: row, width, height: labelHeight,
        });
        const available = box => occupied.every(other => !overlaps(box, other));
        if (!note.point) {
          note.box = [0, width + 4, -width - 4].map(shift => boxAt(shift, 5)).find(available);
        } else {
          const sides = note.placement === "below" ? [1] : note.placement === "above" ? [-1] : [-1, 1];
          for (const side of sides) {
            const shifts = [-18, -32, -50, -68, 0, 18, 36, 54].map(shift => shift * side);
            for (const gap of [10, 18, 28, 40, 56]) {
              const row = note.py + (side > 0 ? gap : -gap - labelHeight);
              if (row < top + 3 || row + labelHeight > bottom - 3) continue;
              note.box = shifts.map(shift => boxAt(shift, row)).find(box =>
                available(box) && !strokes.some(ink => crossesLabel(ink, box)));
              if (note.box) break;
            }
            if (note.box) break;
            if (side < 0 ? aboveBand : belowBand) {
              const row = side < 0 ? top - labelHeight - 4 : bottom + 5;
              note.box = shifts.map(shift => boxAt(shift, row)).find(available);
              if (note.box) break;
            }
          }
        }
        if (note.box) occupied.push(note.box);
      }
      return notes;
    }

    drawAnnotations(notes) {
      if (!notes.length) return;
      const ctx = this.baseCtx;
      const { top, bottom } = this.plot;
      ctx.save();
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      for (const { px, point, color } of notes) {
        if (point) continue;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(px, top);
        ctx.lineTo(px, bottom);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const { px, py, point, label, box, color } of notes) {
        if (!box) continue;
        const { x, y, width, height } = box;
        ctx.strokeStyle = color;
        if (point) {
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(x + width / 2, py < y ? y : y + height);
          ctx.stroke();
        }
        ctx.fillStyle = this.theme.bg;
        ctx.fillRect(x, y, width, height);
        ctx.strokeRect(x, y, width, height);
        ctx.fillStyle = this.theme.label;
        ctx.fillText(label, x + width / 2, y + height / 2, width - 10);
      }
      for (const { px, py, point, color, radius, ring, strokeColor, strokeWidth } of notes.slice().reverse()) {
        if (!point) continue;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        if (!ring) ctx.fill();
        if (strokeWidth > 0) {
          ctx.lineWidth = ring ? 1.5 + strokeWidth * 2 : strokeWidth;
          ctx.strokeStyle = strokeColor;
          ctx.stroke();
        }
        if (ring) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = color;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    readout(value) {
      const config = this.config;
      const heading = `${config.xLabel ? `${config.xLabel} ` : ""}${format(value, this.xDigits)}${config.xUnit ? ` ${config.xUnit}` : ""}`;
      const rows = [{ text: heading }];
      const addRow = (series, plotted) => {
        const y = series.values.get(value);
        const precision = series.digits ?? this.yDigits;
        const unit = series.unit ?? config.yUnit;
        const label = y == null ? (series.values.has(value) ? "空值" : "无对应数据")
          : `${series.signed ? `${y > 0 ? "+" : ""}${y.toFixed(precision ?? 3)}` : format(y, precision)}${unit ? ` ${unit}` : ""}`;
        rows.push({ text: `${series.name}  ${label}`, series, y: plotted ? y : null });
      };
      for (const series of this.series) {
        if (!series.visible) continue;
        if (this.series.length > 1 && (value < series.firstValueX || value > series.lastValueX)) continue;
        addRow(series, true);
      }
      for (const series of this.tooltipSeries) addRow(series, false);
      return rows;
    }

    paint() {
      const ctx = this.ctx;
      if (ctx && this.baseCtx && this.canvas.clientWidth && this.canvas.clientHeight) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(this.base, 0, 0);
      }
      this.paintedSelection = this.selected;
      this.paintedLocal = Boolean(this.input);
      const plot = this.plot;
      if (!plot || this.selected === null || this.selected < plot.xDomain[0] || this.selected > plot.xDomain[1]) {
        this.hideTooltip();
        return;
      }
      const { width, height, x, y, top, bottom, yDomain } = plot;
      const px = x(this.selected);
      ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
      ctx.lineWidth = 1;
      ctx.strokeStyle = this.theme.crosshair;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(px, top);
      ctx.lineTo(px, bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      if (this.input) this.paintTooltip(px, plot);
      else this.hideTooltip();

      const marker = this.series.find(series => series.visible && series.name === this.config.cursorMarker);
      const markerY = marker?.values.get(this.selected);
      if (markerY != null && markerY >= yDomain[0] && markerY <= yDomain[1]) {
        ctx.beginPath();
        ctx.arc(px, y(markerY), 5.5, 0, Math.PI * 2);
        ctx.fillStyle = marker.plotColor;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = this.theme.bg;
        ctx.stroke();
      }
    }

    paintTooltip(px, plot) {
      const ctx = this.ctx;
      const { y, yDomain } = plot;
      const rows = this.readout(this.selected);
      this.tooltip.replaceChildren(...rows.map(row => {
        const node = document.createElement("div");
        node.className = row.series ? "tooltip-row" : "tooltip-title";
        if (row.series) {
          const label = document.createElement("span");
          label.style.minWidth = "0";
          label.textContent = row.text;
          node.append(swatch("tooltip-swatch", row.series), label);
        } else {
          node.textContent = row.text;
        }
        if (row.y != null && row.y >= yDomain[0] && row.y <= yDomain[1]) {
          ctx.beginPath();
          ctx.arc(px, y(row.y), 3.5, 0, Math.PI * 2);
          ctx.fillStyle = row.series.plotColor;
          ctx.fill();
          ctx.strokeStyle = this.theme.bg;
          ctx.stroke();
        }
        return node;
      }));
      this.positionTooltip(px, plot);
    }

    positionTooltip(px, plot) {
      const tip = this.tooltip;
      const minLeft = this.presentation ? plot.left + 4 : 4;
      const rightEdge = this.presentation ? plot.right : plot.width;
      const bottomEdge = this.presentation ? plot.xAxisY : plot.height;
      tip.style.maxWidth = `${clamp(rightEdge - minLeft - 4, 0, 254)}px`;
      tip.hidden = false;
      tip.style.display = "";
      const canvas = this.canvas.getBoundingClientRect();
      const parent = tip.offsetParent ?? document.documentElement;
      const origin = parent.getBoundingClientRect();
      const offsetX = canvas.left - origin.left - parent.clientLeft + parent.scrollLeft;
      const offsetY = canvas.top - origin.top - parent.clientTop + parent.scrollTop;
      const maxLeft = rightEdge - tip.offsetWidth - 4;
      const anchor = px + tip.offsetWidth + 14 <= rightEdge ? px + 10 : px - tip.offsetWidth - 10;
      tip.style.left = `${offsetX + clamp(anchor, minLeft, Math.max(minLeft, maxLeft))}px`;
      tip.style.top = `${offsetY + clamp(plot.top, 4, Math.max(4, bottomEdge - tip.offsetHeight - 4))}px`;
    }

    destroy() {
      this.events.abort();
      this.observer.disconnect();
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.pointer = null;
      this.updateCursor(null, null, false);
      this.hideTooltip();
      this.legend.replaceChildren();
      this.status.remove();
      this.canvas.removeAttribute("tabindex");
      this.canvas.removeAttribute("aria-keyshortcuts");
      this.base.width = this.base.height = 0;
      this.series = [];
      this.tooltipSeries = [];
      this.cursorXs = [];
    }
  }

  window.BatteryChart = BatteryChart;
}());
