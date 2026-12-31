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

/**
 * Keeps this site's last three backups, and the newest of each of the past seven days while there is
 * room: 1 GB free on the disk, and at most 1 GB of those daily ones, since the free space doesn't show
 * a quota on the account. A restore's `source` and the backup just made always stay. Other sites'
 * backups and work in progress don't count.
 */
export function pruneBackups( source = '' ): string {
	return `# Pruning is best effort, after the live site has changed.
(
	sync="$base/.studio-sync"
	now=${ Date.now() }
	day_ms=86400000
	today=$((now / day_ms))
	kept=0
	last_day=-1
	legacy=
	daily=
	# Folder modification times can change; the IDs record when the backups were made.
	times=$(for old in "$sync"/push-*; do
		[ -d "$old" ] && [ ! -L "$old" ] || continue
		time=\${old##*/push-}
		# Bash 3 needs both parentheses of a pattern inside a command substitution.
		case "$time" in ('' | *[!0-9]* | ??????????????*) continue ;; esac
		printf '%s\\n' "$time"
	done | LC_ALL=C sort -nr) || exit 1
	for time in $times; do
		id=push-$time
		old=$sync/$id
		[ -d "$old" ] && [ ! -L "$old" ] || continue
		# Strip leading zeros before shell arithmetic, which would read them as octal.
		ms=\${time#"\${time%%[!0]*}"}
		ms=\${ms:-0}
		if [ -e "$old/pending" ]; then
			# A push that never got to change the site, such as one whose connection dropped.
			[ -z "$(find "$old/pending" -mtime +0)" ] || rm -rf "$old"
		elif { [ -d "$old/site" ] || [ -d "$old/work" ]; } &&
			[ "$ms" -ge "$((now - day_ms))" ]; then
			# A push or restore can still be applying after it wrote its manifest.
			continue
		elif [ ! -e "$old/manifest" ]; then
			legacy="$legacy $time"
		elif [ -f "$old/manifest" ] && IFS= read -r owner < "$old/manifest" && [ "$owner" = "$root" ]; then
			kept=$((kept + 1))
			day=$((ms / day_ms))
			if [ "$kept" -le 3 ] || [ "$old" = "$dir" ] || [ "$id" = ${ shellQuote( source ) } ]; then
				:
			elif [ "$day" != "$last_day" ] && [ "$day" -lt "$today" ] && [ "$day" -ge "$((today - 7))" ]; then
				daily="$time $daily"
			else
				rm -rf "$old"
			fi
			last_day=$day
		fi
	done
	count=0
	for time in $legacy; do
		count=$((count + 1))
		ms=\${time#"\${time%%[!0]*}"}
		if [ "$kept" -ge 3 ]; then
			# A recent backup without a manifest could still be needed by another site.
			[ "\${ms:-0}" -ge "$((now - 7 * day_ms))" ] || rm -rf "$sync/push-$time"
		elif [ "$count" -gt 3 ]; then
			rm -rf "$sync/push-$time"
		fi
	done
	studio_has_room() {
		LC_ALL=C df -Pk "$sync" | awk 'NR == 2 && $4 ~ /^[0-9]+$/ && $4 >= 1048576 { room = 1 } END { exit ! room }' &&
			for time in $daily; do du -sk "$sync/push-$time"; done |
			awk '{ used += $1 } END { exit used > 1048576 }'
	}
	# Oldest first.
	while [ -n "$daily" ] && ! studio_has_room; do
		rm -rf "$sync/push-\${daily%% *}"
		daily=\${daily#* }
	done
) >/dev/null 2>&1 || :`;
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
