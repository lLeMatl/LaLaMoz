// @ts-check
/* LaLaMoz — Six-Dimensional Interactive Growth Radar
   Zero-dependency, CSP-safe vanilla SVG component with clean separation between:
     1) Pure geometry & immutable selection logic (DOM-free, unit-testable)
     2) Accessible SVG renderer (createElementNS only — no innerHTML)
     3) Self-cancelling RAF interpolation & delegated pointer interaction

   Exposes `window.AOPGrowthRadar` in browsers and `module.exports` in CommonJS/Node
   so the pure layer runs directly under `node` without any build step. */
(function (root) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var instanceSeq = 0;

  /**
   * @typedef {Object} RadarAxis
   * @property {string} id
   * @property {string} label
   * @property {string} [subtitle]
   * @property {SVGElement|null} [iconEl]
   */

  /**
   * @typedef {Object} RadarConfig
   * @property {number} size
   * @property {number} center
   * @property {number} outerRadius
   * @property {number} medallionRadius
   * @property {number} unselectedRatio
   * @property {number} selectedRatio
   * @property {number} bridgeInnerRatio
   * @property {number} bridgeOuterRatio
   * @property {number[]} rings
   * @property {number} durationMs
   */

  /**
   * @typedef {Object} RadarUpdateOptions
   * @property {boolean} [immediate]
   * @property {string|null} [pulseId]
   */

  /**
   * @typedef {Object} RadarMountOptions
   * @property {RadarAxis[]} axes
   * @property {string[]} [initialSelected]
   * @property {Partial<RadarConfig>} [config]
   * @property {(id: string, meta: { source: 'radar', pointerType: string }) => void} [onToggle]
   * @property {(id: string|null) => void} [onHover]
   */

  /** @type {Readonly<RadarConfig>} */
  var DEFAULT_CONFIG = Object.freeze({
    size: 280,
    center: 140,
    outerRadius: 90,
    medallionRadius: 117,
    unselectedRatio: 0.25,
    selectedRatio: 0.96,
    bridgeInnerRatio: 0.96,
    bridgeOuterRatio: 1.09,
    rings: [0.34, 0.67, 1.0],
    durationMs: 260
  });

  /* ── 1. Pure geometry & selection logic (DOM-free) ──────────────────────── */

  /**
   * Merge optional caller overrides with DEFAULT_CONFIG.
   * @param {Partial<RadarConfig>} [overrides]
   * @returns {RadarConfig}
   */
  function resolveConfig(overrides) {
    /** @type {RadarConfig} */
    var cfg = {
      size: DEFAULT_CONFIG.size,
      center: DEFAULT_CONFIG.center,
      outerRadius: DEFAULT_CONFIG.outerRadius,
      medallionRadius: DEFAULT_CONFIG.medallionRadius,
      unselectedRatio: DEFAULT_CONFIG.unselectedRatio,
      selectedRatio: DEFAULT_CONFIG.selectedRatio,
      bridgeInnerRatio: DEFAULT_CONFIG.bridgeInnerRatio,
      bridgeOuterRatio: DEFAULT_CONFIG.bridgeOuterRatio,
      rings: DEFAULT_CONFIG.rings.slice(),
      durationMs: DEFAULT_CONFIG.durationMs
    };
    if (!overrides || typeof overrides !== 'object') return cfg;
    if (typeof overrides.size === 'number' && overrides.size > 0) {
      cfg.size = overrides.size;
      if (typeof overrides.center !== 'number') cfg.center = overrides.size / 2;
    }
    if (typeof overrides.center === 'number' && overrides.center > 0) cfg.center = overrides.center;
    if (typeof overrides.outerRadius === 'number' && overrides.outerRadius > 0) cfg.outerRadius = overrides.outerRadius;
    if (typeof overrides.medallionRadius === 'number' && overrides.medallionRadius > 0) cfg.medallionRadius = overrides.medallionRadius;
    if (typeof overrides.unselectedRatio === 'number' && overrides.unselectedRatio > 0 && overrides.unselectedRatio < 1) cfg.unselectedRatio = overrides.unselectedRatio;
    if (typeof overrides.selectedRatio === 'number' && overrides.selectedRatio > cfg.unselectedRatio) cfg.selectedRatio = overrides.selectedRatio;
    if (typeof overrides.bridgeInnerRatio === 'number') cfg.bridgeInnerRatio = overrides.bridgeInnerRatio;
    if (typeof overrides.bridgeOuterRatio === 'number') cfg.bridgeOuterRatio = overrides.bridgeOuterRatio;
    if (Array.isArray(overrides.rings) && overrides.rings.length > 0) cfg.rings = overrides.rings.slice();
    if (typeof overrides.durationMs === 'number' && overrides.durationMs >= 0) cfg.durationMs = overrides.durationMs;
    return cfg;
  }

  /**
   * Angle in radians for axis `index` of `count`, starting straight up (-90deg)
   * and stepping clockwise (matches RTL reading: top -> upper-right -> lower-right
   * -> bottom -> lower-left -> upper-left).
   * @param {number} index
   * @param {number} count
   * @returns {number}
   */
  function axisAngle(index, count) {
    if (!count || count <= 0) return -Math.PI / 2;
    return -Math.PI / 2 + (index * Math.PI * 2) / count;
  }

  /**
   * Convert polar coordinates to SVG 2D coordinates.
   * @param {number} cx
   * @param {number} cy
   * @param {number} radius
   * @param {number} angle
   * @returns {{ x: number, y: number }}
   */
  function polarPoint(cx, cy, radius, angle) {
    return {
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius
    };
  }

  /**
   * Format a number to 2 decimal places for compact deterministic SVG attributes.
   * @param {number} value
   * @returns {string}
   */
  function fmt(value) {
    var rounded = Math.round(value * 100) / 100;
    return String(Object.is(rounded, -0) ? 0 : rounded);
  }

  /**
   * Deduplicate and filter selection IDs into canonical axis order.
   * Preserves the existing `string[]` storage contract (`S.focusAreas`).
   * @param {unknown} selectedIds
   * @param {readonly string[]} validIds
   * @returns {string[]}
   */
  function normalizeSelection(selectedIds, validIds) {
    if (!Array.isArray(selectedIds) || !Array.isArray(validIds) || !validIds.length) return [];
    /** @type {Set<string>} */
    var seen = new Set();
    for (var i = 0; i < selectedIds.length; i++) {
      var id = selectedIds[i];
      if (typeof id === 'string') seen.add(id);
    }
    /** @type {string[]} */
    var out = [];
    for (var j = 0; j < validIds.length; j++) {
      if (seen.has(validIds[j])) out.push(validIds[j]);
    }
    return out;
  }

  /**
   * Pure independent toggle for a single axis ID (never removes other axes).
   * @param {readonly string[]} selectedIds
   * @param {string} targetId
   * @param {readonly string[]} validIds
   * @returns {string[]}
   */
  function toggleSelection(selectedIds, targetId, validIds) {
    var normalized = normalizeSelection(selectedIds, validIds);
    if (typeof targetId !== 'string' || validIds.indexOf(targetId) < 0) return normalized;
    var next = normalized.slice();
    var idx = next.indexOf(targetId);
    if (idx >= 0) next.splice(idx, 1);
    else next.push(targetId);
    return normalizeSelection(next, validIds);
  }

  /**
   * Compute target normalized radii for each axis (binary: selected vs unselected).
   * @param {readonly string[]} axisIds
   * @param {readonly string[]} selectedIds
   * @param {RadarConfig} cfg
   * @returns {number[]}
   */
  function targetRadiiFor(axisIds, selectedIds, cfg) {
    var set = new Set(Array.isArray(selectedIds) ? selectedIds : []);
    return axisIds.map(function (id) {
      return set.has(id) ? cfg.selectedRatio : cfg.unselectedRatio;
    });
  }

  /**
   * Build SVG polygon `points` string for an array of normalized radii.
   * @param {readonly number[]} ratios
   * @param {RadarConfig} cfg
   * @returns {string}
   */
  function buildPolygonPoints(ratios, cfg) {
    var count = ratios.length;
    if (!count) return '';
    /** @type {string[]} */
    var pts = [];
    for (var i = 0; i < count; i++) {
      var p = polarPoint(cfg.center, cfg.center, cfg.outerRadius * ratios[i], axisAngle(i, count));
      pts.push(fmt(p.x) + ',' + fmt(p.y));
    }
    return pts.join(' ');
  }

  /**
   * Build SVG polygon `points` string for a regular concentric guide ring.
   * @param {number} ratio
   * @param {number} count
   * @param {RadarConfig} cfg
   * @returns {string}
   */
  function buildRingPoints(ratio, count, cfg) {
    /** @type {number[]} */
    var ratios = [];
    for (var i = 0; i < count; i++) ratios.push(ratio);
    return buildPolygonPoints(ratios, cfg);
  }

  /**
   * Build an exact 4-vertex hexagonal sector kite tiling the regular outer polygon
   * with zero gaps and zero protrusion past the outer flat edges.
   * Vertices: center -> midpoint(prevEdge) -> outerVertex(index) -> midpoint(nextEdge).
   * @param {number} index
   * @param {number} count
   * @param {RadarConfig} cfg
   * @returns {string}
   */
  function buildHexWedgePoints(index, count, cfg) {
    if (!count || count < 3) return '';
    var a = axisAngle(index, count);
    var halfStep = Math.PI / count;
    var apothem = cfg.outerRadius * Math.cos(halfStep);
    var pPrev = polarPoint(cfg.center, cfg.center, apothem, a - halfStep);
    var pVert = polarPoint(cfg.center, cfg.center, cfg.outerRadius, a);
    var pNext = polarPoint(cfg.center, cfg.center, apothem, a + halfStep);
    return [
      fmt(cfg.center) + ',' + fmt(cfg.center),
      fmt(pPrev.x) + ',' + fmt(pPrev.y),
      fmt(pVert.x) + ',' + fmt(pVert.y),
      fmt(pNext.x) + ',' + fmt(pNext.y)
    ].join(' ');
  }

  /**
   * Return the nearest axis index for an offset (dx, dy) from radar center,
   * or -1 if outside the interactive radial band.
   * @param {number} dx
   * @param {number} dy
   * @param {number} count
   * @param {RadarConfig} [cfg]
   * @returns {number}
   */
  function hitTestAxis(dx, dy, count, cfg) {
    if (!count || count <= 0) return -1;
    var c = cfg || DEFAULT_CONFIG;
    var dist = Math.hypot(dx, dy);
    if (dist < 4 || dist > c.medallionRadius + 24) return -1;
    var step = (Math.PI * 2) / count;
    var raw = Math.atan2(dy, dx) + Math.PI / 2;
    var wrapped = ((raw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return Math.round(wrapped / step) % count;
  }

  /**
   * Smooth ease-out cubic curve (fast responsive start, calm settle, no overshoot wobble).
   * @param {number} t
   * @returns {number}
   */
  function easeOutCubic(t) {
    var clamped = t <= 0 ? 0 : (t >= 1 ? 1 : t);
    return 1 - Math.pow(1 - clamped, 3);
  }

  /**
   * Interpolate per-axis radii between `from` and `to` at progress `t` in [0, 1].
   * @param {readonly number[]} from
   * @param {readonly number[]} to
   * @param {number} t
   * @returns {{ radii: number[], settled: boolean }}
   */
  function stepRadii(from, to, t) {
    var eased = easeOutCubic(t);
    var settled = t >= 1;
    /** @type {number[]} */
    var radii = [];
    for (var i = 0; i < to.length; i++) {
      var start = typeof from[i] === 'number' ? from[i] : to[i];
      var end = to[i];
      var val = settled ? end : start + (end - start) * eased;
      if (Math.abs(end - val) > 0.0005) settled = false;
      radii.push(val);
    }
    return { radii: settled ? to.slice() : radii, settled: settled };
  }

  /* ── 2. DOM helpers (createElementNS only — zero innerHTML) ─────────────── */

  /**
   * @param {string} tag
   * @param {Record<string, string|number>} [attrs]
   * @returns {SVGElement}
   */
  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        el.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    return el;
  }

  var ALLOWED_SVG_TAGS = { path: 1, circle: 1, rect: 1, line: 1, polyline: 1, polygon: 1, ellipse: 1, g: 1 };
  var VIEWBOX_RE = /^-?\d+(?:\.\d+)?(?:[\s,]+-?\d+(?:\.\d+)?){3}$/;

  /** @param {Node} node @returns {Element|null} */
  function cloneSafeSvgNode(node) {
    if (node.nodeType !== 1 || !(node instanceof Element)) return null;
    var tag = node.tagName.toLowerCase();
    if (!ALLOWED_SVG_TAGS[tag]) return null;
    var cloned = /** @type {Element} */ (node.cloneNode(false));
    for (var a = cloned.attributes.length - 1; a >= 0; a--) {
      var name = cloned.attributes[a].name;
      var low = name.toLowerCase();
      if (low === 'id' || low === 'class' || low === 'style' || low.indexOf('on') === 0 || low === 'href' || low === 'xlink:href') {
        cloned.removeAttribute(name);
      }
    }
    if (tag === 'g') {
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = cloneSafeSvgNode(node.childNodes[i]);
        if (child) cloned.appendChild(child);
      }
    }
    return cloned;
  }

  /**
   * Clone an existing decorative icon SVG into a nested `<svg>` centered at (cx, cy).
   * Restricts cloned nodes to geometric SVG primitives and strips unsafe/duplicate attributes.
   * @param {SVGElement|null|undefined} source
   * @param {number} cx
   * @param {number} cy
   * @param {number} size
   * @returns {SVGElement|null}
   */
  function cloneAxisIcon(source, cx, cy, size) {
    if (!source || typeof source.cloneNode !== 'function') return null;
    var rawVb = (source.getAttribute('viewBox') || '').trim();
    var nested = svgEl('svg', {
      x: fmt(cx - size / 2),
      y: fmt(cy - size / 2),
      width: fmt(size),
      height: fmt(size),
      viewBox: VIEWBOX_RE.test(rawVb) ? rawVb : '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.85',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      class: 'gr-medallion-icon',
      'aria-hidden': 'true'
    });
    for (var i = 0; i < source.childNodes.length; i++) {
      var cloned = cloneSafeSvgNode(source.childNodes[i]);
      if (cloned) nested.appendChild(cloned);
    }
    return nested;
  }

  /* ── 3. Mountable SVG renderer & lifecycle controller ───────────────────── */

  /**
   * Mount a selectable growth radar SVG inside `container`.
   * The SVG is marked `aria-hidden="true"` so the paired HTML checkbox buttons stay
   * the single accessible source of truth (no duplicate Tab stops or SR verbosity),
   * while still supporting direct click/touch on every sector wedge and vertex medallion.
   *
   * @param {HTMLElement} container
   * @param {RadarMountOptions} options
   */
  function mount(container, options) {
    if (!container || !options || !Array.isArray(options.axes) || options.axes.length < 3) {
      throw new Error('AOPGrowthRadar.mount requires a container and at least 3 axes.');
    }

    var cfg = resolveConfig(options.config);
    var axes = options.axes.slice();
    var count = axes.length;
    var axisIds = axes.map(function (a) { return a.id; });
    var uid = 'gr-' + (++instanceSeq);

    var selected = normalizeSelection(options.initialSelected || [], axisIds);
    var targetRadii = targetRadiiFor(axisIds, selected, cfg);
    var currentRadii = targetRadii.slice();
    var startRadii = targetRadii.slice();
    var animStart = 0;
    var rafId = 0;
    /** @type {string|null} */
    var hoveredId = null;
    var lastPointerType = 'mouse';
    var destroyed = false;

    var reducedMotionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    function prefersReducedMotion() {
      return !!(reducedMotionQuery && reducedMotionQuery.matches);
    }

    /* Build SVG tree */
    var svg = svgEl('svg', {
      class: 'growth-radar-svg',
      viewBox: '0 0 ' + cfg.size + ' ' + cfg.size,
      role: 'presentation',
      'aria-hidden': 'true',
      focusable: 'false'
    });

    /* Gradients (unique IDs per mounted instance; colors read from CSS custom props) */
    var defs = svgEl('defs');
    var fillGrad = svgEl('radialGradient', {
      id: uid + '-fill',
      cx: '50%',
      cy: '50%',
      r: '56%'
    });
    fillGrad.appendChild(svgEl('stop', { offset: '0%', class: 'gr-stop-inner' }));
    fillGrad.appendChild(svgEl('stop', { offset: '100%', class: 'gr-stop-outer' }));

    var strokeGrad = svgEl('linearGradient', {
      id: uid + '-stroke',
      x1: '0%',
      y1: '0%',
      x2: '100%',
      y2: '100%'
    });
    strokeGrad.appendChild(svgEl('stop', { offset: '0%', class: 'gr-stroke-a' }));
    strokeGrad.appendChild(svgEl('stop', { offset: '50%', class: 'gr-stroke-b' }));
    strokeGrad.appendChild(svgEl('stop', { offset: '100%', class: 'gr-stroke-a' }));

    defs.appendChild(fillGrad);
    defs.appendChild(strokeGrad);
    svg.appendChild(defs);

    /* Subtle architectural outer astrolabe circle */
    var guideLayer = svgEl('g', { class: 'gr-guides' });
    guideLayer.appendChild(svgEl('circle', {
      class: 'gr-orbit-ring',
      cx: fmt(cfg.center),
      cy: fmt(cfg.center),
      r: fmt(cfg.medallionRadius)
    }));

    /* Concentric hexagonal web rings */
    for (var r = 0; r < cfg.rings.length; r++) {
      var isOuter = r === cfg.rings.length - 1;
      guideLayer.appendChild(svgEl('polygon', {
        class: isOuter ? 'gr-ring gr-ring--outer' : 'gr-ring',
        points: buildRingPoints(cfg.rings[r], count, cfg)
      }));
    }
    svg.appendChild(guideLayer);

    /* Clickable exact-fit hexagonal wedges */
    var wedgeLayer = svgEl('g', { class: 'gr-wedges' });
    /** @type {Record<string, SVGElement>} */
    var wedgeById = Object.create(null);
    for (var wi = 0; wi < count; wi++) {
      var wAxis = axes[wi];
      var wedge = svgEl('polygon', {
        class: 'gr-wedge',
        points: buildHexWedgePoints(wi, count, cfg),
        'data-gr-axis': wAxis.id
      });
      wedgeById[wAxis.id] = wedge;
      wedgeLayer.appendChild(wedge);
    }
    svg.appendChild(wedgeLayer);

    /* Radial spokes + outer bridge ticks */
    var spokeLayer = svgEl('g', { class: 'gr-spokes' });
    /** @type {Record<string, SVGElement>} */
    var spokeById = Object.create(null);
    /** @type {Record<string, SVGElement>} */
    var bridgeById = Object.create(null);
    for (var si = 0; si < count; si++) {
      var sAxis = axes[si];
      var angle = axisAngle(si, count);
      var pOuter = polarPoint(cfg.center, cfg.center, cfg.outerRadius, angle);
      var pB1 = polarPoint(cfg.center, cfg.center, cfg.outerRadius * cfg.bridgeInnerRatio, angle);
      var pB2 = polarPoint(cfg.center, cfg.center, cfg.outerRadius * cfg.bridgeOuterRatio, angle);
      var spoke = svgEl('line', {
        class: 'gr-spoke',
        x1: fmt(cfg.center),
        y1: fmt(cfg.center),
        x2: fmt(pOuter.x),
        y2: fmt(pOuter.y),
        'data-gr-axis': sAxis.id
      });
      var bridge = svgEl('line', {
        class: 'gr-bridge',
        x1: fmt(pB1.x),
        y1: fmt(pB1.y),
        x2: fmt(pB2.x),
        y2: fmt(pB2.y),
        'data-gr-axis': sAxis.id
      });
      spokeById[sAxis.id] = spoke;
      bridgeById[sAxis.id] = bridge;
      spokeLayer.appendChild(spoke);
      spokeLayer.appendChild(bridge);
    }
    svg.appendChild(spokeLayer);

    /* Active growth polygon */
    var poly = svgEl('polygon', {
      class: 'gr-polygon',
      points: buildPolygonPoints(currentRadii, cfg),
      fill: 'url(#' + uid + '-fill)',
      stroke: 'url(#' + uid + '-stroke)'
    });
    svg.appendChild(poly);

    /* Animated vertex anchors along each spoke */
    var anchorLayer = svgEl('g', { class: 'gr-anchors' });
    /** @type {SVGElement[]} */
    var anchorNodes = [];
    for (var ai = 0; ai < count; ai++) {
      var ap = polarPoint(cfg.center, cfg.center, cfg.outerRadius * currentRadii[ai], axisAngle(ai, count));
      var dot = svgEl('circle', {
        class: 'gr-anchor',
        cx: fmt(ap.x),
        cy: fmt(ap.y),
        r: '3'
      });
      anchorNodes.push(dot);
      anchorLayer.appendChild(dot);
    }
    svg.appendChild(anchorLayer);

    /* Central compass seed */
    var centerGroup = svgEl('g', { class: 'gr-center' });
    centerGroup.appendChild(svgEl('circle', {
      class: 'gr-center-ring',
      cx: fmt(cfg.center),
      cy: fmt(cfg.center),
      r: '6'
    }));
    centerGroup.appendChild(svgEl('circle', {
      class: 'gr-center-dot',
      cx: fmt(cfg.center),
      cy: fmt(cfg.center),
      r: '2.6'
    }));
    svg.appendChild(centerGroup);

    /* Interactive outer vertex icon medallions */
    var medallionLayer = svgEl('g', { class: 'gr-medallions' });
    /** @type {Record<string, SVGElement>} */
    var medallionById = Object.create(null);
    /** @type {Record<string, SVGElement>} */
    var pulseById = Object.create(null);
    for (var mi = 0; mi < count; mi++) {
      var mAxis = axes[mi];
      var mp = polarPoint(cfg.center, cfg.center, cfg.medallionRadius, axisAngle(mi, count));
      var group = svgEl('g', {
        class: 'gr-medallion',
        'data-gr-axis': mAxis.id,
        'data-gr-node': mAxis.id
      });
      /* Generous invisible tap disc for direct touch */
      group.appendChild(svgEl('circle', {
        class: 'gr-hit',
        cx: fmt(mp.x),
        cy: fmt(mp.y),
        r: '23',
        fill: 'transparent'
      }));
      var pulse = svgEl('circle', {
        class: 'gr-pulse',
        cx: fmt(mp.x),
        cy: fmt(mp.y),
        r: '15'
      });
      pulseById[mAxis.id] = pulse;
      group.appendChild(pulse);

      group.appendChild(svgEl('circle', {
        class: 'gr-medallion-disc',
        cx: fmt(mp.x),
        cy: fmt(mp.y),
        r: '14.5'
      }));

      var clonedIcon = cloneAxisIcon(mAxis.iconEl, mp.x, mp.y, 15);
      if (clonedIcon) {
        group.appendChild(clonedIcon);
      } else {
        group.appendChild(svgEl('circle', {
          class: 'gr-medallion-fallback',
          cx: fmt(mp.x),
          cy: fmt(mp.y),
          r: '4'
        }));
      }
      medallionById[mAxis.id] = group;
      medallionLayer.appendChild(group);
    }
    svg.appendChild(medallionLayer);

    /* Clear container safely without innerHTML and append SVG */
    while (container.firstChild) container.removeChild(container.firstChild);
    container.appendChild(svg);
    container.classList.add('is-mounted');

    /* Render helpers */
    function paintGeometry() {
      poly.setAttribute('points', buildPolygonPoints(currentRadii, cfg));
      for (var i = 0; i < count; i++) {
        var p = polarPoint(cfg.center, cfg.center, cfg.outerRadius * currentRadii[i], axisAngle(i, count));
        anchorNodes[i].setAttribute('cx', fmt(p.x));
        anchorNodes[i].setAttribute('cy', fmt(p.y));
      }
    }

    function paintClasses() {
      var selSet = new Set(selected);
      var empty = selected.length === 0;
      svg.classList.toggle('is-empty', empty);
      svg.classList.toggle('is-full', selected.length === count);
      svg.setAttribute('data-selected-count', String(selected.length));
      svg.setAttribute('data-selected', selected.join(','));
      if (hoveredId) svg.setAttribute('data-hover-axis', hoveredId);
      else svg.removeAttribute('data-hover-axis');

      for (var i = 0; i < count; i++) {
        var id = axes[i].id;
        var on = selSet.has(id);
        var hov = hoveredId === id;
        wedgeById[id].classList.toggle('is-selected', on);
        wedgeById[id].classList.toggle('is-hovered', hov);
        spokeById[id].classList.toggle('is-selected', on);
        spokeById[id].classList.toggle('is-hovered', hov);
        bridgeById[id].classList.toggle('is-selected', on);
        bridgeById[id].classList.toggle('is-hovered', hov);
        medallionById[id].classList.toggle('is-selected', on);
        medallionById[id].classList.toggle('is-hovered', hov);
        anchorNodes[i].classList.toggle('is-selected', on);
        anchorNodes[i].classList.toggle('is-hovered', hov);
        anchorNodes[i].setAttribute('r', on ? '3.8' : (hov ? '3.0' : '2.1'));
      }
    }

    function cancelAnim() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    /** @param {number} now */
    function tick(now) {
      rafId = 0;
      if (destroyed) return;
      var elapsed = now - animStart;
      var progress = cfg.durationMs <= 0 ? 1 : elapsed / cfg.durationMs;
      var next = stepRadii(startRadii, targetRadii, progress);
      currentRadii = next.radii;
      paintGeometry();
      if (!next.settled) {
        rafId = requestAnimationFrame(tick);
      }
    }

    /**
     * Trigger a single brief radial expansion ring on a newly selected medallion.
     * @param {string} id
     */
    function triggerPulse(id) {
      if (prefersReducedMotion()) return;
      var ring = pulseById[id];
      if (!ring) return;
      ring.classList.remove('is-pulsing');
      /* Force reflow on SVG circle so rapid re-selection replays cleanly */
      void ring.getBoundingClientRect();
      ring.classList.add('is-pulsing');
    }

    /**
     * Update selected axes, smoothly retargeting any in-flight animation.
     * @param {readonly string[]} nextSelected
     * @param {RadarUpdateOptions} [updateOpts]
     */
    function update(nextSelected, updateOpts) {
      if (destroyed) return;
      var normalized = normalizeSelection(nextSelected, axisIds);
      var immediate = !!(updateOpts && updateOpts.immediate) || prefersReducedMotion() || (typeof document !== 'undefined' && document.hidden);
      var pulseId = updateOpts && updateOpts.pulseId ? updateOpts.pulseId : null;

      selected = normalized;
      targetRadii = targetRadiiFor(axisIds, selected, cfg);
      paintClasses();

      if (pulseId && selected.indexOf(pulseId) >= 0) {
        triggerPulse(pulseId);
      }

      var changed = false;
      for (var i = 0; i < count; i++) {
        if (Math.abs(currentRadii[i] - targetRadii[i]) > 0.0005) {
          changed = true;
          break;
        }
      }
      if (!changed || immediate) {
        cancelAnim();
        currentRadii = targetRadii.slice();
        paintGeometry();
        return;
      }

      startRadii = currentRadii.slice();
      animStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (!rafId) {
        rafId = requestAnimationFrame(tick);
      }
    }

    /**
     * Cross-highlight a single axis (from hovered/focused card or SVG hover).
     * @param {string|null} id
     */
    function setHovered(id) {
      if (destroyed) return;
      var next = typeof id === 'string' && axisIds.indexOf(id) >= 0 ? id : null;
      if (next === hoveredId) return;
      hoveredId = next;
      paintClasses();
    }

    /**
     * Read-only state snapshot for inspection and automated tests.
     */
    function getState() {
      return {
        axes: axisIds.slice(),
        selected: selected.slice(),
        currentRadii: currentRadii.slice(),
        targetRadii: targetRadii.slice(),
        hovered: hoveredId,
        animating: rafId !== 0,
        reducedMotion: prefersReducedMotion()
      };
    }

    /* Delegated SVG pointer events */
    /** @param {EventTarget|null} target */
    function axisFromTarget(target) {
      if (!(target instanceof Element)) return null;
      var node = target.closest('[data-gr-axis]');
      return node ? node.getAttribute('data-gr-axis') : null;
    }

    /** @param {PointerEvent} ev */
    function onPointerDown(ev) {
      if (ev && typeof ev.pointerType === 'string') lastPointerType = ev.pointerType;
    }

    /** @param {MouseEvent} ev */
    function onClick(ev) {
      var id = axisFromTarget(ev.target);
      var pt = lastPointerType;
      lastPointerType = 'mouse';
      if (!id || axisIds.indexOf(id) < 0) return;
      if (typeof options.onToggle === 'function') {
        options.onToggle(id, { source: 'radar', pointerType: pt });
      }
    }

    /** @param {PointerEvent} ev */
    function onPointerOver(ev) {
      if (ev.pointerType === 'touch') return;
      var id = axisFromTarget(ev.target);
      if (id !== hoveredId) {
        setHovered(id);
        if (typeof options.onHover === 'function') options.onHover(id);
      }
    }

    function onPointerLeave() {
      if (hoveredId !== null) {
        setHovered(null);
        if (typeof options.onHover === 'function') options.onHover(null);
      }
    }

    function onMotionChange() {
      if (prefersReducedMotion() && rafId) {
        cancelAnim();
        currentRadii = targetRadii.slice();
        paintGeometry();
      }
    }

    function onVisibilityChange() {
      if (document.hidden && rafId) {
        cancelAnim();
        currentRadii = targetRadii.slice();
        paintGeometry();
      }
    }

    svg.addEventListener('pointerdown', onPointerDown, { passive: true });
    svg.addEventListener('click', onClick);
    svg.addEventListener('pointerover', onPointerOver);
    svg.addEventListener('pointerleave', onPointerLeave);
    if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === 'function') {
      reducedMotionQuery.addEventListener('change', onMotionChange);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    /* Initial paint */
    paintClasses();
    paintGeometry();

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnim();
      svg.removeEventListener('pointerdown', onPointerDown);
      svg.removeEventListener('click', onClick);
      svg.removeEventListener('pointerover', onPointerOver);
      svg.removeEventListener('pointerleave', onPointerLeave);
      if (reducedMotionQuery && typeof reducedMotionQuery.removeEventListener === 'function') {
        reducedMotionQuery.removeEventListener('change', onMotionChange);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      while (container.firstChild) container.removeChild(container.firstChild);
      container.classList.remove('is-mounted');
    }

    return {
      update: update,
      setHovered: setHovered,
      getState: getState,
      destroy: destroy,
      svg: svg
    };
  }

  var api = {
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    resolveConfig: resolveConfig,
    axisAngle: axisAngle,
    polarPoint: polarPoint,
    normalizeSelection: normalizeSelection,
    toggleSelection: toggleSelection,
    targetRadiiFor: targetRadiiFor,
    buildPolygonPoints: buildPolygonPoints,
    buildRingPoints: buildRingPoints,
    buildHexWedgePoints: buildHexWedgePoints,
    hitTestAxis: hitTestAxis,
    easeOutCubic: easeOutCubic,
    stepRadii: stepRadii,
    mount: mount
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.AOPGrowthRadar = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
