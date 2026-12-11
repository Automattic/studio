# Temporary: finds what kills the CLI E2E job on macOS at the end of the test run.
#   supervise <dir> <command…>   runs the command as its child and logs how it ends
#   canary <label> <log> [new-session]   logs each signal it receives, and its sender
#   sampler <dir>                        keeps the last 40 process lists, 4 per second
use strict;
use POSIX qw(:signal_h :sys_wait_h setsid);
use Time::HiRes qw(time sleep);

my $mode = shift @ARGV;
my $ps = 'ps -axo pid,ppid,pgid,sess,stat,etime,command 2>&1 | cut -c1-260';

# Logs each signal with its sender, and keeps running.
sub watch_signals {
	my ( $label ) = @_;
	for my $name ( qw(ILL TERM INT QUIT HUP TRAP ABRT BUS SEGV) ) {
		my $action = POSIX::SigAction->new(
			sub {
				my ( $sig, $info ) = @_;
				my $sender = $info->{pid} // 0;
				print "$label: SIG$sig at " . time . " code=" . ( $info->{code} // '?' ) . " sender pid=$sender\n";
				print `ps -o pid,ppid,pgid,sess,stat,etime,command -p $sender 2>&1` if $sender;
				print `$ps`;
			},
			POSIX::SigSet->new,
			SA_SIGINFO
		);
		sigaction( eval "SIG$name", $action );
	}
}

sub log_to {
	my ( $log ) = @_;
	open( my $fh, '>>', $log ) or die $!;
	select( $fh );
	$| = 1;
}

if ( $mode eq 'supervise' ) {
	my $dir = shift @ARGV;
	log_to( "$dir/supervisor.log" );
	print "supervisor: pid $$ pgid " . getpgrp() . " ppid " . getppid() . "\n";
	watch_signals( 'supervisor' );
	my $child = fork();
	if ( ! $child ) {
		$SIG{$_} = 'DEFAULT' for qw(ILL TERM INT QUIT HUP TRAP ABRT BUS SEGV);
		exec @ARGV or die $!;
	}
	print "supervisor: started the script as pid $child\n";
	my $status;
	while ( 1 ) {
		my $pid = waitpid( $child, 0 );
		if ( $pid == $child ) {
			$status = $?;
			last;
		}
	}
	my $signal = WIFSIGNALED( $status ) ? WTERMSIG( $status ) : 0;
	my $code = WIFEXITED( $status ) ? WEXITSTATUS( $status ) : 128 + $signal;
	print "supervisor: the script ended at " . time . ( $signal ? " by signal $signal" : " with exit status $code" ) . "\n";
	print `$ps` if $signal;
	sleep 4;
	system( "touch '$dir/stop'" );
	print `ls -lt ~/Library/Logs/DiagnosticReports /Library/Logs/DiagnosticReports 2>&1 | head -30`;
	print `for report in ~/Library/Logs/DiagnosticReports/*.ips; do [ -e "\$report" ] && echo "== \$report" && head -c 6000 "\$report"; done 2>&1`;
	select( STDOUT );
	$| = 1;
	print "--- :mag: Signal diagnostics\n";
	print `grep -h -A3 'supervisor:\\|canary:' '$dir/supervisor.log' '$dir'/canary-*.log 2>&1 | cut -c1-200`;
	exit $code;
} elsif ( $mode eq 'canary' ) {
	my ( $label, $log, $new_session ) = @ARGV;
	setsid() if $new_session;
	log_to( $log );
	print "$label canary: pid $$ pgid " . getpgrp() . " ppid " . getppid() . "\n";
	watch_signals( "$label canary" );
	my $deadline = time + 45 * 60;
	sleep 1 while time < $deadline;
} else {
	my ( $dir ) = @ARGV;
	$SIG{$_} = 'IGNORE' for qw(TERM INT QUIT HUP);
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
