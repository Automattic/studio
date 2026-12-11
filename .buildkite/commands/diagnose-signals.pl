# Temporary: finds what kills the CLI E2E job on macOS at the end of the test run. Both modes
# leave the job's terminal and process group, so the script runs as it does without them.
#   watch <pid> <dir>   once <pid> ends, annotates the build with the crash reports that follow
#   sampler <dir>       keeps the last 40 process lists, 4 per second
use strict;
use POSIX qw(setsid);
use Time::HiRes qw(time sleep);
use JSON::PP;
use File::Basename;

my $mode = shift @ARGV;
my $ps = 'ps -axo pid,ppid,pgid,sess,stat,etime,command 2>&1 | cut -c1-220';

exit 0 if fork();
setsid();

sub annotate {
	my ( $context, $text ) = @_;
	open( my $pipe, '|-', 'buildkite-agent', 'annotate', '--style', 'warning', '--context', "$context-$ENV{BUILDKITE_JOB_ID}" ) or return;
	print $pipe "Job `$ENV{BUILDKITE_JOB_ID}` on $ENV{BUILDKITE_AGENT_NAME}\n\n```\n$text\n```\n";
	close( $pipe );
}

sub summarize {
	my ( $file ) = @_;
	my $text;
	# The report may still be being written.
	for ( 1 .. 20 ) {
		local $/;
		open( my $fh, '<', $file ) or next;
		$text = <$fh>;
		close( $fh );
		my ( undef, $body ) = split( /\n/, $text, 2 );
		my $report = eval { decode_json( $body ) };
		if ( $report ) {
			my $json = JSON::PP->new->canonical;
			my @lines = (
				basename( $file ),
				"process: $report->{procName} pid $report->{pid}, parent: $report->{parentProc} pid $report->{parentPid}",
				'exception: ' . $json->encode( $report->{exception} // {} ),
				'termination: ' . $json->encode( $report->{termination} // {} ),
			);
			my ( $thread ) = grep { $_->{triggered} } @{ $report->{threads} // [] };
			for my $frame ( @{ $thread->{frames} // [] }[ 0 .. 29 ] ) {
				next unless $frame;
				my $image = $report->{usedImages}[ $frame->{imageIndex} ]{name} // '?';
				push @lines, '  ' . ( $frame->{symbol} // '?' ) . sprintf( ' +0x%x', $frame->{imageOffset} // 0 ) . " ($image)";
			}
			return join( "\n", @lines );
		}
		sleep 0.05;
	}
	return basename( $file ) . " (unparsed)\n" . substr( $text // '', 0, 3000 );
}

if ( $mode eq 'watch' ) {
	my ( $target, $dir ) = @ARGV;
	open( my $log, '>>', "$dir/watcher.log" ) or die $!;
	select( $log );
	$| = 1;
	my $reports = "$ENV{HOME}/Library/Logs/DiagnosticReports";
	my %seen = map { $_ => 1 } glob( "$reports/*" );
	print "watcher: pid $$, watching pid $target\n";
	sleep 0.02 while kill( 0, $target );
	my $ended = time;
	system( "touch '$dir/stop'" );
	my $kept = -d "$dir/../daemon-logs" ? 'kept' : 'removed';
	my $processes = `$ps`;
	print "watcher: pid $target ended at $ended, daemon logs $kept\n$processes";
	my $count = 0;
	while ( time < $ended + 20 ) {
		for my $file ( glob( "$reports/*" ) ) {
			next if $seen{$file}++;
			my $summary = summarize( $file );
			print "watcher: crash report at " . time . "\n$summary\n";
			annotate( 'crash-' . ++$count, "The script's shell (pid $target) ended at $ended, daemon logs $kept.\nCrash report found " . sprintf( '%.2f', time - $ended ) . " s later:\n$summary" );
			system( "cp '$file' '$dir/" . basename( $file ) . ".log'; buildkite-agent artifact upload 'test-results/diag/*.ips.log;test-results/diag/watcher.log' >/dev/null 2>&1" );
		}
		sleep 0.05;
	}
} else {
	my ( $dir ) = @ARGV;
	my $deadline = time + 45 * 60;
	for ( my $i = 0; time < $deadline && ! -e "$dir/stop"; $i++ ) {
		my $file = "$dir/ps-" . ( $i % 40 ) . ".log";
		open( my $fh, '>', "$file.tmp" ) or die $!;
		print $fh "at " . time . "\n" . `$ps`;
		close( $fh );
		rename( "$file.tmp", $file );
		sleep 0.25;
	}
}
