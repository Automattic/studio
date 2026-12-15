declare const __ENABLE_CLI_TELEMETRY__: boolean;
declare const __IS_PACKAGED_FOR_NPM__: boolean;
declare const __IS_PACKAGED_FOR_STANDALONE__: boolean;
declare const __STUDIO_CLI_VERSION__: string;
declare const __MINIMUM_NODE_VERSION__: string;

declare module 'wpcom-xhr-request';
declare module '@wp-playground/blueprints/blueprint-schema-validator';

declare module '*.woff2?inline' {
	const dataUrl: string;
	export default dataUrl;
}

declare module '*.svg?raw' {
	const content: string;
	export default content;
}
