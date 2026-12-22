/// <reference types="vite/client" />

// `wpcom-xhr-request` ships no types; the WordPress.com client the backend uses imports it.
declare module 'wpcom-xhr-request';

declare module '*?raw' {
	const content: string;
	export default content;
}
