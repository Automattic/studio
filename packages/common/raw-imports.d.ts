declare module '*.png?inline' {
	const src: string;
	export default src;
}

declare module '*.woff2?inline' {
	const dataUrl: string;
	export default dataUrl;
}

declare module '*.svg?raw' {
	const content: string;
	export default content;
}

declare module '*.php?raw' {
	const content: string;
	export default content;
}

declare module '*.txt?raw' {
	const content: string;
	export default content;
}
