export const READ_ADMIN_BAR_VISIBILITY_SCRIPT = `(() => {
	if (document.contentType && document.contentType !== 'text/html') return null;
	const bar = document.getElementById('wpadminbar');
	if (!bar) return false;
	if (bar.checkVisibility) return bar.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
	const style = getComputedStyle(bar);
	return bar.getClientRects().length > 0 && style.visibility === 'visible' && style.opacity !== '0';
})()`;

export const INSPECTOR_COMMAND_EVENT = '__studio-inspector-command';
// What the inspector reports in a framed page, for the host or the bridge to pass on.
export const FRAME_INSPECTOR_EVENT = '__studio-frame-inspector';

// A local site answers `studio ui` on any port of this computer, as it lets it frame WP Admin.
export const LOCAL_HOST_ORIGINS = 'http://localhost:* http://127.0.0.1:* http://[::1]:*';

/**
 * The script a site prints in its pages for the app that frames them: it answers only the origins
 * its `data-host-origins` attribute lists (`:*` for any port), since the annotation inspector it
 * loads reports the page's text and markup. The app can load scripts from its own origin into the
 * page, pass the inspector commands and capture an area of the page.
 */
export const PREVIEW_SHORTCUTS_SCRIPT = `(() => {
	if (window.parent === window) return;
	const hosts = (document.currentScript?.dataset.hostOrigins || '').split(' ').filter(Boolean);
	const isHost = (origin) => hosts.some((host) => host.endsWith(':*') ? origin.startsWith(host.slice(0, -1)) && /^[0-9]+$/.test(origin.slice(host.length - 1)) : origin === host);
	let hostOrigin;
	let apple;
	let navigationId;
	let font = false;
	const scripts = new Map();
	const post = (message) => {
		if (hostOrigin) window.parent.postMessage({ ...message, navigationId }, hostOrigin);
	};
	const reportAdminBar = () => post({ type: 'studio:preview:admin-bar-state', visible: ${ READ_ADMIN_BAR_VISIBILITY_SCRIPT }, url: location.href, title: document.title });
	// The app sends a script's code with its address, which names it: a page on the internet can't
	// load scripts from an app on this computer, so the page runs the code from its own origin.
	const load = (src, fontData, code) => {
		if (typeof fontData === 'string' && !font) {
			font = true;
			const bytes = Uint8Array.from(atob(fontData), (character) => character.charCodeAt(0));
			new FontFace('Studio Annotation', bytes, { weight: '100 900' }).load().then((face) => document.fonts.add(face), () => {});
		}
		if (typeof src !== 'string' || typeof code !== 'string' || !URL.canParse(src) || new URL(src).origin !== hostOrigin) return;
		if (!scripts.has(src)) {
			scripts.set(src, new Promise((resolve) => {
				const script = document.createElement('script');
				script.src = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
				script.onload = () => resolve(true);
				script.onerror = () => {
					scripts.delete(src);
					resolve(false);
				};
				(document.head || document.documentElement).append(script);
			}));
		}
		scripts.get(src).then((ok) => post({ type: 'studio:inspector:loaded', src, ok }));
	};
	const capture = async ({ id, url, rect, pixelRatio }) => {
		try {
			if (location.href !== url || !window.htmlToImage) throw new Error();
			const body = document.body;
			const box = body.getBoundingClientRect();
			const transparent = (color) => !color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)';
			const backgroundColor = [body, document.documentElement].map((element) => getComputedStyle(element).backgroundColor).find((color) => !transparent(color)) || '#fff';
			const canvas = await window.htmlToImage.toCanvas(body, {
				width: rect.width,
				height: rect.height,
				pixelRatio,
				backgroundColor,
				filter: (node) => !(node instanceof Element && node.hasAttribute('data-studio-inspector')),
				style: { margin: '0', transformOrigin: '0 0', transform: 'translate(' + (box.left + scrollX - rect.left) + 'px,' + (box.top + scrollY - rect.top) + 'px)' },
			});
			post({ type: 'studio:inspector:captured', id, image: canvas.toDataURL('image/png') });
		} catch {
			post({ type: 'studio:inspector:captured', id, image: null });
		}
	};
	window.addEventListener('pagehide', () => post({ type: 'studio:preview:navigating' }));
	window.addEventListener('pageshow', reportAdminBar);
	window.addEventListener('hashchange', reportAdminBar);
	window.addEventListener('popstate', reportAdminBar);
	window.addEventListener('${ FRAME_INSPECTOR_EVENT }', (event) => post({ type: 'studio:inspector:event', message: event.detail }));
	window.addEventListener('message', (event) => {
		if (event.source !== window.parent) return;
		const data = event.data;
		if (data?.type === 'studio:preview-shortcuts:init') {
			if (!isHost(event.origin) || typeof data.apple !== 'boolean') return;
			hostOrigin = event.origin;
			apple = data.apple;
			navigationId = data.navigationId;
			reportAdminBar();
			return;
		}
		if (!hostOrigin || event.origin !== hostOrigin) return;
		if (data?.type === 'studio:preview:read-admin-bar') {
			reportAdminBar();
		} else if (data?.type === 'studio:preview:login') {
			if (location.pathname.split('/').some((part) => ['wp-admin', 'wp-login.php', 'wp-signup.php', 'wp-activate.php'].includes(part))) return;
			const login = new URL('/studio-auto-login', location.href);
			login.searchParams.set('redirect_to', location.href);
			login.searchParams.set('studio-show-admin-bar', '');
			location.assign(login.toString());
		} else if (data?.type === 'studio:inspector:load') {
			load(data.src, data.font, data.code);
		} else if (data?.type === 'studio:inspector:command') {
			window.dispatchEvent(new CustomEvent('${ INSPECTOR_COMMAND_EVENT }', { detail: data.detail }));
		} else if (data?.type === 'studio:inspector:capture') {
			void capture(data);
		}
	});
	document.addEventListener('keydown', (event) => {
		if (!hostOrigin || location.pathname.split('/').includes('wp-admin')) return;
		const primary = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
		if (!primary || event.altKey || event.shiftKey || event.repeat || event.isComposing || event.getModifierState('AltGraph')) return;
		if (event.code !== 'KeyK') return;
		event.preventDefault();
		event.stopPropagation();
		window.parent.postMessage({ type: 'studio:preview-shortcuts:command-palette' }, hostOrigin);
	}, true);
	const openLinkInTab = (event) => {
		if (!hostOrigin || !event.isTrusted || event.defaultPrevented || event.altKey || event.shiftKey) return;
		const primary = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
		if (!(event.type === 'click' ? event.button === 0 && primary : event.button === 1)) return;
		const link = event.composedPath().find((element) => element instanceof HTMLAnchorElement);
		if (!link || !link.hasAttribute('href') || link.hasAttribute('download') || !URL.canParse(link.href)) return;
		const url = new URL(link.href);
		if (url.origin !== location.origin || !['http:', 'https:'].includes(url.protocol)) return;
		event.preventDefault();
		window.parent.postMessage({ type: 'studio:preview:open-link', url: url.href, navigationId }, hostOrigin);
	};
	document.addEventListener('click', openLinkInTab);
	document.addEventListener('auxclick', openLinkInTab);
})();`;
