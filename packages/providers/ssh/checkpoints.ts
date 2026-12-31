import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { backupManifest, CHECKPOINT_ID, DESCRIBE_BACKUP, pruneBackups } from './checkpoint-folders';
import { FALLBACKS } from './fallbacks';
import { STAGE_BACKUP_SQL } from './restore-sql';
import { inSite, shellQuote, syncFolder, uploadWpCli, withSsh, type SshConnection } from './shell';
import { BACKUP_DATABASE, DROP_STAGING, SWAP_TABLES } from './staged-database';
import type { RemoteCheckpoint } from '../types';

export function validateCheckpointId( id: string ): void {
	if ( ! CHECKPOINT_ID.test( id ) ) {
		throw new RemoteSiteError( __( 'Invalid server checkpoint ID.' ) );
	}
}

function parseBackups( output: string ): RemoteCheckpoint[] {
	const fields = output.split( '\0' );
	const backups: RemoteCheckpoint[] = [];
	for ( let i = 1; i + 5 < fields.length; i += 5 ) {
		const [ id, time, items, path, savedBefore ] = fields.slice( i, i + 5 );
		if ( CHECKPOINT_ID.test( id ) && /^\d{1,13}$/.test( time ) ) {
			backups.push( {
				id,
				createdAt: new Date( Number( time ) ).toISOString(),
				contents: items.trim().split( ' ' ).filter( Boolean ) as RemoteCheckpoint[ 'contents' ],
				...( ( savedBefore === 'push' || savedBefore === 'restore' ) && { savedBefore } ),
				...( path && { unknownOrigin: { path } } ),
			} );
		}
	}
	return backups.sort( ( a, b ) => b.createdAt.localeCompare( a.createdAt ) );
}

function inspectScript( site: SshConnection, id = '' ): string {
	return `set -e
${ syncFolder( site.path, id ) }
${ DESCRIBE_BACKUP }
printf '\\000'
for folder in ${ id ? '"$dir"' : '"$base"/.studio-sync/push-*' }; do
	[ -d "$folder" ] && [ ! -L "$folder" ] && [ ! -e "$folder/pending" ] || continue
	id=\${folder##*/}
	case "$id" in push- | push-*[!0-9]*) continue ;; esac
	if [ ! -e "$folder/manifest" ]; then
		studio_describe_backup "$folder" "\${id#push-}" "$folder" ''
	elif { IFS= read -r owner && IFS= read -r time && { IFS= read -r before || before=; }; } < "$folder/manifest" &&
		[ "$owner" = "$root" ]; then
		studio_describe_backup "$folder" "$time" '' "$before"
	fi
done`;
}

export async function listSshCheckpoints( site: SshConnection ): Promise< RemoteCheckpoint[] > {
	return withSsh( site, async ( ssh ) => parseBackups( await ssh.run( inspectScript( site ) ) ) );
}

