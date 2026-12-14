# The server of the SSH e2e tests, to run them on a computer that isn't Debian. See
# apps/cli/commands/tests/ssh.e2e.test.ts.
FROM debian:bookworm
COPY server.sh /usr/local/bin/studio-ssh-server
RUN sh /usr/local/bin/studio-ssh-server install
EXPOSE 2222 8080
CMD [ "sh", "-c", "sh /usr/local/bin/studio-ssh-server start /key.pub \"$KIND\" && exec tail -f /dev/null" ]
