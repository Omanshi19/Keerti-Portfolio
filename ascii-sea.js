/**
 * Dither + ASCII + Motion sea banner.
 * Style: fine fixed glyph grid (like @praveenisomer dither ASCII),
 * with the sea IMAGE scrolling/rolling underneath so the ocean clearly moves.
 * Colors sampled from images/sea-banner.jpg.
 */
(function () {
  const SOURCE = "images/sea-banner.jpg";
  // Sparse → dense. Small set = cleaner dither lattice.
  const GLYPHS = " .·-+*xX%#@";

  // Bayer 4×4 thresholds in 0..1
  const BAYER = [
    [0 / 16, 8 / 16, 2 / 16, 10 / 16],
    [12 / 16, 4 / 16, 14 / 16, 6 / 16],
    [3 / 16, 11 / 16, 1 / 16, 9 / 16],
    [15 / 16, 7 / 16, 13 / 16, 5 / 16],
  ];

  const banner = document.querySelector(".hero-banner");
  if (!banner) return;

  const canvas = document.createElement("canvas");
  canvas.className = "ascii-sea-canvas";
  canvas.setAttribute("aria-hidden", "true");
  banner.prepend(canvas);

  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  const sample = document.createElement("canvas");
  const sctx = sample.getContext("2d", { willReadFrequently: true });
  if (!sctx) return;

  const img = new Image();
  img.decoding = "async";
  img.src = SOURCE;

  let cols = 0;
  let rows = 0;
  let cell = 5; // fine dither cell
  let sampleData = null;
  let sampleW = 0;
  let sampleH = 0;
  let raf = 0;
  let running = false;
  let reduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function luminance(r, g, b) {
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  function glyphFor(lum, col, row) {
    // Dither: Bayer threshold nudges luminance before quantizing to a glyph.
    const thr = BAYER[row & 3][col & 3];
    const v = Math.min(1, Math.max(0, lum + (thr - 0.5) * 0.55));
    // Bright → sparse; dark water → dense (readable on colored fill).
    const t = 1 - v;
    const i = Math.min(GLYPHS.length - 1, Math.floor(t * (GLYPHS.length - 1)));
    return GLYPHS[i];
  }

  function tint(r, g, b, lum) {
    // Preserve sea palette; lift foam so crests read as white spray.
    if (lum > 0.8) {
      return {
        r: Math.min(255, (r * 0.25 + 255 * 0.75) | 0),
        g: Math.min(255, (g * 0.25 + 255 * 0.75) | 0),
        b: Math.min(255, (b * 0.3 + 255 * 0.7) | 0),
      };
    }
    if (lum > 0.58) {
      return {
        r: Math.min(255, (r * 0.8 + 0xa9 * 0.2) | 0),
        g: Math.min(255, (g * 0.8 + 0xc9 * 0.2) | 0),
        b: Math.min(255, (b * 0.8 + 0xe2 * 0.2) | 0),
      };
    }
    return { r, g, b };
  }

  function buildSample(viewW, viewH) {
    if (!img.complete || !img.naturalWidth) return false;

    // Top band of the photo: sky + horizon + breaking foam.
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const bannerAspect = viewW / Math.max(1, viewH);
    const cropH = ih * 0.6;
    const cropW = Math.min(iw, cropH * bannerAspect);
    const sx = (iw - cropW) / 2;
    const sy = ih * 0.015;

    // Wider sample so moving UV still looks sharp.
    sampleW = Math.min(520, Math.max(240, Math.floor(viewW / 1.8)));
    sampleH = Math.max(90, Math.round(sampleW * (viewH / viewW)));
    sample.width = sampleW;
    sample.height = sampleH;
    sctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, sampleW, sampleH);
    sampleData = sctx.getImageData(0, 0, sampleW, sampleH).data;
    return true;
  }

  function mirror01(t) {
    // Reflect instead of hard-wrap so scrolling sea has no visible seam.
    let x = ((t % 2) + 2) % 2;
    if (x > 1) x = 2 - x;
    return Math.min(0.999, Math.max(0, x));
  }

  function samplePixel(u, v) {
    const x = mirror01(u);
    const y = Math.min(0.999, Math.max(0, v));
    const ix = (x * sampleW) | 0;
    const iy = (y * sampleH) | 0;
    const i = (iy * sampleW + ix) * 4;
    return {
      r: sampleData[i],
      g: sampleData[i + 1],
      b: sampleData[i + 2],
    };
  }

  function paintBackdrop(w, h) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#9ec0dc");
    g.addColorStop(0.22, "#5a8fb8");
    g.addColorStop(0.48, "#1a4d7e");
    g.addColorStop(1, "#041d32");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, banner.clientWidth);
    const h = Math.max(1, banner.clientHeight);

    canvas.width = (w * dpr) | 0;
    canvas.height = (h * dpr) | 0;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Fine lattice — closer to the dither ASCII reference.
    cell = w < 700 ? 5 : 4;
    cols = Math.ceil(w / cell) + 2;
    rows = Math.ceil(h / cell) + 2;

    buildSample(w, h);
    if (reduced) drawFrame(0);
  }

  function waveUV(u, v, t) {
    // Clear ocean motion: sideways current + rolling swell + surface chop.
    const drift = t * 0.06;
    const swell =
      Math.sin(u * 6.5 + t * 1.7) * 0.05 +
      Math.sin(u * 14.0 - t * 2.3 + v * 2.8) * 0.03;
    const chop =
      Math.sin(u * 30 + t * 3.6 + v * 9) * 0.014 +
      Math.sin(u * 48 - t * 4.5 + t * 0.7) * 0.01;
    const bob = Math.sin(t * 1.15) * 0.014;

    return {
      u: u + drift + swell * 0.6 + chop * 0.4,
      v: v + bob + swell + chop * (v > 0.28 ? 1 : 0.3),
    };
  }

  function drawFrame(t) {
    const w = banner.clientWidth;
    const h = banner.clientHeight;
    paintBackdrop(w, h);
    if (!sampleData) return;

    const fontPx = Math.max(7, cell + 2);
    ctx.font = `700 ${fontPx}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";

    for (let row = 0; row < rows; row++) {
      const y = row * cell;
      const vBase = row / Math.max(1, rows - 1);

      for (let col = 0; col < cols; col++) {
        const x = col * cell;
        const uBase = col / Math.max(1, cols - 1);

        const uv = reduced
          ? { u: uBase, v: vBase }
          : waveUV(uBase, vBase, t);

        let { r, g, b } = samplePixel(uv.u, uv.v);
        let lum = luminance(r, g, b);

        // Crest sparkle while moving.
        if (!reduced && lum > 0.68) {
          lum = Math.min(
            1,
            lum + (Math.sin(t * 7 + col * 0.45 + row * 0.3) * 0.5 + 0.5) * 0.12
          );
        }

        ({ r, g, b } = tint(r, g, b, lum));
        const ch = glyphFor(lum, col, row);
        if (ch === " ") continue;

        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillText(ch, x, y);
      }
    }
  }

  function loop(now) {
    if (!running) return;
    drawFrame(now / 1000);
    raf = requestAnimationFrame(loop);
  }

  function start() {
    if (running || reduced) return;
    running = true;
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  img.onload = function () {
    resize();
    if (reduced) drawFrame(0);
    else start();
  };

  img.onerror = function () {
    resize();
    paintBackdrop(banner.clientWidth, banner.clientHeight);
  };

  window.addEventListener("resize", function () {
    stop();
    resize();
    if (reduced) drawFrame(0);
    else start();
  });

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) stop();
    else if (!reduced && sampleData) start();
  });

  if (window.matchMedia) {
    window
      .matchMedia("(prefers-reduced-motion: reduce)")
      .addEventListener("change", function (e) {
        reduced = e.matches;
        stop();
        resize();
        if (reduced) drawFrame(0);
        else start();
      });
  }
})();
