/**
 * Draw a rounded rectangle path with safely clamped radius.
 */
export function rr(ctx, x, y, w, h, r = 0) {
	const rw = Math.max(0, w);
	const rh = Math.max(0, h);
	const rad = Math.max(0, Math.min(r, rw / 2, rh / 2));

	ctx.beginPath();
	ctx.moveTo(x + rad, y);
	ctx.arcTo(x + rw, y, x + rw, y + rh, rad);
	ctx.arcTo(x + rw, y + rh, x, y + rh, rad);
	ctx.arcTo(x, y + rh, x, y, rad);
	ctx.arcTo(x, y, x + rw, y, rad);
	ctx.closePath();
}

function readParentTheme() {
	if (window.parent && window.parent !== window) {
		try {
			const parentTheme = window.parent.document?.documentElement?.dataset?.theme;
			if (parentTheme === 'light' || parentTheme === 'dark') {
				return parentTheme;
			}
		} catch {
			// Cross-origin fallback.
		}
	}
	const localTheme = document.documentElement.dataset.theme;
	if (localTheme === 'light' || localTheme === 'dark') {
		return localTheme;
	}
	return 'dark';
}

function syncTheme() {
	const theme = readParentTheme();
	if (document.documentElement.dataset.theme !== theme) {
		document.documentElement.dataset.theme = theme;
	}
	return theme;
}

/**
 * Initialize a responsive DPR-aware logical-coordinate canvas shell.
 */
export function initWidgetShell({
	canvas,
	logicalWidth = 620,
	logicalHeight = 205,
	draw,
	onPointer,
} = {}) {
	if (!canvas) {
		throw new Error('initWidgetShell: canvas element is required');
	}
	const ctx = canvas.getContext('2d');
	if (!ctx) {
		throw new Error('initWidgetShell: failed to obtain 2D context');
	}

	let theme = syncTheme();
	let cssW = Math.max(1, canvas.clientWidth || logicalWidth);
	let cssH = Math.max(1, canvas.clientHeight || logicalHeight);
	let dpr = Math.min(window.devicePixelRatio || 1, 3);
	let scale = 1;
	let offsetX = 0;
	let offsetY = 0;
	let rafId = 0;
	let destroyed = false;
	let lastTs = 0;
	let elapsed = 0;

	const updateMetrics = () => {
		const host = canvas.parentElement || canvas;
		const rect = host.getBoundingClientRect();
		cssW = Math.max(1, rect.width || logicalWidth);
		cssH = Math.max(1, rect.height || logicalHeight);
		dpr = Math.min(window.devicePixelRatio || 1, 3);

		const pixelW = Math.max(1, Math.round(cssW * dpr));
		const pixelH = Math.max(1, Math.round(cssH * dpr));
		if (canvas.width !== pixelW || canvas.height !== pixelH) {
			canvas.width = pixelW;
			canvas.height = pixelH;
		}

		scale = Math.min(cssW / logicalWidth, cssH / logicalHeight);
		offsetX = (cssW - logicalWidth * scale) * 0.5;
		offsetY = (cssH - logicalHeight * scale) * 0.5;
	};

	const renderFrame = (ts) => {
		if (destroyed) return;
		const dt = lastTs ? Math.min(0.05, Math.max(0, (ts - lastTs) / 1000)) : 0.016;
		lastTs = ts;
		if (!document.hidden) {
			elapsed += dt;
		}

		const stageBg =
			getComputedStyle(document.documentElement).getPropertyValue('--w-stage-bg').trim() ||
			'#0b1020';

		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = stageBg;
		ctx.fillRect(0, 0, cssW, cssH);

		ctx.save();
		ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);
		if (typeof draw === 'function') {
			draw(ctx, {
				width: logicalWidth,
				height: logicalHeight,
				time: elapsed,
				dt,
				theme,
			});
		}
		ctx.restore();

		rafId = window.requestAnimationFrame(renderFrame);
	};

	const mapPointer = (event) => {
		const rect = canvas.getBoundingClientRect();
		const cx = event.clientX - rect.left;
		const cy = event.clientY - rect.top;
		return {
			type: event.type,
			x: (cx - offsetX) / (scale || 1),
			y: (cy - offsetY) / (scale || 1),
			buttons: event.buttons,
			pointerType: event.pointerType,
			originalEvent: event,
		};
	};

	const pointerHandler = (event) => {
		if (typeof onPointer === 'function') {
			onPointer(mapPointer(event));
		}
	};

	const pointerEvents = ['pointerdown', 'pointermove', 'pointerup', 'pointerleave', 'pointercancel'];
	if (typeof onPointer === 'function') {
		for (const evt of pointerEvents) {
			canvas.addEventListener(evt, pointerHandler);
		}
	}

	const resizeHost = canvas.parentElement || canvas;
	let ro = null;
	if (typeof ResizeObserver === 'function') {
		ro = new ResizeObserver(() => {
			updateMetrics();
		});
		ro.observe(resizeHost);
	}
	window.addEventListener('resize', updateMetrics);

	let parentObserver = null;
	if (window.parent && window.parent !== window) {
		try {
			const parentRoot = window.parent.document?.documentElement;
			if (parentRoot && typeof MutationObserver === 'function') {
				parentObserver = new MutationObserver(() => {
					theme = syncTheme();
				});
				parentObserver.observe(parentRoot, {
					attributes: true,
					attributeFilter: ['data-theme'],
				});
			}
		} catch {
			// Cross-origin parent: ignore observer.
		}
	}

	const destroy = () => {
		if (destroyed) return;
		destroyed = true;
		if (rafId) {
			window.cancelAnimationFrame(rafId);
			rafId = 0;
		}
		if (ro) {
			ro.disconnect();
			ro = null;
		}
		if (parentObserver) {
			parentObserver.disconnect();
			parentObserver = null;
		}
		window.removeEventListener('resize', updateMetrics);
		window.removeEventListener('pagehide', destroy);
		if (typeof onPointer === 'function') {
			for (const evt of pointerEvents) {
				canvas.removeEventListener(evt, pointerHandler);
			}
		}
	};

	window.addEventListener('pagehide', destroy, { once: true });

	updateMetrics();
	rafId = window.requestAnimationFrame(renderFrame);

	return {
		getTheme: () => theme,
		destroy,
	};
}
