import { shellQuote } from './shell';

export const CHECKPOINT_ID = /^push-[0-9]{1,13}$/;

// The manifest's lines: the canonical site path, the time in milliseconds, and what it was saved
// before.
export function backupManifest( savedBefore: 'push' | 'restore' ): string {
	return `id=\${dir##*/}
printf '%s\\n%s\\n%s\\n' "$root" "\${id#push-}" ${ savedBefore } > "$dir/manifest.tmp"
mv "$dir/manifest.tmp" "$dir/manifest"
rm -f "$dir/pending"`;
}

// Keep three for this site, reserving places for the new backup and the restore's source. Legacy
// folders still have their own shared limit; other sites and work in progress don't count.
export function pruneBackups( source = '' ): string {
	return `kept=1
[ -z ${ shellQuote( source ) } ] || kept=2
legacy=0
ls -1dt "$base"/.studio-sync/push-* | while IFS= read -r old; do
	[ -d "$old" ] && [ ! -L "$old" ] || continue
	case "\${old##*/}" in push- | push-*[!0-9]*) continue ;; esac
	if [ -e "$old/pending" ]; then
		# A push that never got to change the site, such as one whose connection dropped.
		[ -z "$(find "$old/pending" -mtime +0)" ] || rm -rf "$old"
		continue
	fi
	[ "$old" != "$dir" ] && [ "\${old##*/}" != ${ shellQuote( source ) } ] || continue
	if [ ! -e "$old/manifest" ]; then
		legacy=$((legacy + 1))
		[ "$legacy" -le 3 ] || rm -rf "$old"
	elif IFS= read -r owner < "$old/manifest" && [ "$owner" = "$root" ]; then
		kept=$((kept + 1))
		[ "$kept" -le 3 ] || rm -rf "$old"
	fi
done`;
}

export const DESCRIBE_BACKUP = `studio_describe_backup() {
	items=
	if [ -f "$1/backup.sql" ] || [ -f "$1/backup.sql.gz" ] || [ -s "$1/missing-tables" ]; then
		items=database
	fi
	for kind in plugins themes; do
		for item in "$1/old/$kind"/* "$1/missing/$kind"/*; do
			[ -e "$item" ] || continue
			items="$items $kind"
			break
		done
	done
	if [ -f "$1/old/db.php" ] || [ -f "$1/missing/db.php" ]; then items="$items drop-in"; fi
	printf '%s\\000%s\\000%s\\000%s\\000%s\\000' "\${1##*/}" "$2" "$items" "$3" "$4"
}`;
