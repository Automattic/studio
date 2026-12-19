import { RecommendedPHPVersion, PressablePHPVersion } from './types/php-versions.ts';

// Time constants
// Studio's Sentry project, shared by the Desktop app, the CLI and the browser builds.
export const SENTRY_DSN =
	'https://97693275b2716fb95048c6d12f4318cf@o248881.ingest.sentry.io/4506612776501248';

export const HOUR_MS = 1000 * 60 * 60;
export const DAY_MS = HOUR_MS * 24;

// Match the 16:10 frame used by site thumbnails.
export const SITE_THUMBNAIL_VIEWPORT = { width: 1040, height: 650 } as const;

// Preview site constants
export const DEMO_SITE_SIZE_LIMIT_GB = 2;
export const DEMO_SITE_SIZE_LIMIT_BYTES = DEMO_SITE_SIZE_LIMIT_GB * 1024 * 1024 * 1024; // 2GB
export const DEMO_SITE_EXPIRATION_DAYS = 7;

// OAuth constants
export const CLIENT_ID = '95109';
export const PROTOCOL_PREFIX = 'wp-studio';
export const DEFAULT_TOKEN_LIFETIME_MS = DAY_MS * 14;

// Lockfile constants
export const SESSIONS_MIGRATION_LOCKFILE_NAME = 'sessions-migration.lock';
export const LOCKFILE_WAIT_TIME = 30_000;

// Site server timeouts
export const SITE_SERVER_INACTIVITY_TIMEOUT = 2 * 60 * 1000; // 2 minutes of no output = timeout
export const SITE_SERVER_MAX_TIMEOUT = 10 * 60 * 1000; // 10 minutes absolute maximum
export const SITE_SERVER_ACTIVITY_CHECK_INTERVAL = 5 * 1000; // Check for inactivity every 5 seconds

// Certificate validation — we use these instead of human-readable labels
// because Windows localizes certutil output on non-English systems.
export const SERVER_AUTH_OID = '1.3.6.1.5.5.7.3.1'; // RFC 5280 §4.2.1.12 (id-kp-serverAuth)
export const CERT_UNTRUSTED_ROOT = 'CERT_TRUST_IS_UNTRUSTED_ROOT'; // Windows API constant

// Custom domains
export const DEFAULT_CUSTOM_DOMAIN_SUFFIX = '.wp.local';
export const LOCAL_DOMAIN_SUFFIX = '.local';
export const PROXY_PROCESS_NAME = 'studio-proxy';

// WordPress constants
export const MINIMUM_WORDPRESS_VERSION = '6.2.1' as const; // https://wordpress.github.io/wordpress-playground/blueprints/examples/#load-an-older-wordpress-version
export const DEFAULT_WORDPRESS_VERSION = 'latest' as const;
export const DEFAULT_PHP_VERSION: typeof RecommendedPHPVersion = RecommendedPHPVersion;
export const PRESSABLE_PHP_VERSION: typeof PressablePHPVersion = PressablePHPVersion;
export const SQLITE_FILENAME = 'sqlite-database-integration' as const;

// Import file constants
export const ACCEPTED_ADD_SITE_FILE_TYPES = [
	'.zip',
	'.gz',
	'.gzip',
	'.tar',
	'.tar.gz',
	'.tgz',
	'.wpress',
	'.xml',
];

export const ACCEPTED_IMPORT_FILE_TYPES = [ ...ACCEPTED_ADD_SITE_FILE_TYPES, '.sql' ];

// Archiver options
export const ARCHIVER_OPTIONS = {
	zip: {
		zlib: { level: 9 },
	},
	tar: {
		gzip: true,
		gzipOptions: { level: 9 },
	},
};

// Shared so the desktop and the local server can't drift on the path.
export const DEBUG_LOG_RELATIVE_PATH = 'wp-content/debug.log';

// Increase only when publishing a new set of highlights in whats-new.tsx.
export const WHATS_NEW_VERSION = 20601;
