# Temporary: finds what signals the CLI E2E job on macOS at the end of the test run.
#   canary <label> <log> [new-session]   logs each signal it receives, and its sender
#   sampler <dir>                        keeps the last 40 process lists, 4 per second
use strict;
use POSIX qw(:signal_h setsid);
use Time::HiRes qw(time sleep);

my $mode = shift @ARGV;
my $ps = 'ps -axo pid,ppid,pgid,sess,stat,etime,command 2>&1 | cut -c1-260';

if ( $mode eq 'canary' ) {
	my ( $label, $log, $new_session ) = @ARGV;
	setsid() if $new_session;
	open( my $fh, '>>', $log ) or die $!;
	select( $fh );
	$| = 1;
	print "$label canary: pid $$ pgid " . getpgrp() . " ppid " . getppid() . "\n";
	for my $name ( qw(ILL TERM INT QUIT HUP) ) {
		my $action = POSIX::SigAction->new(
			sub {
				my ( $sig, $info ) = @_;
				my $sender = $info->{pid} // 0;
				print "$label canary: SIG$sig at " . time . " code=" . ( $info->{code} // '?' ) . " sender pid=$sender\n";
				print `ps -o pid,ppid,pgid,sess,stat,etime,command -p $sender 2>&1` if $sender;
				print `$ps`;
			},
			POSIX::SigSet->new,
			SA_SIGINFO
		);
		sigaction( eval "SIG$name", $action );
	}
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
