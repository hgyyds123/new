/*!
 * avatar-crop.js —— 头像裁剪 + 压缩通用模块（原生 JS，无第三方依赖，非 ES module）
 *
 * 用法：<script src="/avatar-crop.js"></script>
 *   const file = await AvatarCrop.open(原始文件, { size: 512, quality: 0.85 });
 *   const small = await AvatarCrop.compress(原始文件, 512, 0.85);
 *
 * 实现上「预览」和「导出」共用同一套坐标计算（视口画布与导出画布都是正方形，
 * 都绘制同一个源图区域），所以所见即所得。
 */
(function (global) {
    "use strict";

    const MAX_BYTES = 20 * 1024 * 1024;
    const STYLE_ID = "avatar-crop-style";
    const DEFAULT_SIZE = 512;
    const DEFAULT_QUALITY = 0.85;

    let styleInjected = false;
    let activeSession = null;

    const CSS = `
.ac-overlay{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.62);font-family:Roboto,"Google Sans",Arial,"Noto Sans SC",sans-serif;line-height:1.45;animation:ac-fade .16s ease-out;}
@keyframes ac-fade{from{opacity:0}to{opacity:1}}
.ac-card{width:min(92vw,380px);max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;background:var(--surface,var(--card,#fff));color:var(--fg,var(--text-main,#1f1f1f));border-radius:28px;box-shadow:0 24px 60px rgba(0,0,0,.38);padding:20px 20px 16px;display:flex;flex-direction:column;gap:16px;}
.ac-title{margin:0;font-size:18px;font-weight:500;}
.ac-hint{margin:-8px 0 0;font-size:12px;color:var(--muted,var(--text-sub,#444746));}
.ac-viewport{position:relative;width:min(320px,86vw,62vh);height:min(320px,86vw,62vh);margin:0 auto;border-radius:50%;overflow:hidden;background:#000;cursor:grab;touch-action:none;-webkit-user-select:none;user-select:none;}
.ac-viewport:active{cursor:grabbing;}
.ac-canvas{display:block;width:100%;height:100%;pointer-events:none;}
.ac-ring{position:absolute;inset:0;border-radius:50%;pointer-events:none;box-shadow:inset 0 0 0 2px rgba(255,255,255,.55),inset 0 0 24px rgba(0,0,0,.35);}
.ac-zoom{display:flex;align-items:center;gap:12px;font-size:13px;color:var(--muted,var(--text-sub,#444746));}
.ac-zoom input[type=range]{flex:1;min-width:0;accent-color:var(--blue,var(--primary,#0b57d0));}
.ac-actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;}
.ac-btn{border:none;border-radius:100px;padding:10px 20px;font-size:14px;font-weight:500;font-family:inherit;cursor:pointer;background:none;}
.ac-btn:disabled{opacity:.5;cursor:progress;}
.ac-btn:focus-visible{outline:2px solid var(--blue,var(--primary,#0b57d0));outline-offset:2px;}
.ac-btn-text{color:var(--blue,var(--primary,#0b57d0));}
.ac-btn-text:hover{background:var(--hover,var(--surface-variant,rgba(0,0,0,.06)));}
.ac-btn-filled{background:var(--blue,var(--primary,#0b57d0));color:#fff;}
.ac-btn-filled:hover{filter:brightness(1.05);}
@media(prefers-color-scheme:dark){.ac-btn-filled{background:var(--blue,var(--primary,#a8c7fa));color:#001d35;}}
@media(prefers-reduced-motion:reduce){.ac-overlay{animation:none;}}
`;

    /* ---------- 通用工具 ---------- */

    // 样式只注入一次
    function ensureStyle() {
        if (styleInjected) return;
        styleInjected = true;
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = CSS;
        (document.head || document.documentElement).appendChild(style);
    }

    function num(value, min, max, fallback) {
        const v = Number(value);
        if (!isFinite(v)) return fallback;
        return Math.min(max, Math.max(min, v));
    }

    // 统一产出 File（极老浏览器没有 File 构造器时退化为 Blob）
    function makeFile(blob) {
        const name = "avatar_" + Date.now() + ".jpg";
        try {
            return new File([blob], name, { type: "image/jpeg" });
        } catch (e) {
            try { blob.name = name; } catch (err) { /* 忽略 */ }
            return blob;
        }
    }

    function validate(file) {
        if (!file) throw new Error("没有可用的图片文件。");
        const type = String(file.type || "");
        if (type.indexOf("image/") !== 0) {
            throw new Error("请选择图片文件（JPG、PNG、WebP 等格式）。");
        }
        if (file.size > MAX_BYTES) {
            throw new Error("图片不能超过 20MB，请先压缩后再试。");
        }
    }

    // 解码：优先 createImageBitmap（带 EXIF 方向），失败回退 <img> + ObjectURL
    async function decodeImage(file) {
        if (typeof global.createImageBitmap === "function") {
            try {
                const bitmap = await global.createImageBitmap(file, { imageOrientation: "from-image" });
                if (bitmap && bitmap.width && bitmap.height) {
                    return {
                        source: bitmap,
                        width: bitmap.width,
                        height: bitmap.height,
                        release: function () {
                            if (typeof bitmap.close === "function") bitmap.close();
                        }
                    };
                }
            } catch (e) { /* 继续尝试回退方案 */ }

            // 个别旧版浏览器不认 imageOrientation 选项
            try {
                const bitmap = await global.createImageBitmap(file);
                if (bitmap && bitmap.width && bitmap.height) {
                    return {
                        source: bitmap,
                        width: bitmap.width,
                        height: bitmap.height,
                        release: function () {
                            if (typeof bitmap.close === "function") bitmap.close();
                        }
                    };
                }
            } catch (e) { /* 继续尝试回退方案 */ }
        }

        const url = URL.createObjectURL(file);
        const img = new Image();
        try {
            await new Promise(function (resolve, reject) {
                img.onload = function () { resolve(); };
                img.onerror = function () { reject(new Error("无法读取这张图片，请换一张试试。")); };
                img.src = url;
            });
            if (typeof img.decode === "function") {
                try { await img.decode(); } catch (e) { /* 已加载完成，忽略解码等待失败 */ }
            }
            if (!img.naturalWidth || !img.naturalHeight) {
                throw new Error("无法读取这张图片，请换一张试试。");
            }
            return {
                source: img,
                width: img.naturalWidth,
                height: img.naturalHeight,
                release: function () { URL.revokeObjectURL(url); }
            };
        } catch (e) {
            URL.revokeObjectURL(url);
            throw e instanceof Error ? e : new Error("无法读取这张图片，请换一张试试。");
        }
    }

    function canvasToBlob(canvas, type, quality) {
        return new Promise(function (resolve, reject) {
            if (typeof canvas.toBlob !== "function") {
                reject(new Error("当前浏览器不支持导出图片。"));
                return;
            }
            try {
                canvas.toBlob(function (blob) {
                    if (blob) resolve(blob);
                    else reject(new Error("导出图片失败。"));
                }, type, quality);
            } catch (e) {
                reject(e instanceof Error ? e : new Error("导出图片失败。"));
            }
        });
    }

    // JPEG 优先，失败退 WebP
    async function encode(canvas, quality) {
        try {
            return await canvasToBlob(canvas, "image/jpeg", quality);
        } catch (e) { /* 继续尝试 WebP */ }
        try {
            return await canvasToBlob(canvas, "image/webp", quality);
        } catch (e2) {
            throw new Error("导出头像失败，请换一张图片重试。");
        }
    }

    // 居中裁正方形并缩放到 size×size
    function drawCenterSquare(ctx, dec, size) {
        const side = Math.min(dec.width, dec.height);
        const sx = (dec.width - side) / 2;
        const sy = (dec.height - side) / 2;
        ctx.drawImage(dec.source, sx, sy, side, side, 0, 0, size, size);
    }

    /* ---------- 无 UI 的压缩 ---------- */

    async function compress(file, size, quality) {
        validate(file);
        const outSize = Math.round(num(size, 64, 2048, DEFAULT_SIZE));
        const q = num(quality, 0.1, 1, DEFAULT_QUALITY);

        const dec = await decodeImage(file);
        try {
            const canvas = document.createElement("canvas");
            canvas.width = outSize;
            canvas.height = outSize;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("当前浏览器不支持画布，无法处理图片。");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            // JPEG 没有透明通道，透明背景垫白，避免出现黑块
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, outSize, outSize);
            drawCenterSquare(ctx, dec, outSize);
            const blob = await encode(canvas, q);
            return makeFile(blob);
        } finally {
            dec.release();
        }
    }

    /* ---------- 带 UI 的裁剪 ---------- */

    async function open(file, options) {
        const opts = options || {};
        const outSize = Math.round(num(opts.size, 64, 2048, DEFAULT_SIZE));
        const quality = num(opts.quality, 0.1, 1, DEFAULT_QUALITY);
        const title = String(opts.title == null ? "裁剪头像" : opts.title);

        validate(file);
        ensureStyle();
        const dec = await decodeImage(file);

        // 画布能力探测（极少数环境拿不到 2d 上下文）
        const probe = document.createElement("canvas").getContext("2d");
        if (!probe) {
            dec.release();
            throw new Error("当前浏览器不支持画布，无法裁剪图片。");
        }

        // 单例：先关掉已存在的裁剪框
        if (activeSession) {
            try { activeSession.cancel(); } catch (e) { /* 忽略 */ }
        }

        return new Promise(function (resolve, reject) {
            let finished = false;
            let confirming = false;
            let V = 0;              // 视口边长（CSS 像素）
            let baseScale = 1;      // zoom=1 时源图到视口的缩放比（cover）
            let zoom = 1;           // 1x - 4x
            let offsetX = 0;        // 画面在视口内的像素平移
            let offsetY = 0;
            let raf = 0;
            let dragging = false;
            let lastX = 0;
            let lastY = 0;
            let pointerId = null;
            let cleanupFns = [];
            let resizeObserver = null;

            /* ---- DOM ---- */
            const overlay = document.createElement("div");
            overlay.className = "ac-overlay";
            overlay.setAttribute("role", "dialog");
            overlay.setAttribute("aria-modal", "true");

            const card = document.createElement("div");
            card.className = "ac-card";

            const titleEl = document.createElement("h2");
            titleEl.className = "ac-title";
            titleEl.id = "ac-title-" + Date.now();
            titleEl.textContent = title;
            overlay.setAttribute("aria-labelledby", titleEl.id);

            const hint = document.createElement("p");
            hint.className = "ac-hint";
            hint.textContent = "拖动图片调整位置，用滑块缩放。";

            const viewport = document.createElement("div");
            viewport.className = "ac-viewport";
            viewport.setAttribute("aria-label", "裁剪区域");

            const previewCanvas = document.createElement("canvas");
            previewCanvas.className = "ac-canvas";
            const previewCtx = previewCanvas.getContext("2d");

            const ring = document.createElement("div");
            ring.className = "ac-ring";

            const zoomRow = document.createElement("div");
            zoomRow.className = "ac-zoom";
            const zoomLabel = document.createElement("span");
            zoomLabel.textContent = "缩放";
            const zoomInput = document.createElement("input");
            zoomInput.type = "range";
            zoomInput.min = "1";
            zoomInput.max = "4";
            zoomInput.step = "0.01";
            zoomInput.value = "1";
            zoomInput.setAttribute("aria-label", "缩放");
            zoomRow.appendChild(zoomLabel);
            zoomRow.appendChild(zoomInput);

            const actions = document.createElement("div");
            actions.className = "ac-actions";
            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "ac-btn ac-btn-text";
            cancelBtn.textContent = "取消";
            const okBtn = document.createElement("button");
            okBtn.type = "button";
            okBtn.className = "ac-btn ac-btn-filled";
            okBtn.textContent = "使用";
            actions.appendChild(cancelBtn);
            actions.appendChild(okBtn);

            viewport.appendChild(previewCanvas);
            viewport.appendChild(ring);
            card.appendChild(titleEl);
            card.appendChild(hint);
            card.appendChild(viewport);
            card.appendChild(zoomRow);
            card.appendChild(actions);
            overlay.appendChild(card);

            /* ---- 坐标与绘制 ---- */

            // 当前总缩放：源图像素 -> 视口 CSS 像素
            function totalScale() {
                return baseScale * zoom;
            }

            // 把平移量夹在「图片始终盖满视口」的范围内
            function clampOffsets() {
                const s = totalScale();
                const limitX = Math.max(0, (dec.width * s - V) / 2);
                const limitY = Math.max(0, (dec.height * s - V) / 2);
                offsetX = Math.min(limitX, Math.max(-limitX, offsetX));
                offsetY = Math.min(limitY, Math.max(-limitY, offsetY));
            }

            // 视口对应的源图区域（绘制与导出共用）
            function sourceRect() {
                const s = totalScale();
                const sw = V / s;
                let sx = dec.width / 2 - sw / 2 - offsetX / s;
                let sy = dec.height / 2 - sw / 2 - offsetY / s;
                // 夹紧，避免源区域越界导致导出边缘出现空白
                sx = Math.min(Math.max(sx, 0), Math.max(0, dec.width - sw));
                sy = Math.min(Math.max(sy, 0), Math.max(0, dec.height - sw));
                return { sx: sx, sy: sy, sw: sw };
            }

            function draw() {
                if (!previewCtx || !V) return;
                const dpr = Math.min(global.devicePixelRatio || 1, 2);
                const px = Math.max(1, Math.round(V * dpr));
                if (previewCanvas.width !== px || previewCanvas.height !== px) {
                    previewCanvas.width = px;
                    previewCanvas.height = px;
                }
                previewCtx.setTransform(1, 0, 0, 1, 0, 0);
                previewCtx.clearRect(0, 0, px, px);
                previewCtx.imageSmoothingEnabled = true;
                previewCtx.imageSmoothingQuality = "high";
                const rect = sourceRect();
                try {
                    previewCtx.drawImage(dec.source, rect.sx, rect.sy, rect.sw, rect.sw, 0, 0, px, px);
                } catch (e) { /* 绘制失败时保留上一帧 */ }
            }

            function scheduleDraw() {
                if (raf) return;
                const step = function () {
                    raf = 0;
                    draw();
                };
                // 注意用 global 调用，避免个别浏览器对未绑定调用报 Illegal invocation
                raf = typeof global.requestAnimationFrame === "function"
                    ? global.requestAnimationFrame(step)
                    : setTimeout(step, 16);
            }

            // 视口尺寸变化（旋转屏幕、窗口缩放）时按同比例修正平移量
            function syncSize() {
                const rect = viewport.getBoundingClientRect();
                const next = Math.round(rect.width);
                if (!next) return;
                const ratio = V > 0 ? next / V : 1;
                V = next;
                offsetX *= ratio;
                offsetY *= ratio;
                baseScale = Math.max(V / dec.width, V / dec.height);
                clampOffsets();
                draw();
            }

            function applyZoom(next) {
                // 保留两位小数，保证滚轮缩放与滑块数值一致
                const target = Math.round(Math.min(4, Math.max(1, next)) * 100) / 100;
                if (!isFinite(target) || target === zoom) return;
                // 按比例缩放平移量：视口中心对应的源图位置保持不变
                const ratio = target / zoom;
                offsetX *= ratio;
                offsetY *= ratio;
                zoom = target;
                zoomInput.value = String(Math.round(zoom * 100) / 100);
                clampOffsets();
                scheduleDraw();
            }

            /* ---- 关闭 / 确认 ---- */

            function cleanup() {
                document.removeEventListener("keydown", onKeyDown, true);
                document.removeEventListener("focusin", onFocusIn, true);
                window.removeEventListener("resize", syncSize);
                if (resizeObserver) {
                    try { resizeObserver.disconnect(); } catch (e) { /* 忽略 */ }
                    resizeObserver = null;
                }
                if (raf) {
                    try {
                        if (typeof global.cancelAnimationFrame === "function") global.cancelAnimationFrame(raf);
                        else clearTimeout(raf);
                    } catch (e) { /* 忽略 */ }
                    raf = 0;
                }
                cleanupFns.forEach(function (fn) {
                    try { fn(); } catch (e) { /* 忽略 */ }
                });
                cleanupFns = [];
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                try { dec.release(); } catch (e) { /* 忽略 */ }
                if (activeSession === session) activeSession = null;
            }

            function finish(value) {
                if (finished) return;
                finished = true;
                cleanup();
                resolve(value);
            }

            function fail(err) {
                if (finished) return;
                finished = true;
                cleanup();
                reject(err);
            }

            function cancel() {
                finish(null);
            }

            async function confirm() {
                if (finished || confirming) return;
                confirming = true;
                okBtn.disabled = true;
                cancelBtn.disabled = true;
                try {
                    const out = document.createElement("canvas");
                    out.width = outSize;
                    out.height = outSize;
                    const octx = out.getContext("2d");
                    if (!octx) throw new Error("当前浏览器不支持画布，无法导出头像。");
                    octx.imageSmoothingEnabled = true;
                    octx.imageSmoothingQuality = "high";
                    octx.fillStyle = "#ffffff";
                    octx.fillRect(0, 0, outSize, outSize);
                    const rect = sourceRect();
                    octx.drawImage(dec.source, rect.sx, rect.sy, rect.sw, rect.sw, 0, 0, outSize, outSize);
                    const blob = await encode(out, quality);
                    finish(makeFile(blob));
                } catch (e) {
                    fail(e instanceof Error ? e : new Error("导出头像失败，请重试。"));
                }
            }

            /* ---- 交互 ---- */

            function onPointerDown(e) {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                dragging = true;
                pointerId = e.pointerId;
                lastX = e.clientX;
                lastY = e.clientY;
                try { viewport.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
                if (e.cancelable) e.preventDefault();
            }

            function onPointerMove(e) {
                if (!dragging) return;
                if (pointerId !== null && e.pointerId !== pointerId) return;
                offsetX += e.clientX - lastX;
                offsetY += e.clientY - lastY;
                lastX = e.clientX;
                lastY = e.clientY;
                clampOffsets();
                scheduleDraw();
                if (e.cancelable) e.preventDefault();
            }

            function onPointerUp() {
                if (!dragging) return;
                dragging = false;
                try {
                    if (pointerId !== null) viewport.releasePointerCapture(pointerId);
                } catch (e) { /* 忽略 */ }
                pointerId = null;
            }

            function onWheel(e) {
                if (finished) return;
                e.preventDefault();
                applyZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
            }

            function onKeyDown(e) {
                if (finished) return;
                if (e.key === "Escape" || e.key === "Esc") {
                    e.preventDefault();
                    e.stopPropagation();
                    cancel();
                    return;
                }
                if (e.key === "Enter") {
                    const active = document.activeElement;
                    // 按钮上的 Enter 交给原生 click，避免触发两次
                    if (active === okBtn || active === cancelBtn) return;
                    e.preventDefault();
                    confirm();
                }
            }

            // 焦点限制在对话框内
            function onFocusIn(e) {
                if (finished) return;
                if (overlay.contains(e.target)) return;
                try { okBtn.focus({ preventScroll: true }); } catch (err) { /* 忽略 */ }
            }

            cancelBtn.addEventListener("click", cancel);
            okBtn.addEventListener("click", function () { confirm(); });
            // 用“按下遮罩”取消：拖动图片后在卡片外松手不会误判成点击遮罩
            function onOverlayDown(e) {
                if (e.target === overlay) cancel();
            }
            if (global.PointerEvent) {
                overlay.addEventListener("pointerdown", onOverlayDown);
            } else {
                overlay.addEventListener("mousedown", onOverlayDown);
                overlay.addEventListener("touchstart", onOverlayDown, { passive: true });
            }
            card.addEventListener("click", function (e) { e.stopPropagation(); });
            zoomInput.addEventListener("input", function () {
                applyZoom(parseFloat(zoomInput.value));
            });

            if (global.PointerEvent) {
                viewport.addEventListener("pointerdown", onPointerDown);
                viewport.addEventListener("pointermove", onPointerMove);
                viewport.addEventListener("pointerup", onPointerUp);
                viewport.addEventListener("pointercancel", onPointerUp);
            } else {
                // 老浏览器回退：鼠标 + 触摸
                const onMouseDown = function (e) {
                    if (e.button !== 0) return;
                    dragging = true;
                    lastX = e.clientX;
                    lastY = e.clientY;
                    e.preventDefault();
                };
                const onMouseMove = function (e) {
                    if (!dragging) return;
                    offsetX += e.clientX - lastX;
                    offsetY += e.clientY - lastY;
                    lastX = e.clientX;
                    lastY = e.clientY;
                    clampOffsets();
                    scheduleDraw();
                };
                const onMouseUp = function () { dragging = false; };
                const onTouchStart = function (e) {
                    if (!e.touches || !e.touches.length) return;
                    dragging = true;
                    lastX = e.touches[0].clientX;
                    lastY = e.touches[0].clientY;
                    if (e.cancelable) e.preventDefault();
                };
                const onTouchMove = function (e) {
                    if (!dragging || !e.touches || !e.touches.length) return;
                    offsetX += e.touches[0].clientX - lastX;
                    offsetY += e.touches[0].clientY - lastY;
                    lastX = e.touches[0].clientX;
                    lastY = e.touches[0].clientY;
                    clampOffsets();
                    scheduleDraw();
                    if (e.cancelable) e.preventDefault();
                };
                const onTouchEnd = function () { dragging = false; };
                viewport.addEventListener("mousedown", onMouseDown);
                document.addEventListener("mousemove", onMouseMove);
                document.addEventListener("mouseup", onMouseUp);
                viewport.addEventListener("touchstart", onTouchStart, { passive: false });
                viewport.addEventListener("touchmove", onTouchMove, { passive: false });
                viewport.addEventListener("touchend", onTouchEnd);
                viewport.addEventListener("touchcancel", onTouchEnd);
                cleanupFns.push(function () {
                    document.removeEventListener("mousemove", onMouseMove);
                    document.removeEventListener("mouseup", onMouseUp);
                });
            }
            viewport.addEventListener("wheel", onWheel, { passive: false });

            document.addEventListener("keydown", onKeyDown, true);
            document.addEventListener("focusin", onFocusIn, true);

            // 挂载并初始化
            (document.body || document.documentElement).appendChild(overlay);
            syncSize();
            draw();

            // 记录当前实例，保证同时只有一个裁剪框
            const session = { cancel: cancel };
            activeSession = session;

            if (typeof global.ResizeObserver === "function") {
                try {
                    resizeObserver = new global.ResizeObserver(function () { syncSize(); });
                    resizeObserver.observe(viewport);
                } catch (e) { resizeObserver = null; }
            }
            if (!resizeObserver) window.addEventListener("resize", syncSize);

            try { okBtn.focus({ preventScroll: true }); } catch (e) { try { okBtn.focus(); } catch (e2) { /* 忽略 */ } }
        });
    }

    global.AvatarCrop = {
        open: open,
        compress: compress,
        version: "1.0.0"
    };
})(typeof window !== "undefined" ? window : this);
