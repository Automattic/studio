declare module '*.woff2?inline' {
	const dataUrl: string;
	export default dataUrl;
}

declare module '*.svg?raw' {
	const content: string;
	export default content;
}