function restoreScript( site: SshConnection, wpCli: string, sourceId: string, undoId: string ) {
	return `set -e
umask 077
${ inSite( site, wpCli ) }
${ FALLBACKS }
${ BACKUP_DATABASE }
source="$base/.studio-sync/"${ shellQuote( sourceId ) }
dir="$base/.studio-sync/"${ shellQuote( undoId ) }
content=${ shellQuote( site.contentDir ) }
# Recheck after confirmation and before reading the backup.
if ! { [ ! -L "$source" ] && [ ! -e "$source/pending" ] &&
	IFS= read -r owner < "$source/manifest" && [ "$owner" = "$root" ]; }; then
	echo ${ shellQuote( __( 'The server checkpoint is no longer available for this site.' ) ) } >&2
	exit 1
fi
mkdir "$dir"
: > "$dir/pending"
trap 'if [ -e "$dir/pending" ]; then rm -rf "$dir"; else rm -rf "$dir/work"; fi' EXIT
mkdir "$dir/work"
dump="$source/backup.sql"
[ -f "$dump" ] || dump="$dump.gz"
if [ -f "$dump" ] || [ -s "$source/missing-tables" ]; then
	prefix=$(studio_wp db prefix)
	existing=,$(studio_wp db tables --all-tables-with-prefix --format=csv),
	restore_tables=
	if [ -f "$dump" ]; then
		staged=$(STUDIO_DUMP="$dump" STUDIO_STAGED_SQL="$dir/work/staged.sql" STUDIO_PREFIX="$prefix" \
			studio_wp eval --skip-wordpress ${ shellQuote( STAGE_BACKUP_SQL ) })
		restore_tables=$(printf '%s\\n' "$staged" | sed -n 's/^studio-tables://p')
		[ -n "$restore_tables" ]
	fi
	remove_tables=
	if [ -s "$source/missing-tables" ]; then
		while IFS= read -r table; do
			case "$table" in "$prefix"?*) ;; *) exit 1 ;; esac
			case "$table" in *[!a-zA-Z0-9_]*) exit 1 ;; esac
			case ",$restore_tables," in *",$table,"*) exit 1 ;; esac
			case "$existing" in *",$table,"*) remove_tables=$remove_tables,$table ;; esac
		done < "$source/missing-tables"
	fi
	tables=
	for table in $(printf '%s,%s' "$restore_tables" "$remove_tables" | tr ',' ' '); do
		case "$existing" in
			*",$table,"*) tables=$tables,$table ;;
			*) printf '%s\\n' "$table" >> "$dir/missing-tables" ;;
		esac
	done
	studio_backup_database "$dir" "\${tables#,}"
fi
# Copy both sides before touching live files. Missing items let the undo restore absence too.
for item in "$source"/old/plugins/* "$source"/old/themes/* "$source"/old/db.php \
	"$source"/missing/plugins/* "$source"/missing/themes/* "$source"/missing/db.php; do
	[ -e "$item" ] || continue
	rel=\${item#"$source/"}
	rel=\${rel#*/}
	live=$content/$rel
	[ ! -L "$live" ] && [ ! -L "$(dirname "$live")" ] || continue
	if [ -e "$live" ]; then
		mkdir -p "$(dirname "$dir/old/$rel")"
		cp -pRP "$live" "$dir/old/$rel"
	else
		mkdir -p "$(dirname "$dir/missing/$rel")"
		: > "$dir/missing/$rel"
	fi
	if [ "$item" = "$source/old/$rel" ]; then
		mkdir -p "$(dirname "$dir/work/$rel")"
		cp -pRP "$item" "$dir/work/$rel"
	fi
done
if [ -n "\${restore_tables:-}\${remove_tables:-}" ]; then
	studio_wp eval ${ shellQuote( DROP_STAGING ) }
	if [ -n "$restore_tables" ]; then studio_import < "$dir/work/staged.sql"; fi
fi
${ backupManifest( 'restore' ) }
if [ -n "\${restore_tables:-}\${remove_tables:-}" ]; then
	STUDIO_REMOVE_TABLES="\${remove_tables#,}" studio_wp eval ${ shellQuote( SWAP_TABLES ) }
fi
for item in "$dir"/old/plugins/* "$dir"/old/themes/* "$dir"/old/db.php \
	"$dir"/missing/plugins/* "$dir"/missing/themes/* "$dir"/missing/db.php; do
	[ -e "$item" ] || continue
	rel=\${item#"$dir/"}
	rel=\${rel#*/}
	live=$content/$rel
	[ ! -L "$live" ] && [ ! -L "$(dirname "$live")" ] || continue
	if [ -e "$dir/work/$rel" ]; then
		( umask 022; mkdir -p "$(dirname "$live")" )
		# Move beside the live path first, in case the backup is on another filesystem.
		next="$live."${ shellQuote( `${ undoId }-new` ) }
		previous="$live."${ shellQuote( `${ undoId }-old` ) }
		mv "$dir/work/$rel" "$next"
		[ ! -e "$live" ] || mv "$live" "$previous"
		if ! mv "$next" "$live"; then
			[ ! -e "$previous" ] || mv "$previous" "$live"
			exit 1
		fi
		rm -rf "$previous"
	else
		rm -rf "$live"
	fi
done
studio_wp cache flush
trap - EXIT
rm -rf "$dir/work" || exit 0
${ pruneBackups( sourceId ) }`;
}

export async function restoreSshCheckpoint(
	site: SshConnection,
	id: string,
	confirm?: ( checkpoint: RemoteCheckpoint ) => Promise< boolean >
): Promise< string | undefined > {
	validateCheckpointId( id );
	if ( site.multisite ) {
		throw new RemoteSiteError(
			__( 'WordPress Studio can’t restore a server checkpoint on a multisite network.' )
		);
	}
	return withSsh( site, async ( ssh ) => {
		const [ checkpoint ] = parseBackups( await ssh.run( inspectScript( site, id ) ) );
		if ( ! checkpoint ) {
			throw new RemoteSiteError( __( 'No server checkpoint with that ID belongs to this site.' ) );
		}
		if ( checkpoint.unknownOrigin ) {
			throw new RemoteSiteError(
				__(
					'This server checkpoint has no manifest, so WordPress Studio cannot verify which site it belongs to.'
				)
			);
		}
		if ( ! checkpoint.contents.length ) {
			throw new RemoteSiteError( __( 'This server checkpoint contains nothing to restore.' ) );
		}
		if ( confirm && ! ( await confirm( checkpoint ) ) ) {
			return;
		}
		const wpCli = await uploadWpCli( ssh, site );
		const undoId = `push-${ Date.now() }`;
		await ssh.run( restoreScript( site, wpCli, id, undoId ) );
		return undoId;
	} );
}
