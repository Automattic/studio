// Store the actions in a separate file to avoid Webpack issues when importing them in the Studio
// source code

export enum AuthCommandLoggerAction {
	LOGOUT = 'logout',
	STATUS_CHECK = 'status_check',
}

export enum PreviewCommandLoggerAction {
	VALIDATE = 'validate',
	ARCHIVE = 'archive',
	LOAD = 'load',
	DELETE = 'delete',
	DELETE_ALL = 'deleteAll',
	UPLOAD = 'upload',
	READY = 'ready',
	APPDATA = 'appdata',
	SET = 'set',
}

export enum SiteCommandLoggerAction {
	START_DAEMON = 'startDaemon',
	LOAD_SITES = 'loadSites',
	START_PROXY = 'startProxy',
	STOP_PROXY = 'stopProxy',
	GENERATE_CERT = 'generateCert',
	DELETE_CERT = 'deleteCert',
	ADD_DOMAIN_TO_HOSTS = 'addDomainToHosts',
	REMOVE_DOMAIN_FROM_HOSTS = 'removeDomainFromHosts',
	START_SITE = 'startSite',
	STOP_SITE = 'stopSite',
	STOP_ALL_SITES = 'stopAllSites',
	SET_WP_VERSION = 'setWpVersion',
	VALIDATE = 'validate',
	CREATE_DIRECTORY = 'createDirectory',
	INSTALL_SQLITE = 'installSqlite',
	ASSIGN_PORT = 'assignPort',
	SETUP_WORDPRESS = 'setupWordPress',
	SAVE_SITE = 'saveSite',
	COPY_SITE = 'copySite',
	APPLY_BLUEPRINT = 'applyBlueprint',
	EXTRACT_BACKUP = 'extractBackup',
	IMPORT_SITE = 'importSite',
	IMPORT_DATABASE = 'importDatabase',
	IMPORT_WP_CONTENT = 'importWpContent',
	IMPORT_META = 'importMeta',
	EXPORT_SITE = 'exportSite',
	CREATE_BACKUP = 'createBackup',
	EXPORT_DATABASE = 'exportDatabase',
	EXPORT_WP_CONTENT = 'exportWpContent',
	DELETE_PREVIEW_SITES = 'deletePreviewSites',
	DELETE_FILES = 'deleteFiles',
	ENSURE_PHP_BINARY = 'ensurePhpBinary',
	SAVE_CHECKPOINT = 'saveCheckpoint',
}

export enum CheckpointCommandLoggerAction {
	SAVE = 'saveCheckpoint',
	RESTORE = 'restoreCheckpoint',
	DELETE = 'deleteCheckpoint',
	STOP_SITE = 'stopSite',
	START_SITE = 'startSite',
}

export enum PullCommandLoggerAction {
	LOAD_SITES = 'loadSites',
	PREFLIGHT = 'preflight',
	LOAD_WPCOM_SITES = 'loadWpComSites',
	DOWNLOAD_FILES = 'downloadFiles',
	// Reprint steps that write the site: a re-pull's download, and every pull's steps after it.
	UPDATE_SITE = 'updateSite',
	START_SITE = 'startSite',
	SAVE_CHECKPOINT = 'saveCheckpoint',
}

export enum BlueprintCommandLoggerAction {
	FETCH_BLUEPRINTS = 'fetchBlueprints',
	FETCH_BLUEPRINT = 'fetchBlueprint',
}

export enum SyncCommandLoggerAction {
	START_DAEMON = 'startDaemon',
	STOP_SITE = 'stopSite',
	LOAD_SITES = 'loadSites',
	INSTALL_SQLITE = 'installSqlite',
	FETCH_REMOTE_SITES = 'fetchRemoteSites',
	CHECK_LIVE_CHANGES = 'checkLiveChanges',
	ARCHIVE = 'archive',
	UPLOAD = 'upload',
	INITIATE_BACKUP = 'initiateBackup',
	POLL_BACKUP = 'pollBackup',
	START_SITE = 'startSite',
	DOWNLOAD = 'download',
	SAVE_CHECKPOINT = 'saveCheckpoint',
}
